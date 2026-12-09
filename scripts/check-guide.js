#!/usr/bin/env node
'use strict';
// Lints a guide against the Lifeuntox design system (CLAUDE.md §8).
//
//   npm run check -- <slug>          one guide
//   npm run check -- --all           every guide in content/
//   add --no-net to skip link checks and HTML validation (offline)
//
// FAIL = must fix before publishing (exit code 1). WARN = look at it.
// The checks themselves live in lib/check.js (shared with the studio).
const fs = require('fs');
const path = require('path');
const { CONTENT_DIR, SITE_DIR } = require('./lib/config');
const { checkSource } = require('./lib/check');

async function checkGuide(slug, net) {
  const file = path.join(CONTENT_DIR, `${slug}.md`);
  if (!fs.existsSync(file)) return [{ level: 'FAIL', m: `content/${slug}.md not found` }];
  const built = path.join(SITE_DIR, `guide-${slug}.html`);
  const builtHtml = fs.existsSync(built) ? fs.readFileSync(built, 'utf8') : null;
  return checkSource(fs.readFileSync(file, 'utf8'), { slug, net, builtHtml });
}

async function main() {
  const a = process.argv.slice(2);
  const net = !a.includes('--no-net');
  const all = a.includes('--all');
  const slugs = all ? fs.readdirSync(CONTENT_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, '')) : a.filter(x => !x.startsWith('--'));
  if (!slugs.length) { console.error('usage: npm run check -- <slug> | --all   [--no-net]'); process.exit(1); }
  let fails = 0;
  for (const slug of slugs) {
    const res = await checkGuide(slug, net);
    const f = res.filter(r => r.level === 'FAIL').length, w = res.filter(r => r.level === 'WARN').length;
    fails += f;
    console.log(`\n${slug}: ${f ? f + ' FAIL' : 'no fails'}, ${w} warn`);
    for (const r of res) console.log(`  ${r.level === 'ok' ? ' ok ' : r.level}  ${r.m}${r.l ? `  (line ${r.l})` : ''}`);
  }
  process.exit(fails ? 1 : 0);
}

main().catch(e => { console.error('check failed:', e); process.exit(1); });
