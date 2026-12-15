// Guide Studio links: the affiliate link library and link checks.
//   GET                                   → { library }
//   POST { action: 'add', entry: { brand, product, url, program?, productUrl? } } → { library }
//   POST { action: 'remove', url }        → { library }
//   POST { action: 'check', id?, urls: [≤5] } → { results: [{ url, ok, status }] }   (HEAD, then GET, as check-guide does;
//                                                                            401/403/429 → ok with unverified: true)
//        https only; hosts that resolve to private, loopback or link-local addresses are refused, and every
//        redirect hop is checked again, so the check cannot be used to probe the server's network. With an
//        id, the results are saved on the draft and publish verifies them (it never trusts the browser).
//
// The library starts empty. A link added here renders rel="sponsored nofollow noopener" in the
// preview at once, and is committed to affiliates.json on the next publish.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const studio = require('./lib/studio.js');
const { req: repoRequire } = require('./lib/studio-render.js');
const dns = require('node:dns').promises;
const net = require('node:net');
const affiliates = repoRequire('scripts/lib/affiliates.js');

export const config = { path: '/.netlify/functions/studio-links' };

const HTTPS = /^https:\/\/[^\s"'<>]+$/;
// ---------- safe link check ----------
function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    // 192.0.0.0/16 is not reserved as a whole: only 192.0.0.0/24 (IETF protocol assignments) and
    // 192.0.2.0/24 (TEST-NET-1) are special-use. The rest, such as Automattic's public 192.0.64.0/18, is allowed.
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19));
  }
  const v = ip.toLowerCase();
  // IPv4-mapped IPv6. A URL parser rewrites [::ffff:127.0.0.1] as [::ffff:7f00:1], so read the hex form too.
  const mapped = /^::ffff:(.+)$/.exec(v);
  if (mapped) {
    if (net.isIPv4(mapped[1])) return privateAddress(mapped[1]);
    const h = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped[1]);
    if (!h) return true;
    const hi = parseInt(h[1], 16), lo = parseInt(h[2], 16);
    return privateAddress(String(hi >> 8) + '.' + String(hi & 255) + '.' + String(lo >> 8) + '.' + String(lo & 255));
  }
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}
async function publicHttps(url) {
  let u;
  try { u = new URL(url); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) return false;
  try {
    const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: true });
    return addrs.length > 0 && !addrs.some(a => privateAddress(a.address));
  } catch (e) { return false; }
}
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36', accept: 'text/html,*/*' };
async function fetchChecked(url, method) {
  for (let hop = 0; hop < 6; hop++) {
    if (!(await publicHttps(url))) return { status: 'blocked' };
    const r = await fetch(url, { method, redirect: 'manual', headers: UA, signal: AbortSignal.timeout(12000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url).href; continue; }
    return { status: r.status, ok: r.ok };
  }
  return { status: 'redirects' };
}
const UNVERIFIABLE = [401, 403, 429];
// Sites that answer 404 (not 403) to data-centre servers for pages that load fine in a browser.
// fda.gov does this for every page, the recalls index included. A 404 from them is unverified, not dead.
const FALSE_404_HOSTS = ['fda.gov'];
const false404 = url => { try { const h = new URL(url).hostname; return FALSE_404_HOSTS.some(d => h === d || h.endsWith('.' + d)); } catch (e) { return false; } };
async function linkOk(url) {
  try {
    let r = await fetchChecked(url, 'HEAD');
    if ([403, 404, 405].includes(r.status)) r = await fetchChecked(url, 'GET');
    // 401/403/429 are how many sites (usda.gov, cdc.gov, npr.org) turn away requests from data-centre
    // servers. The page itself is fine in a browser, so these do not block publish: they come back as
    // ok but unverified, and the publish log lists them for a person to click.
    if (UNVERIFIABLE.includes(r.status)) return { ok: true, unverified: true, status: r.status };
    if (r.status === 404 && false404(url)) return { ok: true, unverified: true, status: r.status };
    return { ok: !!r.ok, status: typeof r.status === 'number' ? r.status : r.status === 'blocked' ? 'not a public https address' : 'too many redirects' };
  } catch (e) { return { ok: false, status: e && e.name === 'TimeoutError' ? 'timeout' : 'error' }; }
}

const clean = (v, n = 200) => String(v || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

export default async (req) => {
  const denied = studio.guard(req);
  if (denied) return denied;
  if (req.method === 'GET') return studio.json(200, { ok: true, library: await studio.getLibrary() });
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  const b = await studio.readBody(req);
  if (!b) return studio.json(400, { ok: false, error: 'json' });

  if (b.action === 'add') {
    const e = b.entry || {};
    const entry = { brand: clean(e.brand, 80), product: clean(e.product, 160), url: clean(e.url, 1000), program: clean(e.program, 80), productUrl: clean(e.productUrl, 1000), added: new Date().toISOString().slice(0, 10) };
    if (!entry.brand || !entry.product || !HTTPS.test(entry.url)) return studio.json(400, { ok: false, error: 'Brand, product and an https affiliate link are required' });
    if (entry.productUrl && !HTTPS.test(entry.productUrl)) entry.productUrl = '';
    const lib = (await studio.getLibrary()).filter(x => affiliates.norm(x.url) !== affiliates.norm(entry.url));
    lib.push(entry);
    await studio.setLibrary(lib);
    return studio.json(200, { ok: true, library: lib });
  }
  if (b.action === 'remove') {
    const lib = (await studio.getLibrary()).filter(x => affiliates.norm(x.url) !== affiliates.norm(b.url));
    await studio.setLibrary(lib);
    return studio.json(200, { ok: true, library: lib });
  }
  if (b.action === 'check') {
    const urls = (Array.isArray(b.urls) ? b.urls : []).map(u => String(u).slice(0, 2000)).slice(0, 5);
    const results = await Promise.all(urls.map(async url => { const r = await linkOk(url); return { url, ok: r.ok, status: r.status, ...(r.unverified ? { unverified: true } : {}) }; }));
    if (b.id && /^[a-f0-9]{16}$/.test(String(b.id))) {
      await studio.store.update(`drafts/${b.id}.json`, d => {
        if (!d || !d.publish) return undefined;
        d.publish.links = d.publish.links || {};
        for (const r of results) d.publish.links[r.url] = r.ok;
        return d;
      });
    }
    return studio.json(200, { ok: true, results });
  }
  return studio.json(400, { ok: false, error: 'action' });
};
