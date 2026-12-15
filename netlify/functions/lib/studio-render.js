'use strict';
// Renders and checks a studio draft with the build's own code (scripts/build.js, scripts/lib/check.js),
// so the preview and the checks are exactly what `npm run build` and `npm run check` produce.
//
// A draft: { id, md, images: { '<site path>': { key, mime } }, ... }. `images` are files picked in the
// studio but not yet published: they live in the studio store and the preview shows them through
// /.netlify/functions/studio-image.
const fs = require('fs');
const path = require('path');
const studio = require('./studio.js');
const { ROOT, ON_LAMBDA } = studio;

const req = rel => require(path.join(ROOT, rel));
const { parseFrontmatter } = req('scripts/lib/frontmatter.js');
const { checkSource } = req('scripts/lib/check.js');
const affiliates = req('scripts/lib/affiliates.js');
const images = req('scripts/lib/images.js');
const guidesDb = req('scripts/lib/guides.js');
const { siteUrl, loadEnv } = req('scripts/lib/config.js');
if (ON_LAMBDA) images.setReadOnly(true);   // functions run on a read-only disk
const build = req('scripts/build.js');

const SYNC_FIELDS = ['code', 'title', 'sub', 'cat', 'added', 'badge', 'color', 'cover', 'keywords', 'tags', 'desc'];
let cache = null;
function chrome() {
  if (!cache) {
    loadEnv();
    cache = {
      tpl: fs.readFileSync(path.join(ROOT, 'templates', 'guide.html'), 'utf8'),
      chrome: build.loadChrome(siteUrl()),
      url: siteUrl()
    };
  }
  return cache;
}

function contentSlugs() {
  const dir = path.join(ROOT, 'content');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, '')) : [];
}

// Loads the library into the renderer, so links added in the studio render as affiliate links at once.
async function useLibrary() { affiliates.setLibrary(await studio.getLibrary()); }

const pendingImages = draft => new Set(Object.keys((draft && draft.images) || {}));
const fileExists = draft => { const p = pendingImages(draft); return rel => p.has(String(rel).replace(/^\/+/, '')) || studio.siteFileExists(rel); };

// → { html, slug, fm, words, readMin, checks, fails, warns }
async function renderDraft(draft, { forPreview = true } = {}) {
  await useLibrary();
  const md = String(draft.md || '');
  let fm, body;
  try { ({ data: fm, body } = parseFrontmatter(md)); } catch (e) { fm = null; }
  const checks = [];
  let html = '', words = 0, readMin = 0;
  const slug = fm && fm.slug ? String(fm.slug) : '';
  if (fm && slug) {
    try {
      const c = chrome();
      const guides = guidesDb.load();
      // as the build does: the frontmatter wins for the editorial fields of a guide already listed
      const listed = guides.find(g => g.slug === slug);
      if (listed) for (const k of SYNC_FIELDS) if (k in fm) listed[k] = fm[k];
      const pages = new Set([...contentSlugs(), slug]);
      const doc = { slug, fm: { ...fm, slug }, body };
      const r = build.renderGuidePage(doc, guides, pages, c.tpl, c.url, c.chrome);
      html = r.html; words = r.words; readMin = r.readMin;
    } catch (e) { checks.push({ level: 'FAIL', m: `render: ${e.message}` }); }
  } else checks.push({ level: 'FAIL', m: 'frontmatter: "slug" is missing' });

  for (const c of await checkSource(md, { slug, net: false, builtHtml: html || null, fileExists: fileExists(draft) })) {
    if (c.m === '--no-net: links and HTML validation not checked') continue;   // the studio checks links at publish
    checks.push(c);
  }
  if (html && forPreview) html = previewHtml(html, draft);
  return {
    html, slug, fm, words, readMin, checks,
    fails: checks.filter(c => c.level === 'FAIL').length,
    warns: checks.filter(c => c.level === 'WARN').length
  };
}

// The built page, adjusted to show inside the studio's sandboxed iframe: relative asset paths
// resolve against the site root, pending images come from the studio store, the gate is open.
function previewHtml(html, draft) {
  for (const p of pendingImages(draft)) {
    // v = the stored copy's key: it changes every time the image at this path is replaced, so a swapped ad never shows the old file
    const v = String(((draft.images || {})[p] || {}).key || '').split('/').pop();
    const url = `/.netlify/functions/studio-image?id=${encodeURIComponent(draft.id)}&path=${encodeURIComponent(p)}${v ? `&v=${encodeURIComponent(v)}` : ''}`;
    html = html.split(`"${p}"`).join(`"${url}"`).split(`"${p} `).join(`"${url} `);
  }
  return html
    .replace(/<head>/, '<head>\n<base href="/" target="_blank">')
    .replace(/<body(?: class="unlocked")?>/, '<body class="unlocked">')
    .replace('<div class="content" id="content" aria-hidden="true">', '<div class="content" id="content">');
}

module.exports = { renderDraft, useLibrary, fileExists, contentSlugs, parseFrontmatter, checkSource, affiliates, guidesDb, build, req };
