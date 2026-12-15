// Guide Studio images: covers (Kie.ai, house-style reference), CTA box ads (uploaded, or generated
// from a campaign spec in banners/), in-article photos (Kie.ai from a photo plan, or uploaded real
// photos), product comparison cards (composed here from uploaded front-of-pack photos), and the images
// a draft has picked but not yet published.
//
// Long work is split into short calls the browser drives: 'cover' and 'banner' only start Kie.ai
// tasks; the browser then calls 'poll' for each candidate until it is ready.
//
//   GET  ?id=&path=   a picked image (pending publish)        GET ?id=&cid=   a candidate
//   POST { action: 'cover',  id, count?, note? }                → { draft }  (count 1–3)
//   POST { action: 'banner', id, campaign, kind: 'promo'|'cta', count? } → { draft }
//   POST { action: 'poll',   id, cid }                          → { draft }
//   POST { action: 'upload', id, kind: 'cover'|'promo'|'cta'|'photo', data: <base64 png>, alt?, name?, sid? } → { draft }
//        (PNG only, magic bytes and dimensions checked, re-encoded on the server at choose, so nothing but
//        pixels survives. The browser turns a picked JPEG or PNG into a PNG first: see studio.js.)
//   POST { action: 'plan', id, plan: { style, images: [{ sid?, kind, name, aspect, prompt, alt, after, product?, usual?, swap?, caption? }] } } → { draft }
//        the photo plan (AI-proposed or edited by hand; the spec convention of images/<slug>.json). kind: 'photo'
//        (Kie.ai), 'product' (one real front-of-pack photo) or 'card' (usual pick vs cleaner swap); product, usual
//        and swap are { brand, name, page, alt_pages, image } with https URLs only (alt_pages: up to 2 other retailer pages).
//   POST { action: 'photo', id, sid, count? }                   → { draft }  (Kie.ai candidates for one photo slot, 1–3, default 1)
//   POST { action: 'fetch', id, image?, page?, alt_pages?, brand?, name? }  → { mime, data: <base64>, source }
//        a product's real photo, found by the server (lib/product-image.js: direct image, then the page's
//        JSON-LD Product image / og:image / twitter:image, the store's Shopify product data, the other retailer
//        pages, then Open Food Facts and Open Beauty Facts by brand). JPEG, PNG, WebP, GIF or AVIF,
//        checked by magic bytes; nothing is stored. The browser decodes it, makes a PNG and calls 'product' or 'card'.
//   POST { action: 'card', id, usual: { data, name }, swap: { data, name }, caption?, alt?, name?, sid? } → { draft }
//        a "Usual pick / Cleaner swap" card composed here (scripts/lib/packshot.js), as a ready candidate
//   POST { action: 'product', id, data, name, caption?, alt?, sid? } → { draft }  one product on its own, same look
//        upload, card and product take the plan slot's sid: choose then places the image at the slot's "after"
//        and reuses its file path.
//   POST { action: 'choose', id, cid, alt?, line?, reviewed? }  → { draft }
//        cover: sets the cover; promo/cta: inserts the ad line; photo/card: a 1200 px JPEG at
//        assets/guides/<slug>-<name>-<n>.jpg, its image line placed after the slot's "after" text or the
//        editor's cursor line. cards and product photos need reviewed: true
//        (a person checked the photos are the front of the right product) and add the packaging disclosure.
//        Logos and brand names are allowed in AI photos (the user's direction, 2026-12-09).
//   POST { action: 'discard', id, cid }                         → { draft }
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fs = require('fs');
const path = require('path');
const studio = require('./lib/studio.js');
const { req: repoRequire, parseFrontmatter, fileExists, build } = require('./lib/studio-render.js');
const kie = repoRequire('scripts/lib/kie.js');
const cover = repoRequire('scripts/make-cover.js');
const banner = repoRequire('scripts/make-banner.js');
const png = repoRequire('scripts/lib/png.js');
const { setFrontmatterField } = repoRequire('scripts/lib/frontmatter.js');
const photos = repoRequire('scripts/lib/photos.js');
const packshot = repoRequire('scripts/lib/packshot.js');
const productImage = require('./lib/product-image.js');

export const config = { path: '/.netlify/functions/studio-image' };

const KINDS = ['cover', 'promo', 'cta', 'photo'];
const MAX_UPLOAD = 4 * 1024 * 1024;   // decoded PNG bytes; the request body is capped at 6 MB
const MAX_SIDE = 4096;                // refuse larger PNGs before decoding them (a tiny file can claim a huge canvas)
const PACK_NOTE = "Product photos are each brand's own packaging, shown for comparison; the brands do not endorse this guide.";
const candKey = (id, cid) => `img/${id}/cand-${cid}`;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = b => !!b && b.length > 8 && Buffer.from(b.subarray(0, 8)).equals(PNG_SIG);
const sizeOk = b => { try { const { width, height } = png.dimensions(b); return width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE; } catch (e) { return false; } };
const pngFrom = data => Buffer.from(String(data || '').replace(/^data:[^,]+,/, ''), 'base64');
const decodeSafe = buf => { if (!isPng(buf) || !sizeOk(buf)) throw studio.safeError('Send a PNG under 4 MB and at most 4096 px on each side'); try { return png.decode(buf); } catch (e) { throw studio.safeError('That PNG could not be read. Save it again and retry.'); } };

// The photo plan, cleaned: names become file-name words (unique), text fields are capped, URLs are https only.
const SLOT_KINDS = ['photo', 'product', 'card'];
const line1 = (v, n) => String(v == null ? '' : v).replace(/[\r\n<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const httpsUrl = v => (/^https:\/\/[^\s"'<>]+$/.test(String(v || '')) && String(v).length <= 1000 ? String(v) : '');
// alt_pages: up to 2 other https retailer pages for the same product (a list, or the form's space-separated text).
const altPages = (v, main) => productImage.altPages(v, main);
const cleanItem = o => { o = o && typeof o === 'object' ? o : {}; const page = httpsUrl(o.page); return { brand: line1(o.brand, 80), name: line1(o.name, 160), page, alt_pages: altPages(o.alt_pages, page), image: httpsUrl(o.image) }; };
function cleanPlan(p, old) {
  const prev = (old && old.slots) || [], used = new Set();
  const slots = (Array.isArray(p && (p.images || p.slots)) ? (p.images || p.slots) : []).slice(0, 12).map(s => {
    s = s && typeof s === 'object' ? s : {};
    const before = prev.find(o => o.sid === s.sid);
    let name = photos.nameWord(s.name || s.alt), base = name;
    for (let k = 2; used.has(name); k++) name = `${base}-${k}`;
    used.add(name);
    const kind = SLOT_KINDS.includes(s.kind) ? s.kind : 'photo';
    const slot = { sid: before ? before.sid : studio.newId(), kind, name, aspect: photos.aspectOf(s.aspect), prompt: String(s.prompt || '').slice(0, 1500),
      alt: photos.cleanAlt(s.alt), after: String(s.after || '').replace(/[\r\n]+/g, ' ').slice(0, 200), path: before && before.name === name ? before.path || null : null };
    // The product fields are kept whatever the kind, so switching a slot's kind back and forth loses nothing.
    return Object.assign(slot, { product: cleanItem(s.product), usual: cleanItem(s.usual), swap: cleanItem(s.swap), caption: line1(s.caption, 120) });
  });
  return { style: String((p && p.style) || '').slice(0, 1500), slots };
}
const itemName = it => { const b = line1(it && it.brand, 80), n = line1(it && it.name, 160); return !b ? n : n.toLowerCase().startsWith(b.toLowerCase()) ? n : `${b} ${n}`.trim(); };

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
    // Always revalidate: a replaced ad or cover keeps its path, and the browser must not show the old copy for 10 minutes.
    const etag = key ? `"${String(key).split('/').pop()}"` : null;
    if (etag && req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag, 'cache-control': 'private, no-cache' } });
    return new Response(buf, { status: 200, headers: { 'content-type': mime, 'cache-control': 'private, no-cache', ...(etag ? { etag } : {}), 'x-content-type-options': 'nosniff' } });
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
  // Writes go through studio.updateDraft: slow work first, then one small change to the fresh draft.
  const commit = async fn => {
    const draft = await studio.updateDraft(d.id, cur => { cur.candidates = cur.candidates || []; cur.images = cur.images || {}; return fn(cur); });
    return draft ? studio.json(200, { ok: true, draft }) : studio.json(404, { ok: false, error: 'not_found' });
  };
  const fmOf = md => { try { return parseFrontmatter(md).data; } catch (e) { throw studio.safeError('The draft frontmatter does not parse. Fix it in the editor first.'); } };
  // An optional plan slot for the new candidate: it must be in the plan, so choose can place it there.
  const slotSid = () => {
    if (b.sid == null || b.sid === '') return null;
    const slot = ((d.photoPlan && d.photoPlan.slots) || []).find(s => s.sid === b.sid);
    if (!slot) throw studio.safeError('no such photo slot', 404);
    return slot.sid;
  };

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
      const added = [];
      for (let i = 0; i < count; i++) {
        const taskId = await kie.createTask(input);
        added.push({ cid: studio.newId(), kind, source: 'kie', taskId, state: 'pending', created: new Date().toISOString() });
      }
      return commit(cur => { cur.candidates.push(...added); });
    }

    if (b.action === 'upload') {
      const kind = KINDS.includes(b.kind) ? b.kind : null;
      const sid = kind === 'photo' ? slotSid() : null;
      const buf = Buffer.from(String(b.data || '').replace(/^data:[^,]+,/, ''), 'base64');
      if (!kind || !buf.length || buf.length > MAX_UPLOAD || !isPng(buf) || !sizeOk(buf)) return studio.json(400, { ok: false, error: 'Send a PNG under 4 MB and at most 4096 px on each side' });
      const cid = studio.newId(), mime = 'image/png';
      await studio.store.setBin(candKey(d.id, cid), buf);
      const extra = kind === 'photo' ? { alt: photos.cleanAlt(b.alt), name: photos.nameWord(b.name || b.alt) } : {};
      const cand = { cid, kind, source: 'upload', state: 'ready', key: candKey(d.id, cid), mime, created: new Date().toISOString(), ...extra, ...(sid ? { sid } : {}) };
      return commit(cur => { cur.candidates.push(cand); });
    }

    if (b.action === 'plan') {
      return commit(cur => { cur.photoPlan = cleanPlan(b.plan, cur.photoPlan); });
    }

    if (b.action === 'photo') {
      if (!process.env.KIE_API_KEY) return studio.json(503, { ok: false, error: 'KIE_API_KEY is not set on the server' });
      const slot = ((d.photoPlan && d.photoPlan.slots) || []).find(s => s.sid === b.sid);
      if (!slot) return studio.json(404, { ok: false, error: 'no such photo slot' });
      if ((slot.kind || 'photo') !== 'photo') return studio.json(400, { ok: false, error: 'This slot shows a real product photo: use Get photos.' });
      if (!slot.prompt.trim()) return studio.json(400, { ok: false, error: 'Describe the photo first (the subject prompt).' });
      const count = Math.max(1, Math.min(3, Number(b.count) || 1));
      const input = photos.photoInput(photos.photoPrompt(d.photoPlan.style, slot.prompt), slot.aspect);
      const added = [];
      for (let i = 0; i < count; i++) {
        const taskId = await kie.createTask(input);
        added.push({ cid: studio.newId(), kind: 'photo', sid: slot.sid, source: 'kie', taskId, state: 'pending', created: new Date().toISOString() });
      }
      return commit(cur => { cur.candidates.push(...added); });
    }

    if (b.action === 'fetch') {
      const q = {};
      for (const k of ['image', 'page']) if (b[k]) { q[k] = httpsUrl(b[k]); if (!q[k]) return studio.json(400, { ok: false, error: 'Product links must be https:// addresses.' }); }
      q.alt_pages = altPages(b.alt_pages, q.page);
      q.brand = line1(b.brand, 80); q.name = line1(b.name, 160);
      if (!q.image && !q.page && !q.alt_pages.length && !q.brand) return studio.json(400, { ok: false, error: 'Give the product page, an image link or the brand first.' });
      let hit;
      try { hit = await productImage.findProductImage(q, { deadline: Date.now() + 9000 }); }
      catch (e) {
        // The reasons are the studio's own short words (HTTP status, timed out, refused: …), never upstream text.
        const why = (e.tried || []).map(t => t.replace(/^openfoodfacts:/, 'Open Food Facts:').replace(/^openbeautyfacts:/, 'Open Beauty Facts:').replace(/ shopify:/, ' (Shopify data):')).join('; ');
        return studio.json(404, { ok: false, error: `No product photo found for ${itemName(q) || 'this product'}${why ? ` (${why})` : ''}. Add the official product page or a direct image link in the slot, try again in a minute, or upload the photo by hand below.`, tried: e.tried || [] });
      }
      // Netlify caps a function response at 6 MB, base64 included.
      if (hit.buf.length > 4.3 * 1024 * 1024) return studio.json(413, { ok: false, error: 'That product photo is over 4.3 MB. Save it and upload it by hand below.' });
      return studio.json(200, { ok: true, mime: hit.mime, data: hit.buf.toString('base64'), source: hit.source, from: hit.url, tried: hit.tried });
    }

    if (b.action === 'product') {
      const sid = slotSid();
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!name) return studio.json(400, { ok: false, error: 'Name the product.' });
      const buf = pngFrom(b.data);
      if (!buf.length || buf.length > 2 * 1024 * 1024) return studio.json(400, { ok: false, error: 'The product photo must be a PNG under 2 MB' });
      const img = decodeSafe(buf);
      const caption = String(b.caption || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const out = png.encode(packshot.single({ img, name, caption }));
      const cid = studio.newId();
      await studio.store.setBin(candKey(d.id, cid), out);
      const cand = { cid, kind: 'product', source: 'product', state: 'ready', key: candKey(d.id, cid), mime: 'image/png', created: new Date().toISOString(),
        alt: photos.cleanAlt(b.alt) || `The front of the ${name} package`, name: photos.nameWord(b.name), product: name, caption, ...(sid ? { sid } : {}) };
      return commit(cur => { cur.candidates.push(cand); });
    }

    if (b.action === 'card') {
      const sid = slotSid();
      const sides = {};
      for (const k of ['usual', 'swap']) {
        const s = b[k] || {}, name = String(s.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        const buf = pngFrom(s.data);
        if (!name) return studio.json(400, { ok: false, error: `Name the ${k === 'usual' ? 'usual pick' : 'cleaner swap'} product.` });
        if (!buf.length || buf.length > 2 * 1024 * 1024) return studio.json(400, { ok: false, error: 'Each product photo must be a PNG under 2 MB' });
        sides[k] = { img: decodeSafe(buf), name };
      }
      const caption = String(b.caption || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const out = png.encode(packshot.compose({ usual: sides.usual, swap: sides.swap, caption }));
      const cid = studio.newId();
      await studio.store.setBin(candKey(d.id, cid), out);
      const alt = photos.cleanAlt(b.alt) || `${sides.usual.name} next to ${sides.swap.name}`;
      const cand = { cid, kind: 'card', source: 'card', state: 'ready', key: candKey(d.id, cid), mime: 'image/png', created: new Date().toISOString(),
        alt, name: photos.nameWord(b.name || sides.swap.name), usual: sides.usual.name, swap: sides.swap.name, caption, ...(sid ? { sid } : {}) };
      return commit(cur => { cur.candidates.push(cand); });
    }

    const c = d.candidates.find(x => x.cid === b.cid);
    if (!c) return studio.json(404, { ok: false, error: 'no such candidate' });
    const candOf = cur => cur.candidates.find(x => x.cid === c.cid);

    if (b.action === 'poll') {
      if (c.state !== 'pending') return studio.json(200, { ok: true, draft: d });
      const t = await kie.getTask(c.taskId);
      let patch;
      if (t.state === 'fail') patch = { state: 'fail', error: 'The image service could not make this one. Try again.' };
      else if (t.state === 'success') {
        const buf = await kie.download(t.url);
        if (!isPng(buf) || (c.kind === 'photo' && !sizeOk(buf))) patch = { state: 'fail', error: 'The image service sent a file that is not a PNG.' };
        else { await studio.store.setBin(candKey(d.id, c.cid), buf); patch = { state: 'ready', key: candKey(d.id, c.cid), mime: 'image/png' }; }
      } else patch = { progress: t.progress };
      return commit(cur => { const x = candOf(cur); if (!x || x.state !== 'pending') return false; Object.assign(x, patch); });
    }

    if (b.action === 'discard') {
      const res = await commit(cur => { cur.candidates = cur.candidates.filter(x => x.cid !== c.cid); });
      if (c.key) await studio.store.del(c.key);
      return res;
    }

    if (b.action === 'choose') {
      if (c.state !== 'ready') return studio.json(409, { ok: false, error: 'not ready yet' });
      if (!slug) return studio.json(400, { ok: false, error: 'the draft has no slug' });
      let buf = await studio.store.getBin(c.key);
      if (!buf) return studio.json(404, { ok: false, error: 'image gone' });
      // 1. Re-encode (pixels only) and store under a fresh key. 2. Change the draft atomically.
      // 3. Delete the files the change replaced (or this one, if the change failed).
      let mime, change;
      if (c.kind === 'photo' || c.kind === 'card' || c.kind === 'product') {
        const slot0 = c.sid ? ((d.photoPlan && d.photoPlan.slots) || []).find(s => s.sid === c.sid) : null;
        const alt = photos.cleanAlt(b.alt || (slot0 && slot0.alt) || c.alt);
        if (!alt) return studio.json(400, { ok: false, error: 'Write the alt text first: what the photo shows, in a few plain words.' });
        const packshotKind = c.kind === 'card' || c.kind === 'product';
        if (packshotKind && b.reviewed !== true) return studio.json(400, { ok: false, error: c.kind === 'card' ? 'Check that both photos show the front of the right product, then tick the box.' : 'Check that the photo shows the front of the right product, then tick the box.' });
        buf = photos.toArticleJpeg(decodeSafe(buf)); mime = 'image/jpeg';
        change = (cur, key, old) => {
          const cfm = fmOf(cur.md), cslug = cfm.slug;
          if (cslug !== slug) throw studio.safeError('The slug changed while the photo was being placed. Try again.');
          const slot = c.sid ? ((cur.photoPlan && cur.photoPlan.slots) || []).find(s => s.sid === c.sid) : null;
          const name = slot ? slot.name : photos.nameWord(c.name || c.kind);
          const reuse = slot && slot.path && cur.images[slot.path];
          const sitePath = reuse ? slot.path : nextPath(cur, n => `assets/guides/${slug}-${name}-${n}.jpg`);
          if (reuse) old.push(cur.images[sitePath].key);
          const line = `![${photos.cleanAlt(b.alt || (slot && slot.alt) || c.alt)}](${sitePath})`;
          const where = Number.isInteger(b.line) ? { line: b.line } : slot && slot.after ? { after: slot.after } : {};
          let md = photos.replaceImageLine(cur.md, sitePath, line);
          if (md == null) { try { md = photos.placeImageLine(cur.md, line, where); } catch (e) { throw studio.safeError(e.message); } }
          if (packshotKind && !/packaging/i.test(String(cfm.disclosure || ''))) {
            md = setFrontmatterField(md, 'disclosure', `${String(cfm.disclosure || build.DEFAULT_DISCLOSURE).trim()} ${PACK_NOTE}`);
          }
          cur.md = md;
          if (slot) slot.path = sitePath;
          cur.images[sitePath] = { key, mime, kind: c.kind, reviewed: !packshotKind || b.reviewed === true };
          for (const x of cur.candidates) if (x.chosenAs === sitePath) delete x.chosenAs;
          const me = candOf(cur); if (me) me.chosenAs = sitePath;
        };
      } else if (c.kind === 'cover') {
        // Covers are 1200×1600 PNGs; the build derives the JPEGs.
        if (!isPng(buf)) return studio.json(400, { ok: false, error: 'Covers must be PNG (generate one, or upload a PNG)' });
        // Always decode and re-encode: only pixels reach the site, never extra chunks from the source file.
        { let img = png.decode(buf); if (img.width !== cover.TARGET.width || img.height !== cover.TARGET.height) img = png.resize(img, cover.TARGET.width, cover.TARGET.height); buf = png.encode(img); } mime = 'image/png';
        change = (cur, key, old) => {
          for (const p of Object.keys(cur.images)) if (cur.images[p].kind === 'cover') { old.push(cur.images[p].key); delete cur.images[p]; }
          const sitePath = nextPath(cur, n => `assets/covers/${slug}-${n}.png`);
          cur.md = setFrontmatterField(cur.md, 'cover', sitePath);
          cur.images[sitePath] = { key, mime, kind: c.kind };
          for (const x of cur.candidates) if (x.kind === c.kind) delete x.chosenAs;
          const me = candOf(cur); if (me) me.chosenAs = sitePath;
        };
      } else {
        // Ads are square 1200×1200 JPEGs, always re-encoded from the PNG candidate.
        if (!isPng(buf)) return studio.json(400, { ok: false, error: 'Ads must be PNG. Upload the image again.' });
        buf = banner.toJpeg(buf, banner.FORMATS[c.kind]).jpg;
        mime = 'image/jpeg';
        change = (cur, key, old) => {
          for (const p of Object.keys(cur.images)) if (cur.images[p].kind === c.kind) { old.push(cur.images[p].key); delete cur.images[p]; }
          const sitePath = nextPath(cur, n => `assets/banners/${slug}-${c.kind}-${n}.jpg`);
          const cfm = fmOf(cur.md);
          const alt = String(b.alt || (cfm.sponsor ? `${cfm.sponsor} offer for Lifeuntox readers` : 'Offer for Lifeuntox readers')).replace(/[\[\]()]/g, '').slice(0, 140);
          cur.md = insertAd(cur.md, c.kind, sitePath, alt);
          cur.images[sitePath] = { key, mime, kind: c.kind };
          for (const x of cur.candidates) if (x.kind === c.kind) delete x.chosenAs;
          const me = candOf(cur); if (me) me.chosenAs = sitePath;
        };
      }
      const key = `img/${d.id}/pick-${studio.newId()}`;
      await studio.store.setBin(key, buf);
      let old = [], res;
      try { res = await commit(cur => { old = []; change(cur, key, old); }); }
      catch (e) { await studio.store.del(key); throw e; }
      for (const k of old) if (k && k !== key) await studio.store.del(k);
      return res;
    }
    return studio.json(400, { ok: false, error: 'action' });
  } catch (e) {
    return studio.failResponse(e, 'The image service');
  }
};
