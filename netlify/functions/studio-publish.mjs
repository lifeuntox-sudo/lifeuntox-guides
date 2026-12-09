// Guide Studio publish: one commit to the site's repo (GitHub API), then Netlify builds and the
// guide goes live. The checks run again here; a draft with any FAIL line is refused.
//
// Split into short calls the browser drives, so no call runs long:
//   POST { action: 'prepare', id } → { slug, links: [url], images: [path] }  (or 422 with the FAIL lines)
//        The browser then checks the links in fives (studio-links 'check'); a dead link stops publish.
//   POST { action: 'blob', id, path } → { sha }   one picked image per call (GitHub blob)
//   POST { action: 'commit', id, linksChecked: true } → { commit, url }
//        content/<slug>.md, the guides.json entry, affiliates.json (when the library changed) and the
//        images, in one commit on STUDIO_BRANCH (default main). Retries once if the branch moved.
//
// Without GITHUB_TOKEN (local `npm run dev`) the same files are written to the working copy instead.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fs = require('fs');
const path = require('path');
const studio = require('./lib/studio.js');
const { renderDraft, guidesDb, parseFrontmatter, contentSlugs } = require('./lib/studio-render.js');

export const config = { path: '/.netlify/functions/studio-publish' };

const SYNC_FIELDS = ['code', 'title', 'sub', 'cat', 'added', 'badge', 'color', 'cover', 'keywords', 'tags', 'desc'];

function linksOf(md, fm) {
  const urls = new Set();
  for (const m of md.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) urls.add(m[1]);
  for (const k of ['partner_product_1', 'partner_product_2']) if (/^https?:\/\//.test(fm[k] || '')) urls.add(fm[k]);
  return [...urls];
}

function upsertGuide(guidesText, slug, fm) {
  const guides = JSON.parse(guidesText);
  let g = guides.find(x => x.slug === slug);
  if (!g) { g = { slug, reads: 0 }; guides.push(g); }
  for (const k of SYNC_FIELDS) if (k in fm) g[k] = fm[k];
  if (g.reads == null) g.reads = 0;
  return guidesDb.stringify(guides) + '\n';
}

// Publishing may write only these repo paths. Anything else (a crafted draft, a path with ../) is refused.
// In-article photos and cards: assets/guides/<slug>-<name>-<n>.jpg, for the draft's own slug only (a slug
// and a name are both hyphenated words, so the slug is matched as a prefix, never parsed out of the path).
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const IMAGE_PATH = /^assets\/(covers\/([a-z0-9]+(?:-[a-z0-9]+)*)-\d{1,3}\.png|banners\/([a-z0-9]+(?:-[a-z0-9]+)*)-(?:promo|cta)-\d{1,3}\.jpg)$/;
const GUIDE_IMAGE_REST = /^[a-z0-9]+(?:-[a-z0-9]+)*-\d{1,3}\.jpg$/;
// others: every other guide's slug. A path that also starts with a longer slug's prefix belongs to that
// guide (draft "tea" must not write assets/guides/tea-tree-oil-hero-1.jpg), so it is refused.
function allowedImage(p, slug, others = []) {
  p = String(p);
  if (!SLUG.test(String(slug || ''))) return false;
  const pre = `assets/guides/${slug}-`;
  if (p.startsWith(pre)) {
    return p.length <= 160 && GUIDE_IMAGE_REST.test(p.slice(pre.length)) &&
      !others.some(o => o !== slug && o.startsWith(`${slug}-`) && p.startsWith(`assets/guides/${o}-`));
  }
  const m = IMAGE_PATH.exec(p);
  return !!m && (m[2] || m[3]) === slug;
}
function allowedRepoPath(p, slug, others = []) {
  return p === `content/${slug}.md` || p === 'guides.json' || p === 'affiliates.json' ||
    (p.startsWith('site/') && allowedImage(p.slice(5), slug, others));
}
const otherSlugs = () => [...new Set([...guidesDb.load().map(g => g.slug), ...contentSlugs()])];

const libraryText = lib => JSON.stringify(lib, null, 2) + '\n';

async function commitToGitHub(files, message) {
  const branch = studio.BRANCH();
  for (let attempt = 0; attempt < 2; attempt++) {
    const ref = await studio.gh(`/git/ref/heads/${encodeURIComponent(branch)}`);
    const head = await studio.gh(`/git/commits/${ref.object.sha}`);
    const tree = await studio.gh('/git/trees', { method: 'POST', body: JSON.stringify({
      base_tree: head.tree.sha,
      tree: files.map(f => f.sha ? { path: f.path, mode: '100644', type: 'blob', sha: f.sha } : { path: f.path, mode: '100644', type: 'blob', content: f.text })
    }) });
    const commit = await studio.gh('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }) });
    try {
      await studio.gh(`/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) });
      return commit.sha;
    } catch (e) {
      if (e.status !== 422 || attempt) throw e;   // the branch moved under us: rebuild on the new head once
    }
  }
}

export default async (req) => {
  const denied = studio.guard(req);
  if (denied) return denied;
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  const b = await studio.readBody(req);
  if (!b) return studio.json(400, { ok: false, error: 'json' });
  const d = await studio.getDraft(b.id);
  if (!d) return studio.json(404, { ok: false, error: 'not_found' });
  d.images = d.images || {};

  try {
    if (b.action === 'blob') {
      const p = String(b.path || '');
      const img = Object.prototype.hasOwnProperty.call(d.images, p) ? d.images[p] : null;
      if (!img) return studio.json(404, { ok: false, error: 'no such image' });
      let slug = null;
      try { slug = parseFrontmatter(d.md).data.slug; } catch (e) { /* refused below */ }
      if (!allowedImage(p, slug, otherSlugs())) return studio.json(400, { ok: false, error: 'image path not allowed' });
      const buf = await studio.store.getBin(img.key);
      if (!buf) return studio.json(404, { ok: false, error: 'image gone' });
      let sha;
      if (studio.hasGitHub()) {
        sha = (await studio.gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }) })).sha;
      } else {
        fs.mkdirSync(path.dirname(path.join(studio.ROOT, 'site', p)), { recursive: true });
        fs.writeFileSync(path.join(studio.ROOT, 'site', p), buf);
        sha = 'local';
      }
      await studio.updateDraft(d.id, cur => { cur.publish = cur.publish || {}; cur.publish.blobs = cur.publish.blobs || {}; cur.publish.blobs[p] = sha; });
      return studio.json(200, { ok: true, sha });
    }

    const r = await renderDraft(d, { forPreview: false });
    if (r.fails) return studio.json(422, { ok: false, error: `${r.fails} check${r.fails === 1 ? '' : 's'} failed. Fix every FAIL line first.`, checks: r.checks });
    const slug = r.slug, fm = r.fm;
    if (!SLUG.test(String(slug || ''))) return studio.json(400, { ok: false, error: 'The slug must be lowercase words joined by hyphens.' });
    const others = otherSlugs();
    const badImage = Object.keys(d.images).find(p => !allowedImage(p, slug, others));
    if (badImage) return studio.json(400, { ok: false, error: `This image path is not allowed for /guide-${slug}: ${badImage.slice(0, 80)}. Choose the image again.` });

    if (b.action === 'prepare') {
      // In-article photos and cards whose line was deleted from the guide are not published.
      const dropped = [];
      for (const p of Object.keys(d.images)) if (['photo', 'card', 'product'].includes(d.images[p].kind) && !d.md.includes(`](${p})`)) { dropped.push(d.images[p].key); delete d.images[p]; }
      await studio.updateDraft(d.id, cur => {
        cur.images = cur.images || {};
        for (const p of Object.keys(cur.images)) if (!(p in d.images) && dropped.includes(cur.images[p].key)) delete cur.images[p];
        cur.publish = { blobs: {}, started: new Date().toISOString() };
      });
      for (const k of dropped) await studio.store.del(k);
      return studio.json(200, { ok: true, slug, links: linksOf(d.md, fm), images: Object.keys(d.images), github: studio.hasGitHub(), branch: studio.BRANCH() });
    }

    if (b.action === 'commit') {
      // The link results the server itself recorded (studio-links check with this draft's id), never the client's word.
      const checked = (d.publish && d.publish.links) || {};
      const unchecked = linksOf(d.md, fm).filter(u => checked[u] !== true);
      if (unchecked.length) return studio.json(400, { ok: false, error: `Check the links first (${unchecked.length} not checked or not resolving).` });
      const blobs = (d.publish && d.publish.blobs) || {};
      const missing = Object.keys(d.images).filter(p => !blobs[p]);
      if (missing.length) return studio.json(409, { ok: false, error: `images not uploaded yet: ${missing.join(', ')}` });

      const guidesText = await studio.repoText('guides.json');
      if (guidesText == null) throw studio.safeError('guides.json was not found in the repo', 500);
      const lib = await studio.getLibrary();
      const libOld = await studio.repoText('affiliates.json');
      const files = [
        { path: `content/${slug}.md`, text: d.md.replace(/\r\n/g, '\n') },
        { path: 'guides.json', text: upsertGuide(guidesText, slug, fm) }
      ];
      if (libraryText(lib) !== libOld) files.push({ path: 'affiliates.json', text: libraryText(lib) });
      const verb = d.source === 'live' ? 'Update' : 'Publish';
      const message = `${verb} ${fm.title} (${fm.code}) from the Guide Studio`;

      const all = [...files, ...Object.keys(d.images).map(p => ({ path: `site/${p}`, sha: blobs[p] }))];
      if (!all.every(f => allowedRepoPath(f.path, slug, others))) return studio.json(400, { ok: false, error: 'publish refused: a file path is outside the allowlist' });
      let sha;
      if (studio.hasGitHub()) {
        sha = await commitToGitHub(all, message);
      } else {
        for (const f of files) fs.writeFileSync(path.join(studio.ROOT, f.path), f.text);
        sha = 'local';
      }
      await studio.updateDraft(d.id, cur => { cur.published = { at: new Date().toISOString(), commit: sha, slug }; cur.source = 'live'; cur.publish = null; });
      return studio.json(200, { ok: true, commit: sha, url: `/guide-${slug}`, branch: studio.BRANCH(), github: studio.hasGitHub() });
    }
    return studio.json(400, { ok: false, error: 'action' });
  } catch (e) {
    return studio.failResponse(e, 'Publishing (GitHub)');
  }
};
