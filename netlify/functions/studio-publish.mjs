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
const { renderDraft, guidesDb } = require('./lib/studio-render.js');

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
      const img = d.images[p];
      if (!img) return studio.json(404, { ok: false, error: 'no such image' });
      const buf = await studio.store.getBin(img.key);
      if (!buf) return studio.json(404, { ok: false, error: 'image gone' });
      d.publish = d.publish || { blobs: {} };
      if (studio.hasGitHub()) {
        const blob = await studio.gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }) });
        d.publish.blobs[p] = blob.sha;
      } else {
        fs.mkdirSync(path.dirname(path.join(studio.ROOT, 'site', p)), { recursive: true });
        fs.writeFileSync(path.join(studio.ROOT, 'site', p), buf);
        d.publish.blobs[p] = 'local';
      }
      await studio.saveDraft(d);
      return studio.json(200, { ok: true, sha: d.publish.blobs[p] });
    }

    const r = await renderDraft(d, { forPreview: false });
    if (r.fails) return studio.json(422, { ok: false, error: `${r.fails} check${r.fails === 1 ? '' : 's'} failed. Fix every FAIL line first.`, checks: r.checks });
    const slug = r.slug, fm = r.fm;

    if (b.action === 'prepare') {
      d.publish = { blobs: {}, started: new Date().toISOString() };
      await studio.saveDraft(d);
      return studio.json(200, { ok: true, slug, links: linksOf(d.md, fm), images: Object.keys(d.images), github: studio.hasGitHub(), branch: studio.BRANCH() });
    }

    if (b.action === 'commit') {
      if (b.linksChecked !== true) return studio.json(400, { ok: false, error: 'check the links first' });
      const blobs = (d.publish && d.publish.blobs) || {};
      const missing = Object.keys(d.images).filter(p => !blobs[p]);
      if (missing.length) return studio.json(409, { ok: false, error: `images not uploaded yet: ${missing.join(', ')}` });

      const guidesText = await studio.repoText('guides.json');
      if (guidesText == null) throw new Error('guides.json not found in the repo');
      const lib = await studio.getLibrary();
      const libOld = await studio.repoText('affiliates.json');
      const files = [
        { path: `content/${slug}.md`, text: d.md.replace(/\r\n/g, '\n') },
        { path: 'guides.json', text: upsertGuide(guidesText, slug, fm) }
      ];
      if (libraryText(lib) !== libOld) files.push({ path: 'affiliates.json', text: libraryText(lib) });
      const verb = d.source === 'live' ? 'Update' : 'Publish';
      const message = `${verb} ${fm.title} (${fm.code}) from the Guide Studio`;

      let sha;
      if (studio.hasGitHub()) {
        sha = await commitToGitHub([...files, ...Object.keys(d.images).map(p => ({ path: `site/${p}`, sha: blobs[p] }))], message);
      } else {
        for (const f of files) fs.writeFileSync(path.join(studio.ROOT, f.path), f.text);
        sha = 'local';
      }
      d.published = { at: new Date().toISOString(), commit: sha, slug };
      d.source = 'live';
      d.publish = null;
      await studio.saveDraft(d);
      return studio.json(200, { ok: true, commit: sha, url: `/guide-${slug}`, branch: studio.BRANCH(), github: studio.hasGitHub() });
    }
    return studio.json(400, { ok: false, error: 'action' });
  } catch (e) {
    console.error('studio-publish', b.action, e);
    return studio.json(502, { ok: false, error: e.message });
  }
};
