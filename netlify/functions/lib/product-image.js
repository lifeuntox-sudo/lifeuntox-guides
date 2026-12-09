'use strict';
// Fetches a product's real front-of-pack photo for the Guide Studio (studio-image.mjs, action 'fetch').
//
//   findProductImage({ image?, page?, brand?, name? }, { deadline? }) → { mime, buf, source, url }
//   Tries, in order: the direct image URL; the page's og:image, twitter:image or JSON-LD Product image;
//   then the Open Food Facts search API, matching on brand (image_front_url).
//
// The server reaches out to addresses an AI (and so, indirectly, any web page) proposed, so every request
// is held to a narrow path (SSRF safety):
//   - https on port 443 only, no user:password, no IP-literal hosts, no localhost/.local/.internal names;
//   - the host is resolved first and refused when any answer is private, loopback, link-local, CGNAT (100.64/10),
//     multicast/reserved or IPv6 ULA (fc00::/7);
//   - redirects are followed by hand (redirect: 'manual'), at most 3 hops, each hop checked again;
//   - short timeouts and a deadline for the whole search (a Netlify function has about 10 s);
//   - bodies are read up to a cap (2 MB HTML, 8 MB images) and dropped beyond it;
//   - images are accepted only when their first bytes say JPEG, PNG, WebP or GIF, whatever the header claims;
//   - an honest User-Agent, no browser spoofing.
// One gap remains: fetch() resolves the host again itself, so a DNS answer that changes between the check
// and the request (rebinding) is not caught. Node gives no public hook to pin the address without a
// dependency. The risk is small: the response only ever comes back as image bytes that passed the magic-byte
// check, to a signed-in team member.
//
// deps.lookup and deps.fetch are replaceable so scripts/test-security.js can stub DNS and the network.
const dnsP = require('node:dns').promises;
const net = require('node:net');

const UA = 'LifeuntoxGuideStudio/1.0 (+https://guides.lifeuntox.com)';
const MAX_HTML = 2 * 1024 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_HOPS = 3;
const deps = {
  lookup: (host) => dnsP.lookup(host, { all: true, verbatim: true }),
  fetch: (...a) => globalThis.fetch(...a)
};

function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const v = String(ip).toLowerCase();
  if (!net.isIPv6(v)) return true;
  if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff') || v.startsWith('64:ff9b') || v.startsWith('2001:db8');
}

// Throws a plain Error (never shown with details) when the URL is not a public https address.
async function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { throw refused('not a URL'); }
  if (u.protocol !== 'https:') throw refused('not https');
  if (u.username || u.password) throw refused('credentials in the URL');
  if (u.port && u.port !== '443') throw refused('not port 443');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(host) || /^[0-9.]+$/.test(host) || /^0x/i.test(host)) throw refused('IP-literal host');
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|localdomain|home|lan|corp|intranet)$/i.test(host)) throw refused('local host name');
  let addrs;
  try { addrs = await deps.lookup(host); } catch (e) { throw refused('DNS lookup failed'); }
  if (!Array.isArray(addrs) || !addrs.length || addrs.some(a => privateAddress(a && a.address))) throw refused('private address');
  return u;
}
const refused = why => Object.assign(new Error(`refused: ${why}`), { refused: true });

// Reads a response body up to max bytes; null when it is larger.
async function readCapped(res, max) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > max) { try { await res.body?.cancel(); } catch (e) { /* ignore */ } return null; }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader(), parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { try { await reader.cancel(); } catch (e) { /* ignore */ } return null; }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

// GET with every hop checked. Returns { buf, type, url } or throws.
async function safeGet(url, { max, accept, deadline }) {
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const u = await checkUrl(url);
    const left = deadline - Date.now();
    if (left < 300) throw new Error('out of time');
    const res = await deps.fetch(u.href, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA, accept }, signal: AbortSignal.timeout(Math.min(6000, left)) });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      try { await res.body?.cancel(); } catch (e) { /* ignore */ }
      if (!loc) throw new Error(`HTTP ${res.status}`);
      url = new URL(loc, u.href).href;
      continue;
    }
    if (!res.ok) { try { await res.body?.cancel(); } catch (e) { /* ignore */ } throw new Error(`HTTP ${res.status}`); }
    const buf = await readCapped(res, max);
    if (!buf) throw new Error('too large');
    return { buf, type: String(res.headers.get('content-type') || ''), url: u.href };
  }
  throw refused('too many redirects');
}

function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  return null;
}

async function getImage(url, deadline) {
  const r = await safeGet(url, { max: MAX_IMAGE, accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8', deadline });
  const mime = sniff(r.buf);
  if (!mime) throw new Error('not an image');
  return { mime, buf: r.buf, url: r.url };
}

// ---------- page → image URLs ----------
const decodeEntities = s => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x2F;|&#47;/g, '/');
function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) o[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '');
  return o;
}
function jsonLdImages(node, out, depth = 0) {
  if (!node || depth > 6 || out.length > 8) return;
  if (Array.isArray(node)) { for (const n of node) jsonLdImages(n, out, depth + 1); return; }
  if (typeof node !== 'object') return;
  const types = [].concat(node['@type'] || []).map(String);
  if (types.some(t => /^(Product|ProductGroup|IndividualProduct)$/i.test(t))) {
    for (const im of [].concat(node.image || [])) {
      if (typeof im === 'string') out.push(im);
      else if (im && typeof im === 'object') { if (typeof im.url === 'string') out.push(im.url); else if (typeof im.contentUrl === 'string') out.push(im.contentUrl); }
    }
  }
  for (const k of ['@graph', 'mainEntity', 'itemListElement', 'hasVariant']) if (node[k]) jsonLdImages(node[k], out, depth + 1);
}
// Image URLs a product page names, best first: JSON-LD Product image, og:image, twitter:image.
function pageImages(html, base) {
  const ld = [], og = [], tw = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { jsonLdImages(JSON.parse(m[1].trim()), ld); } catch (e) { /* bad JSON-LD: skip */ }
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]), key = String(a.property || a.name || '').toLowerCase();
    if (!a.content) continue;
    if (key === 'og:image' || key === 'og:image:secure_url' || key === 'og:image:url') og.push(a.content);
    else if (key === 'twitter:image' || key === 'twitter:image:src') tw.push(a.content);
  }
  const seen = new Set(), list = [];
  for (const raw of [...ld, ...og, ...tw]) {
    let u;
    try { u = new URL(String(raw).trim(), base); } catch (e) { continue; }
    if (u.protocol === 'http:') u.protocol = 'https:';   // many shops still print http:// in og:image
    if (u.protocol !== 'https:' || seen.has(u.href)) continue;
    seen.add(u.href); list.push(u.href);
  }
  return list.slice(0, 4);
}

// ---------- Open Food Facts ----------
// The current search service (search.openfoodfacts.org) first; the legacy cgi/search.pl (it limits searches to
// about 10 a minute and answers 503 when busy) when that fails or finds no pack with a front image. The new
// index often lacks the image the product record has, so the best three hits are looked up by barcode
// (api/v2/product/<code>). A hit must name the brand (in its brands or its product name); the hit whose name
// shares most words with the product wins.
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/^[a-z]{2}:/, '').replace(/[^a-z0-9]+/g, ' ').trim();
async function offSearch(url, deadline) {
  const r = await safeGet(url, { max: MAX_HTML, accept: 'application/json', deadline });
  let data; try { data = JSON.parse(r.buf.toString('utf8')); } catch (e) { throw new Error('bad JSON'); }
  const list = data && (Array.isArray(data.hits) ? data.hits : data.products);
  return Array.isArray(list) ? list : [];
}
async function offImage(brand, name, deadline) {
  const terms = [brand, name].filter(Boolean).join(' ').slice(0, 200);
  if (!norm(brand) || !terms) throw new Error('no brand to match');
  const q = encodeURIComponent(terms), fields = 'code,product_name,brands,image_front_url';
  const want = ` ${norm(brand)} `, words = norm(name).split(' ').filter(w => w.length > 2);
  const ranked = list => list
    .filter(p => p && typeof p === 'object')
    .filter(p => [].concat(p.brands || []).some(x => ` ${norm(x)} `.includes(want)) || ` ${norm(p.product_name)} `.includes(want))
    .map(p => ({ p, score: words.filter(w => norm(p.product_name).includes(w)).length }))
    .sort((x, y) => y.score - x.score).map(x => x.p);
  const imageOf = p => (typeof p.image_front_url === 'string' ? p.image_front_url : null);
  try {
    const hits = ranked(await offSearch(`https://search.openfoodfacts.org/search?q=${q}&page_size=20&fields=${fields}`, deadline)).slice(0, 3);
    for (const p of hits) {
      if (imageOf(p)) return imageOf(p);
      // The search index often lacks the image the product record has: look the barcode up.
      if (!/^\d{8,14}$/.test(String(p.code || '')) || deadline - Date.now() < 1500) continue;
      const r = await safeGet(`https://world.openfoodfacts.org/api/v2/product/${p.code}?fields=image_front_url`, { max: MAX_HTML, accept: 'application/json', deadline }).catch(() => null);
      let img = null; try { img = r && JSON.parse(r.buf.toString('utf8')).product.image_front_url; } catch (e) { /* no image */ }
      if (typeof img === 'string') return img;
    }
  } catch (e) { /* try the legacy search */ }
  const hit = ranked(await offSearch(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${q}&search_simple=1&action=process&json=1&page_size=20&fields=${fields}`, deadline)).find(imageOf);
  if (!hit) throw new Error('no Open Food Facts match');
  return imageOf(hit);
}

// Only the module's own short reasons are passed on (they reach the browser); anything else is just 'failed'.
const OWN_REASON = /^(HTTP \d{3}|too large|not an image|out of time|bad JSON|no brand to match|no Open Food Facts match|the page names no product image)$/;
const httpsish = v => typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) && v.length <= 1000;
async function findProductImage(q, { deadline = Date.now() + 9000 } = {}) {
  const tried = [];
  const attempt = async (source, fn) => {
    if (deadline - Date.now() < 500) { tried.push(`${source}: out of time`); return null; }
    try { const r = await fn(); return r ? { ...r, source } : null; }
    catch (e) { tried.push(`${source}: ${e.refused ? e.message : (e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timed out' : (OWN_REASON.test(String(e.message)) ? String(e.message) : 'failed'))}`); return null; }
  };
  let hit = null;
  if (httpsish(q.image)) hit = await attempt('image', () => getImage(q.image, deadline));
  if (!hit && httpsish(q.page)) {
    hit = await attempt('page', async () => {
      const p = await safeGet(q.page, { max: MAX_HTML, accept: 'text/html,application/xhtml+xml', deadline });
      if (sniff(p.buf)) return { mime: sniff(p.buf), buf: p.buf, url: p.url };   // the "page" was the image itself
      const urls = pageImages(p.buf.toString('utf8'), p.url);
      if (!urls.length) throw new Error('the page names no product image');
      let last;
      for (const u of urls) { try { return await getImage(u, deadline); } catch (e) { last = e; } }
      throw last;
    });
  }
  if (!hit && q.brand) hit = await attempt('openfoodfacts', async () => getImage(await offImage(q.brand, q.name, deadline), deadline));
  if (!hit) { const e = new Error('no image found'); e.tried = tried; throw e; }
  return { ...hit, tried };
}

module.exports = { deps, findProductImage, checkUrl, safeGet, sniff, pageImages, privateAddress, MAX_HTML, MAX_IMAGE, MAX_HOPS, UA };
