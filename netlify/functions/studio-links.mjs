// Guide Studio links: the affiliate link library and link checks.
//   GET                                   → { library }
//   POST { action: 'add', entry: { brand, product, url, program?, productUrl? } } → { library }
//   POST { action: 'remove', url }        → { library }
//   POST { action: 'check', urls: [≤5] }  → { results: [{ url, ok, status }] }   (HEAD, then GET, as check-guide does)
//
// The library starts empty. A link added here renders rel="sponsored nofollow noopener" in the
// preview at once, and is committed to affiliates.json on the next publish.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const studio = require('./lib/studio.js');
const { req: repoRequire } = require('./lib/studio-render.js');
const { headOk } = repoRequire('scripts/lib/check.js');
const affiliates = repoRequire('scripts/lib/affiliates.js');

export const config = { path: '/.netlify/functions/studio-links' };

const HTTPS = /^https:\/\/[^\s"'<>]+$/;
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
    const urls = (Array.isArray(b.urls) ? b.urls : []).filter(u => /^https?:\/\//.test(u)).slice(0, 5);
    const results = await Promise.all(urls.map(async url => { const r = await headOk(url); return { url, ok: r.ok, status: r.status }; }));
    return studio.json(200, { ok: true, results });
  }
  return studio.json(400, { ok: false, error: 'action' });
};
