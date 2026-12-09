#!/usr/bin/env node
'use strict';
// Scaffolds a guide in the canonical section order and registers it in guides.json.
//
//   npm run new-guide -- "The Tap Water Filter Guide" --code WATER --cat Water
//   options: --sub "…" --slug tap-water-filter-guide --badge "Top 5 filters" --desc "…"
//            --keywords "filter, fluoride, pfas" --tags "hormones, sleep, pregnancy" --color "#2f6f9e" --subject "a clear glass of water"
//
// If guides.json already lists the slug (a placeholder card), its fields are
// reused and nothing is duplicated. Refuses to overwrite an existing content file.
const fs = require('fs');
const path = require('path');
const { CONTENT_DIR } = require('./lib/config');
const guidesDb = require('./lib/guides');
const { categories, catProblem, knownCat, cleanCat, slugify, frontmatter, body } = require('./lib/scaffold');

function args() {
  const a = process.argv.slice(2); const o = {};
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (k.startsWith('--')) { o[k.slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
    else if (!o.title) o.title = k;
  }
  return o;
}

function today() { return new Date().toISOString().slice(0, 10); }

function main() {
  const o = args();
  if (!o.title || !o.code || !o.cat) {
    console.error('usage: npm run new-guide -- "Title" --code WORD --cat Topic [--sub "…"] [--slug x] [--badge "…"] [--desc "…"] [--keywords "a, b"] [--tags "sleep, hormones"] [--color "#hex"] [--subject "…"]');
    process.exit(1);
  }
  const known = categories(guidesDb.load()).map(c => c.name);
  const bad = catProblem(o.cat);
  if (bad) { console.error(`--cat ${bad}. Existing categories: ${known.join(' | ')}`); process.exit(1); }
  const cat = knownCat(o.cat, known) || cleanCat(o.cat);
  if (!knownCat(cat, known)) console.warn(`note: "${cat}" is a new category; it becomes a new topic button on the guides page.`);
  const slug = slugify(o.slug || o.title);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) { console.error(`bad slug "${slug}"`); process.exit(1); }
  const file = path.join(CONTENT_DIR, `${slug}.md`);
  if (fs.existsSync(file)) { console.error(`content/${slug}.md already exists. Edit it, or pass --slug for a different one.`); process.exit(1); }

  const guides = guidesDb.load();
  const code = String(o.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const clash = guides.find(g => g.code === code && g.slug !== slug);
  if (clash) console.warn(`warning: code ${code} is already used by "${clash.title}" (${clash.slug}). Comment-word search will match both.`);

  let g = guides.find(x => x.slug === slug);
  const existed = !!g;
  if (!g) { g = { slug, reads: 0, added: today(), cover: '' }; guides.push(g); }
  g.code = code;
  g.title = o.title;
  g.cat = cat;
  if (o.sub || !g.sub) g.sub = o.sub || 'One line on what the reader gets';
  if (o.badge !== undefined) g.badge = o.badge === true ? '' : o.badge; else if (g.badge == null) g.badge = '';
  if (o.desc || !g.desc) g.desc = o.desc || 'One-paragraph excerpt for the card, 25 to 40 words, that names the problem and the fix.';
  if (o.keywords) g.keywords = String(o.keywords).split(',').map(s => s.trim()).filter(Boolean);
  if (!g.keywords || !g.keywords.length) g.keywords = [slug.split('-')[0]];
  if (o.tags) g.tags = String(o.tags).split(',').map(s => s.trim()).filter(Boolean);
  if (!g.tags) g.tags = [];
  if (o.color) g.color = o.color; else if (!g.color) g.color = '#1a4a1a';
  if (!g.added) g.added = today();
  if (g.reads == null) g.reads = 0;
  g.cover = g.cover || '';
  const subject = o.subject || `one clean photographic subject for ${g.title.toLowerCase()}`;

  fs.mkdirSync(CONTENT_DIR, { recursive: true });
  fs.writeFileSync(file, frontmatter(g, subject) + body(g));
  guidesDb.save(guides);

  console.log(`content/${slug}.md`);
  console.log(existed ? `(reused the existing guides.json entry for ${slug}; ${g.reads} reads kept)` : `(added ${slug} to guides.json)`);
  console.log(`\nNext: write the guide, then\n  npm run check -- ${slug}\n  npm run cover -- ${slug}\n  npm run build`);
}

main();
