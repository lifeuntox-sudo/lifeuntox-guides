// Guide Studio images: covers (Kie.ai, house-style reference), CTA box ads (uploaded, or generated
// from a campaign spec in banners/), and the images a draft has picked but not yet published.
//
// Long work is split into short calls the browser drives: 'cover' and 'banner' only start Kie.ai
// tasks; the browser then calls 'poll' for each candidate until it is ready.
//
//   GET  ?id=&path=   a picked image (pending publish)        GET ?id=&cid=   a candidate
//   POST { action: 'cover',  id, count?, note? }                → { draft }  (count 1–3)
//   POST { action: 'banner', id, campaign, kind: 'promo'|'cta', count? } → { draft }
//   POST { action: 'poll',   id, cid }                          → { draft }
//   POST { action: 'upload', id, kind: 'cover'|'promo'|'cta', data: <base64 png> } → { draft }
//        (PNG only, magic bytes checked, re-encoded on the server at choose, so nothing but pixels survives)
//   POST { action: 'choose', id, cid }                          → { draft }  (sets cover / inserts the ad line)
//   POST { action: 'discard', id, cid }                         → { draft }
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const studio = require('./lib/studio.js');
const { req: repoRequire, parseFrontmatter, fileExists } = require('./lib/studio-render.js');
const kie = repoRequire('scripts/lib/kie.js');
const cover = repoRequire('scripts/make-cover.js');
const banner = repoRequire('scripts/make-banner.js');
const png = repoRequire('scripts/lib/png.js');
const { setFrontmatterField } = repoRequire('scripts/lib/frontmatter.js');

export const config = { path: '/.netlify/functions/studio-image' };

const KINDS = ['cover', 'promo', 'cta'];
const MAX_UPLOAD = 4 * 1024 * 1024;   // decoded PNG bytes; the request body is capped at 6 MB
const candKey = (id, cid) => `img/${id}/cand-${cid}`;
const pickKey = (id, p) => `img/${id}/pick-${crypto.createHash('sha1').update(p).digest('hex').slice(0, 16)}`;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = b => !!b && b.length > 8 && Buffer.from(b.subarray(0, 8)).equals(PNG_SIG);

// Reference uploads to Kie.ai are temporary; reuse them for 12 hours.
async function refUrl(name, file) {
  const cache = (await studio.store.getJSON('kie/refs.json')) || {};
  const hit = cache[name];
  if (hit && Date.now() - hit.at < 12 * 3600 * 1000) return hit.url;
  const url = await kie.uploadImage(fs.readFileSync(file), path.basename(file));
  cache[name] = { url, at: Date.now() };
  await studio.store.setJSON('kie/refs.json', cache);
  return url;
}

function insertAd(md, kind, sitePath, alt) {
  const lines = md.split(/\r?\n/);
  const open = lines.findIndex(l => new RegExp(`^:::${kind}(\\s|$)`).test(l));
  if (open < 0) throw studio.safeError(`the guide has no :::${kind} block`);
  let i = open + 1;
  while (i < lines.length && lines[i].trim() !== ':::') {
    if (/^!\[[^\]]*\]\([^)]+\)\s*$/.test(lines[i].trim())) { lines[i] = `![${alt}](${sitePath})`; return lines.join('\n'); }
    i++;
  }
  lines.splice(open + 1, 0, `![${alt}](${sitePath})`);
  return lines.join('\n');
}

function nextPath(draft, make) {
  const exists = fileExists(draft);
  for (let n = 1; n < 100; n++) { const p = make(n); if (!exists(p)) return p; }
  throw studio.safeError('no free file name');
}

export default async (req) => {
  const denied = studio.guard(req);
  if (denied) return denied;
  const url = new URL(req.url);

  if (req.method === 'GET') {
    const d = await studio.getDraft(url.searchParams.get('id'));
    if (!d) return new Response('not found', { status: 404 });
    let key = null, mime = 'image/jpeg';
    const p = url.searchParams.get('path'), cid = url.searchParams.get('cid');
    if (p && d.images && d.images[p]) ({ key, mime } = d.images[p]);
    else if (cid) { const c = (d.candidates || []).find(x => x.cid === cid && x.state === 'ready'); if (c) { key = c.key; mime = c.mime; } }
    const buf = key && await studio.store.getBin(key);
    if (!buf) return new Response('not found', { status: 404 });
    return new Response(buf, { status: 200, headers: { 'content-type': mime, 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' } });
  }
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  const b = await studio.readBody(req, 6 * 1024 * 1024);
  if (!b) return studio.json(400, { ok: false, error: 'json' });
  const d = await studio.getDraft(b.id);
  if (!d) return studio.json(404, { ok: false, error: 'not_found' });
  d.candidates = d.candidates || []; d.images = d.images || {};
  let fm;
  try { fm = parseFrontmatter(d.md).data; } catch (e) { return studio.json(400, { ok: false, error: 'The draft frontmatter does not parse. Fix it in the editor first.' }); }
  const slug = fm.slug;
  const save = async () => studio.json(200, { ok: true, draft: await studio.saveDraft(d) });

  try {
    if (b.action === 'cover' || b.action === 'banner') {
      if (!process.env.KIE_API_KEY) return studio.json(503, { ok: false, error: 'KIE_API_KEY is not set on the server' });
      const count = Math.max(1, Math.min(3, Number(b.count) || (b.action === 'cover' ? 3 : 2)));
      let input, kind;
      if (b.action === 'cover') {
        kind = 'cover';
        const opts = { resolution: '2K', note: String(b.note || '').slice(0, 300) };
        try { opts.logoUrl = await refUrl('logo', path.join(studio.ROOT, 'site', 'assets', 'lifeuntox-logo.png')); } catch (e) { /* no wordmark reference */ }
        try { opts.styleUrl = await refUrl('style', cover.STYLE_REFERENCE); } catch (e) { /* no style reference */ }
        input = cover.coverInput(cover.buildPrompt(fm, opts), opts);
      } else {
        kind = b.kind === 'cta' ? 'cta' : 'promo';
        const name = String(b.campaign || '').replace(/[^a-z0-9-]/gi, '');
        const file = path.join(banner.SPEC_DIR, `${name}.json`);
        if (!name || !fs.existsSync(file)) return studio.json(404, { ok: false, error: `no campaign spec banners/${name}.json` });
        const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
        const f = banner.FORMATS[kind];
        input = banner.bannerInput(banner.buildPrompt(spec, kind, f), spec, f, '2K');
      }
      for (let i = 0; i < count; i++) {
        const taskId = await kie.createTask(input);
        d.candidates.push({ cid: studio.newId(), kind, source: 'kie', taskId, state: 'pending', created: new Date().toISOString() });
      }
      return save();
    }

    if (b.action === 'upload') {
      const kind = KINDS.includes(b.kind) ? b.kind : null;
      const buf = Buffer.from(String(b.data || '').replace(/^data:[^,]+,/, ''), 'base64');
      if (!kind || !buf.length || buf.length > MAX_UPLOAD || !isPng(buf)) return studio.json(400, { ok: false, error: 'Send a PNG under 4 MB' });
      const cid = studio.newId(), mime = 'image/png';
      await studio.store.setBin(candKey(d.id, cid), buf);
      d.candidates.push({ cid, kind, source: 'upload', state: 'ready', key: candKey(d.id, cid), mime, created: new Date().toISOString() });
      return save();
    }

    const c = d.candidates.find(x => x.cid === b.cid);
    if (!c) return studio.json(404, { ok: false, error: 'no such candidate' });

    if (b.action === 'poll') {
      if (c.state !== 'pending') return save();
      const t = await kie.getTask(c.taskId);
      if (t.state === 'fail') { c.state = 'fail'; c.error = 'The image service could not make this one. Try again.'; }
      else if (t.state === 'success') {
        const buf = await kie.download(t.url);
        if (!isPng(buf)) { c.state = 'fail'; c.error = 'The image service sent a file that is not a PNG.'; return save(); }
        await studio.store.setBin(candKey(d.id, c.cid), buf);
        Object.assign(c, { state: 'ready', key: candKey(d.id, c.cid), mime: 'image/png' });
      } else c.progress = t.progress;
      return save();
    }

    if (b.action === 'discard') {
      if (c.key) await studio.store.del(c.key);
      d.candidates = d.candidates.filter(x => x !== c);
      return save();
    }

    if (b.action === 'choose') {
      if (c.state !== 'ready') return studio.json(409, { ok: false, error: 'not ready yet' });
      if (!slug) return studio.json(400, { ok: false, error: 'the draft has no slug' });
      let buf = await studio.store.getBin(c.key);
      if (!buf) return studio.json(404, { ok: false, error: 'image gone' });
      let sitePath, mime;
      if (c.kind === 'cover') {
        // Covers are 1200×1600 PNGs; the build derives the JPEGs.
        if (!isPng(buf)) return studio.json(400, { ok: false, error: 'Covers must be PNG (generate one, or upload a PNG)' });
        // Always decode and re-encode: only pixels reach the site, never extra chunks from the source file.
        { let img = png.decode(buf); if (img.width !== cover.TARGET.width || img.height !== cover.TARGET.height) img = png.resize(img, cover.TARGET.width, cover.TARGET.height); buf = png.encode(img); } mime = 'image/png';
        for (const p of Object.keys(d.images)) if (d.images[p].kind === 'cover') { await studio.store.del(d.images[p].key); delete d.images[p]; }
        sitePath = nextPath(d, n => `assets/covers/${slug}-${n}.png`);
        d.md = setFrontmatterField(d.md, 'cover', sitePath);
      } else {
        // Ads are square 1200×1200 JPEGs, always re-encoded from the PNG candidate.
        if (!isPng(buf)) return studio.json(400, { ok: false, error: 'Ads must be PNG. Upload the image again.' });
        buf = banner.toJpeg(buf, banner.FORMATS[c.kind]).jpg;
        mime = 'image/jpeg';
        for (const p of Object.keys(d.images)) if (d.images[p].kind === c.kind) { await studio.store.del(d.images[p].key); delete d.images[p]; }
        sitePath = nextPath(d, n => `assets/banners/${slug}-${c.kind}-${n}.jpg`);
        const alt = String(b.alt || (fm.sponsor ? `${fm.sponsor} offer for Lifeuntox readers` : 'Offer for Lifeuntox readers')).replace(/[\[\]()]/g, '').slice(0, 140);
        d.md = insertAd(d.md, c.kind, sitePath, alt);
      }
      const key = pickKey(d.id, sitePath);
      await studio.store.setBin(key, buf);
      d.images[sitePath] = { key, mime, kind: c.kind };
      for (const x of d.candidates) if (x.kind === c.kind) delete x.chosenAs;
      c.chosenAs = sitePath;
      return save();
    }
    return studio.json(400, { ok: false, error: 'action' });
  } catch (e) {
    return studio.failResponse(e, 'The image service');
  }
};
