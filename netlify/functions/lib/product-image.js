'use strict';
// Fetches a product's real front-of-pack photo for the Guide Studio (studio-image.mjs, action 'fetch').
//
//   findProductImage({ image?, page?, alt_pages?, brand?, name? }, { deadline? }) → { mime, buf, source, url, tried }
//   Tries, in order, each source in its own share of the deadline:
//     image      the direct image link (a link that turns out to be an HTML page is read as a page);
//     page       the product page's JSON-LD Product image, og:image or twitter:image;
//     shopify    when that page is a Shopify-style /products/<handle> URL that failed, the store's own product
//                data (/products/<handle>.js): images only, never prices (that endpoint answers in the
//                visitor's market currency);
//     page 2, 3  up to two other retailer pages the planner found (alt_pages), each with the same Shopify step;
//     openfoodfacts / openbeautyfacts  the open databases, matched on brand. Beauty words in the name
//                (sunscreen, SPF, soap, lotion...) put Open Beauty Facts first. A 503 or 429 from either is
//                tried once more after about a second.
//   Every failure is noted in `tried` as "<source>: <short reason>".
//
// The server reaches out to addresses an AI (and so, indirectly, any web page) proposed, so every request
// is held to a narrow path (SSRF safety):
//   - https on port 443 only, no user:password, no IP-literal hosts, no localhost/.local/.internal names;
//   - the host is resolved first and refused when any answer is private, loopback, link-local, CGNAT (100.64/10),
//     multicast/reserved or IPv6 ULA (fc00::/7);
//   - redirects are followed by hand (redirect: 'manual'), at most 3 hops, each hop checked again;
//   - short timeouts and a deadline for the whole search (a Netlify function has about 10 s);
//   - bodies are read up to a cap (2 MB HTML, 8 MB images): images beyond it are dropped, HTML is cut there
//     (the head, where og:image lives, comes first);
//   - images are accepted only when their first bytes say JPEG, PNG, WebP, GIF or AVIF, whatever the header claims;
//   - an honest User-Agent, no browser spoofing. A 403 means: move on to the next source.
// One gap remains: fetch() resolves the host again itself, so a DNS answer that changes between the check
// and the request (rebinding) is not caught. Node gives no public hook to pin the address without a
// dependency. The risk is small: the response only ever comes back as image bytes that passed the magic-byte
// check, to a signed-in team member.
//
// deps.lookup, deps.fetch and deps.sleep are replaceable so scripts/test-security.js can stub DNS, the network
// and the retry wait.
const dnsP = require('node:dns').promises;
const net = require('node:net');

const UA = 'LifeuntoxGuideStudio/1.0 (+https://guides.lifeuntox.com)';
const MAX_HTML = 2 * 1024 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_HOPS = 3;
const MAX_ALT_PAGES = 2;
const deps = {
  lookup: (host) => dnsP.lookup(host, { all: true, verbatim: true }),
  fetch: (...a) => globalThis.fetch(...a),
  sleep: ms => new Promise(r => setTimeout(r, ms))
};

function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    // 192.0.0.0/16 is not reserved as a whole: only 192.0.0.0/24 (IETF protocol assignments) and
    // 192.0.2.0/24 (TEST-NET-1) are special-use. The rest, such as Automattic's public 192.0.64.0/18, is allowed.
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19));
  }
  const v = String(ip).toLowerCase();
  if (!net.isIPv6(v)) return true;
  // IPv4-mapped IPv6, dotted or hex (::ffff:7f00:1 is 127.0.0.1).
  const mapped = /^::ffff:(.+)$/.exec(v);
  if (mapped) {
    if (net.isIPv4(mapped[1])) return privateAddress(mapped[1]);
    const h = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped[1]);
    if (!h) return true;
    const hi = parseInt(h[1], 16), lo = parseInt(h[2], 16);
    return privateAddress(String(hi >> 8) + '.' + String(hi & 255) + '.' + String(lo >> 8) + '.' + String(lo & 255));
  }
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

// Reads a response body up to max bytes. Beyond it: null, or with cut, the first max bytes.
async function readCapped(res, max, cut) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > max && !cut) { try { await res.body?.cancel(); } catch (e) { /* ignore */ } return null; }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader(), parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.length > max) {
      try { await reader.cancel(); } catch (e) { /* ignore */ }
      if (!cut) return null;
      parts.push(Buffer.from(value).subarray(0, max - total));
      break;
    }
    total += value.length;
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

// GET with every hop checked. Returns { buf, type, url } or throws. cut: keep the first max bytes of a larger body.
async function safeGet(url, { max, accept, deadline, cut = false }) {
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const u = await checkUrl(url);
    const left = deadline - Date.now();
    if (left < 300) throw new Error('out of time');
    const res = await deps.fetch(u.href, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA, accept }, signal: AbortSignal.timeout(Math.min(5000, left)) });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      try { await res.body?.cancel(); } catch (e) { /* ignore */ }
      if (!loc) throw new Error(`HTTP ${res.status}`);
      url = new URL(loc, u.href).href;
      continue;
    }
    if (!res.ok) { try { await res.body?.cancel(); } catch (e) { /* ignore */ } throw new Error(`HTTP ${res.status}`); }
    const buf = await readCapped(res, max, cut);
    if (!buf) throw new Error('too large');
    return { buf, type: String(res.headers.get('content-type') || ''), url: u.href };
  }
  throw refused('too many redirects');
}

// AVIF: an ISO-BMFF 'ftyp' box whose major or compatible brands include avif (still) or avis (sequence).
function isAvif(b) {
  if (b.length < 16 || b.toString('latin1', 4, 8) !== 'ftyp') return false;
  const size = Math.min(b.readUInt32BE(0), b.length, 256);
  for (let i = 8; i + 4 <= size; i += 4) { if (i === 12) continue; const brand = b.toString('latin1', i, i + 4); if (brand === 'avif' || brand === 'avis') return true; }
  return false;
}
function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (isAvif(b)) return 'image/avif';
  return null;
}
const looksHtml = r => /html|xml/i.test(r.type) || /^(\u00ef\u00bb\u00bf)?\s*</.test(r.buf.toString('latin1', 0, 64));   // a UTF-8 BOM read as latin1, then a tag

// JPEG, PNG and WebP preferred (every browser decodes them); AVIF accepted when that is all a CDN offers.
const IMG_ACCEPT = 'image/webp,image/png,image/jpeg,image/avif;q=0.9,image/*;q=0.8';
async function getImage(url, deadline) {
  const r = await safeGet(url, { max: MAX_IMAGE, accept: IMG_ACCEPT, deadline });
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
  return httpsList([...ld, ...og, ...tw], base).slice(0, 4);
}
// Absolute https URLs, http upgraded (many shops still print http:// in og:image), protocol-relative resolved, no repeats.
function httpsList(raws, base) {
  const seen = new Set(), list = [];
  for (const raw of raws) {
    if (typeof raw !== 'string') continue;
    let u;
    try { u = new URL(raw.trim(), base); } catch (e) { continue; }
    if (u.protocol === 'http:') u.protocol = 'https:';
    if (u.protocol !== 'https:' || seen.has(u.href)) continue;
    seen.add(u.href); list.push(u.href);
  }
  return list;
}
// The first image of a list that fetches and passes the magic-byte check.
async function firstImage(urls, deadline, none) {
  if (!urls.length) throw new Error(none);
  let last;
  for (const u of urls) { try { return await getImage(u, deadline); } catch (e) { last = e; } }
  throw last;
}

// A product page: the page's own image when the "page" is an image, else the images it names.
async function imageFromPage(url, deadline) {
  const p = await safeGet(url, { max: MAX_HTML, accept: 'text/html,application/xhtml+xml', deadline, cut: true });
  const mime = sniff(p.buf);
  if (mime) return { mime, buf: p.buf, url: p.url };   // the "page" was the image itself
  return firstImage(pageImages(p.buf.toString('utf8'), p.url), deadline, 'the page names no product image');
}
// A direct image link. When it answers with an HTML page instead (a retailer's image viewer, a product page
// pasted in the wrong box), the page is read for its product image.
async function imageFromLink(url, deadline) {
  const r = await safeGet(url, { max: MAX_IMAGE, accept: `${IMG_ACCEPT},text/html;q=0.5`, deadline });
  const mime = sniff(r.buf);
  if (mime) return { mime, buf: r.buf, url: r.url };
  if (!looksHtml(r)) throw new Error('not an image');
  return firstImage(pageImages(r.buf.subarray(0, MAX_HTML).toString('utf8'), r.url), deadline, 'the page names no product image');
}

// ---------- Shopify product data ----------
// A Shopify store answers /products/<handle>.js with the product as JSON. Only its images are read: the prices
// there are in the visitor's market currency (GBP from a UK address), so they are never used.
function shopifyHandle(raw) {
  let u; try { u = new URL(raw); } catch (e) { return null; }
  const m = u.pathname.match(/\/products\/([a-z0-9][a-z0-9_%-]{0,200})\/?$/i);
  return m ? { host: u.host, handle: m[1] } : null;
}
async function shopifyImage(pageUrl, deadline) {
  const h = shopifyHandle(pageUrl);
  if (!h) throw new Error('not a /products/ page');
  const r = await safeGet(`https://${h.host}/products/${h.handle}.js`, { max: MAX_HTML, accept: 'application/json,text/javascript', deadline });
  let data; try { data = JSON.parse(r.buf.toString('utf8')); } catch (e) { throw new Error('bad JSON'); }
  const p = data && typeof data === 'object' ? (data.product && typeof data.product === 'object' ? data.product : data) : {};
  const src = v => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.src : null);
  const raws = [src(p.featured_image), src(p.image), ...[].concat(p.images || []).map(src)];
  return firstImage(httpsList(raws, r.url).slice(0, 3), deadline, 'no image in the product data');
}

// ---------- Open Food Facts / Open Beauty Facts ----------
// Open Food Facts: the current search service (search.openfoodfacts.org) first; the legacy cgi/search.pl (it
// limits searches to about 10 a minute and answers 503 when busy) when that fails or finds no pack with a front
// image. The new index often lacks the image the product record has, so the best three hits are looked up by
// barcode (api/v2/product/<code>). Open Beauty Facts (cosmetics, sunscreen, soap) has only the legacy search.
// A hit must name the brand (in its brands or its product name); the hit whose name shares most words with the
// product wins. When the whole name finds nothing, the brand alone is searched and its products ranked the same
// way (at least one shared word). A 503 or 429 is tried once more after about a second, when the deadline allows.
const DBS = {
  openfoodfacts: { label: 'Open Food Facts', world: 'https://world.openfoodfacts.org', search: 'https://search.openfoodfacts.org/search' },
  openbeautyfacts: { label: 'Open Beauty Facts', world: 'https://world.openbeautyfacts.org', search: null }
};
const BEAUTY = /\b(spf|sun ?screen|sun ?block|sunscreens|lotion|serum|shampoo|conditioner|soap|deodorant|cosmetics?|make ?up|lipstick|lip balm|mascara|moisturi[sz]er|cleanser|toothpaste|body wash|face wash|skin ?care|hair|nail polish|perfume|fragrance|baby wipes|diaper cream)\b/i;
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/^[a-z]{2}:/, '').replace(/[^a-z0-9]+/g, ' ').trim();
async function getJson(url, deadline) {
  let r;
  try { r = await safeGet(url, { max: MAX_HTML, accept: 'application/json', deadline }); }
  catch (e) {
    if (!/^HTTP (503|429)$/.test(String(e.message)) || deadline - Date.now() < 2500) throw e;
    await deps.sleep(1000);
    r = await safeGet(url, { max: MAX_HTML, accept: 'application/json', deadline });
  }
  try { return JSON.parse(r.buf.toString('utf8')); } catch (e) { throw new Error('bad JSON'); }
}
async function dbSearch(url, deadline) {
  const data = await getJson(url, deadline);
  const list = data && (Array.isArray(data.hits) ? data.hits : data.products);
  return Array.isArray(list) ? list : [];
}
async function dbImage(db, brand, name, deadline) {
  const terms = [brand, name].filter(Boolean).join(' ').slice(0, 200);
  if (!norm(brand) || !terms) throw new Error('no brand to match');
  const q = encodeURIComponent(terms), fields = 'code,product_name,brands,image_front_url';
  // Name words that count for the match: three letters or more, and numbers (SPF 30 is not SPF 40).
  const want = ` ${norm(brand)} `, words = norm(name).split(' ').filter(w => w.length > 2 || /^[0-9]+$/.test(w));
  const shares = (p, w) => (/^[0-9]+$/.test(w) ?` ${norm(p.product_name)} `.includes(` ${w} `) : norm(p.product_name).includes(w));
  const ranked = list => list
    .filter(p => p && typeof p === 'object')
    .filter(p => [].concat(p.brands || []).some(x => ` ${norm(x)} `.includes(want)) || ` ${norm(p.product_name)} `.includes(want))
    .map(p => ({ p, score: words.filter(w => shares(p, w)).length }))
    .sort((x, y) => y.score - x.score).map(x => x.p);
  const imageOf = p => (typeof p.image_front_url === 'string' ? p.image_front_url : null);
  if (db.search) {
    try {
      const hits = ranked(await dbSearch(`${db.search}?q=${q}&page_size=20&fields=${fields}`, deadline)).slice(0, 3);
      for (const p of hits) {
        if (imageOf(p)) return imageOf(p);
        // The search index often lacks the image the product record has: look the barcode up.
        if (!/^\d{8,14}$/.test(String(p.code || '')) || deadline - Date.now() < 1500) continue;
        const d = await getJson(`${db.world}/api/v2/product/${p.code}?fields=image_front_url`, deadline).catch(() => null);
        const img = d && d.product && d.product.image_front_url;
        if (typeof img === 'string') return img;
      }
    } catch (e) { /* try the legacy search */ }
  }
  const legacy = (t, size) => dbSearch(`${db.world}/cgi/search.pl?search_terms=${encodeURIComponent(t)}&search_simple=1&action=process&json=1&page_size=${size}&fields=${fields}`, deadline);
  let hit = ranked(await legacy(terms, 20)).find(imageOf);
  // The legacy search wants every word, so a long product name ("Active Mineral Sunscreen Cream SPF 30") often
  // finds nothing: search the brand alone and rank its products by the words they share with the name.
  if (!hit && words.length && deadline - Date.now() > 2000) hit = ranked(await legacy(brand.slice(0, 80), 100)).find(p => imageOf(p) && words.some(w => shares(p, w)));
  if (!hit) throw new Error(`no ${db.label} match`);
  return imageOf(hit);
}

// Only the module's own short reasons are passed on (they reach the browser); anything else is just 'failed'.
const OWN_REASON = /^(HTTP \d{3}|too large|not an image|out of time|bad JSON|no brand to match|no Open Food Facts match|no Open Beauty Facts match|the page names no product image|not a \/products\/ page|no image in the product data)$/;
const httpsish = v => typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) && v.length <= 1000;
// Retailer pages that block automated downloads: never worth a request.
const BLOCKED_HOST = /(^|\.)(costco\.com|aldi\.us|aldi\.com)$/i;
function altPages(v, main) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s+/) : [];
  const out = [];
  for (const raw of list) {
    if (!httpsish(raw) || raw === main || out.includes(raw)) continue;
    try { if (BLOCKED_HOST.test(new URL(raw).hostname)) continue; } catch (e) { continue; }
    out.push(raw);
    if (out.length >= MAX_ALT_PAGES) break;
  }
  return out;
}

async function findProductImage(q, { deadline = Date.now() + 9000 } = {}) {
  const tried = [];
  // Each source gets at most `share` ms of what is left, so one slow site cannot starve the rest.
  const attempt = async (source, share, fn) => {
    if (deadline - Date.now() < 500) { tried.push(`${source}: out of time`); return null; }
    const until = Math.min(deadline, Date.now() + share);
    try { const r = await fn(until); return r ? { ...r, source } : null; }
    catch (e) { tried.push(`${source}: ${e.refused ? e.message : (e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timed out' : (OWN_REASON.test(String(e.message)) ? String(e.message) : 'failed'))}`); return null; }
  };
  const pages = [...(httpsish(q.page) ? [{ url: q.page, label: 'page' }] : []), ...altPages(q.alt_pages, q.page).map((url, i) => ({ url, label: `page ${i + 2}` }))];
  let hit = null;
  if (httpsish(q.image)) hit = await attempt('image', 3500, until => imageFromLink(q.image, until));
  for (const pg of pages) {
    if (hit) break;
    hit = await attempt(pg.label, 3500, until => imageFromPage(pg.url, until));
    if (!hit && shopifyHandle(pg.url)) hit = await attempt(`${pg.label} shopify`, 2500, until => shopifyImage(pg.url, until));
  }
  if (!hit && q.brand) {
    const order = BEAUTY.test(`${q.brand} ${q.name || ''}`) ? ['openbeautyfacts', 'openfoodfacts'] : ['openfoodfacts', 'openbeautyfacts'];
    for (const key of order) {
      if (hit) break;
      hit = await attempt(key, 4500, async until => getImage(await dbImage(DBS[key], q.brand, q.name, until), until));
    }
  }
  if (!hit) { const e = new Error('no image found'); e.tried = tried; throw e; }
  return { ...hit, tried };
}

module.exports = { deps, findProductImage, checkUrl, safeGet, sniff, pageImages, shopifyHandle, altPages, privateAddress, MAX_HTML, MAX_IMAGE, MAX_HOPS, MAX_ALT_PAGES, UA };
