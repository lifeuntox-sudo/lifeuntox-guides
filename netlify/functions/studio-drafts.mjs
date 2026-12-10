// Guide Studio drafts. Nothing here touches the repo: drafts live in the studio store until Publish.
//   GET                → { drafts: [summary], live: [{ slug, title, code, cat }], categories: [{ name, count }], tags: [string] }
//   GET ?id=           → { draft }
//   POST { action: 'new', title, code, sub?, advertiser } → { draft }   (from the scaffold; cat and tags left empty for the AI)
//   POST { action: 'open-live', slug }    → { draft }   (a published guide, read from GitHub or the working copy)
//   POST { action: 'save', id, md, products?, brief?, force? } → { draft }   (409 shrink_refused if md is under half a stored draft over 2,000 characters, unless force: true)
//   POST { action: 'advertiser', id, advertiser } → { draft }   (rewrites the placement fields in the frontmatter)
//   POST { action: 'delete', id }        → { ok }
//
// advertiser: { type: 'none' | 'untox' | 'sponsor' | 'notoxchef', sponsor?, palette?, url1?, url2?, note? }.
// The studio never defaults to NOTOXCHEF (CLAUDE.md standing rule): 'none' is the default.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const studio = require('./lib/studio.js');
const { req: repoRequire, contentSlugs, guidesDb, parseFrontmatter } = require('./lib/studio-render.js');
const scaffold = repoRequire('scripts/lib/scaffold.js');
const { setFrontmatterField } = repoRequire('scripts/lib/frontmatter.js');

export const config = { path: '/.netlify/functions/studio-drafts' };

const PLACEMENT_KEYS = ['placements', 'sponsor', 'sponsor_palette', 'sponsor_note'];
const PALETTES = ['evergreen', 'crimson', 'frost', 'ice'];

function removeField(src, key) {
  const m = src.match(/^(﻿?---\r?\n)([\s\S]*?)(\r?\n---[ \t]*\r?\n?)([\s\S]*)$/);
  if (!m) return src;
  const lines = m[2].split(/\r?\n/).filter(l => !new RegExp('^' + key + ':').test(l));
  return m[1] + lines.join('\n') + m[3] + m[4];
}

function applyAdvertiser(md, a = {}) {
  for (const k of PLACEMENT_KEYS) md = removeField(md, k);
  const type = ['none', 'untox', 'sponsor', 'notoxchef'].includes(a.type) ? a.type : 'none';
  if (type === 'none') md = setFrontmatterField(md, 'placements', 'none');
  if (type === 'untox') md = setFrontmatterField(md, 'placements', 'untox');
  if (type === 'sponsor') {
    if (a.sponsor) md = setFrontmatterField(md, 'sponsor', String(a.sponsor).slice(0, 80));
    if (PALETTES.includes(a.palette)) md = setFrontmatterField(md, 'sponsor_palette', a.palette);
    if (a.note) md = setFrontmatterField(md, 'sponsor_note', String(a.note).slice(0, 120));
  }
  for (const [k, v] of [['partner_product_1', a.url1], ['partner_product_2', a.url2]]) {
    if (v && /^https:\/\/[^\s"'<>]+$/.test(v)) md = setFrontmatterField(md, k, v);
  }
  return md;
}

const summary = d => {
  let fm = {};
  try { fm = parseFrontmatter(d.md || '').data; } catch (e) { /* unparsable draft */ }
  return { id: d.id, slug: fm.slug || '', title: fm.title || '(untitled)', code: fm.code || '', cat: fm.cat || '', source: d.source, updated: d.updated, published: d.published || null };
};

async function listDrafts() {
  const keys = await studio.store.list('drafts/');
  const out = [];
  for (const k of keys) { const d = await studio.store.getJSON(k); if (d) out.push(summary(d)); }
  return out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

function liveGuides() {
  const pages = new Set(contentSlugs());
  return guidesDb.load().filter(g => pages.has(g.slug)).map(g => ({ slug: g.slug, title: g.title, code: g.code, cat: g.cat }));
}

const today = () => new Date().toISOString().slice(0, 10);

// Any failure comes back as readable JSON, never a bare 502. A Blobs (storage) error is a 503 the editor
// can retry; the draft itself is untouched.
export default async (req) => {
  try { return await handle(req); }
  catch (e) {
    if (e && e.name === 'BlobsInternalError') {
      console.error('drafts storage failed', e.status ? `status ${e.status}` : 'error');
      return studio.json(503, { ok: false, error: 'Draft storage is not answering. Nothing was lost. Try again in a minute.', retry: true }, { 'retry-after': '5' });
    }
    return studio.failResponse(e, 'Drafts');
  }
};

async function handle(req) {
  const denied = studio.guard(req);
  if (denied) return denied;
  const url = new URL(req.url);

  if (req.method === 'GET') {
    const id = url.searchParams.get('id');
    if (id) {
      const d = await studio.getDraft(id);
      return d ? studio.json(200, { ok: true, draft: d }) : studio.json(404, { ok: false, error: 'not_found' });
    }
    const all = guidesDb.load();
    // categories and tags in use: the AI picks the new guide's category and tags from these (or adds a new one)
    return studio.json(200, { ok: true, drafts: await listDrafts(), live: liveGuides(), github: studio.hasGitHub(),
      categories: scaffold.categories(all), tags: scaffold.commonTags(all) });
  }
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  const b = await studio.readBody(req);
  if (!b) return studio.json(400, { ok: false, error: 'json' });

  if (b.action === 'new') {
    const title = String(b.title || '').trim().slice(0, 140);
    const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
    if (!title || !code) return studio.json(400, { ok: false, error: 'Title and comment word are required' });
    // The AI picks the category and tags when it writes the draft; the scaffold leaves them empty.
    const cat = '';
    const slug = scaffold.slugify(b.slug || title);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return studio.json(400, { ok: false, error: `bad slug "${slug}"` });
    if (contentSlugs().includes(slug)) return studio.json(409, { ok: false, error: `A live guide already uses the slug "${slug}". Open it with "Edit a live guide", or change the title.` });
    const tags = [];
    const g = { slug, code, title, cat, sub: String(b.sub || 'One line on what the reader gets').slice(0, 160), added: today(), reads: 0, badge: '', color: '#1a4a1a',
      desc: 'One-paragraph excerpt for the card, 25 to 40 words, that names the problem and the fix.', keywords: [slug.split('-')[0]], tags };
    let md = scaffold.frontmatter(g, `one clean photographic subject for ${title.toLowerCase()}`) + scaffold.body(g);
    md = applyAdvertiser(md, b.advertiser);
    const d = await studio.saveDraft({ id: studio.newId(), source: 'new', md, images: {}, products: [], brief: b.brief || null, created: new Date().toISOString() });
    return studio.json(200, { ok: true, draft: d });
  }

  if (b.action === 'open-live') {
    const slug = String(b.slug || '');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return studio.json(400, { ok: false, error: 'slug' });
    const md = await studio.repoText(`content/${slug}.md`);
    if (md == null) return studio.json(404, { ok: false, error: 'not_found' });
    const d = await studio.saveDraft({ id: studio.newId(), source: 'live', md, images: {}, products: [], created: new Date().toISOString() });
    return studio.json(200, { ok: true, draft: d });
  }

  const d = await studio.getDraft(b.id);
  if (!d) return studio.json(404, { ok: false, error: 'not_found' });

  // Atomic changes (studio.updateDraft): an autosave never overwrites an image picked at the same moment.
  const done = draft => (draft ? studio.json(200, { ok: true, draft }) : studio.json(404, { ok: false, error: 'not_found' }));
  if (b.action === 'save') {
    // Shrink guard: a save that would cut a long draft to under half its stored size is refused, so a wrong or
    // empty text (a failed load, a stale tab) cannot wipe a draft. Only an explicit force: true goes through;
    // the editor sends it only after the user confirms.
    if (typeof b.md === 'string' && b.force !== true && typeof d.md === 'string' && d.md.length > 2000 && b.md.length < d.md.length * 0.5) {
      return studio.json(409, { ok: false, code: 'shrink_refused', stored: d.md.length, sent: b.md.length,
        error: `Not saved: the new text (${b.md.length} characters) is less than half the stored draft (${d.md.length}). The stored draft was left as it is. If you really mean to cut it this much, use "Save anyway".` });
    }
    return done(await studio.updateDraft(d.id, cur => {
      if (typeof b.md === 'string') cur.md = b.md.slice(0, 400000);
      if (Array.isArray(b.products)) cur.products = b.products.slice(0, 60);
      if (b.brief && typeof b.brief === 'object') cur.brief = b.brief;
    }));
  }
  if (b.action === 'advertiser') {
    return done(await studio.updateDraft(d.id, cur => { cur.md = applyAdvertiser(cur.md, b.advertiser); }));
  }
  if (b.action === 'delete') {
    for (const k of await studio.store.list(`img/${d.id}/`)) await studio.store.del(k);
    await studio.store.del(`drafts/${d.id}.json`);
    return studio.json(200, { ok: true });
  }
  return studio.json(400, { ok: false, error: 'action' });
}
