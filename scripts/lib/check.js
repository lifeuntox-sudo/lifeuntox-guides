'use strict';
// The design-system lint (CLAUDE.md §8), usable on a Markdown string.
// Used by scripts/check-guide.js (CLI) and the studio functions (netlify/functions/studio-*).
//
//   checkSource(src, { slug, net, builtHtml, fileExists }) → [{ level: 'FAIL'|'WARN'|'ok', m, l }]
//     src        the whole guide file (frontmatter + body)
//     net        true = HEAD-request every link and validate builtHtml with the W3C validator
//     builtHtml  the rendered page, for the built-page checks (skipped when absent)
//     fileExists (relPath) → boolean, for covers and images under site/ (default: the local site/ folder)
const fs = require('fs');
const path = require('path');
const { SITE_DIR, PARTNER_PLACEMENTS } = require('./config');
const { parseFrontmatter } = require('./frontmatter');
const { renderArticle, textOf } = require('./markdown');
const affiliates = require('./affiliates');

const { categories, catProblem, knownCat } = require('./scaffold');
// The categories in use (the base six plus guides.json). opts.categories overrides it in tests.
function knownCategories() {
  try { return categories(require('./guides').load()).map(c => c.name); } catch (e) { return categories([]).map(c => c.name); }
}
const COLOURED = new Set(['inside', 'insight', 'warn', 'promo', 'buy', 'cta']);
const HEDGES = /\b(might|perhaps|maybe|could be|may be|possibly|arguably|somewhat|seems? to|it is thought)\b/gi;
const JARGON = /\b(leverage|leveraging|optimi[sz]e|optimi[sz]ing|synergy|synerg(ies|istic)|utili[sz]e|holistic|paradigm|ecosystem|game.?changer|unlock(?:ing)? (?:the|your) potential)\b/gi;
const FIRST_PERSON = /\b(I|I'm|I’m|I've|I’ve|I'd|I’d|I'll|I’ll|me|my|mine|myself)\b/g;
const FORCED_NEG = /\bnot (un|in|im|il|ir)[a-z]{3,}\b/gi;
const CAPS_HEADER = /^[A-Z0-9 ,.!'"-]{12,}$/;

// ---------- readability ----------
function syllables(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = w.match(/[aeiouy]{1,2}/g);
  return Math.max(1, m ? m.length : 1);
}
function readability(sentencesText) {
  let words = 0, sents = 0, syl = 0;
  for (const s of sentencesText) {
    const parts = s.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).filter(p => p.trim());
    sents += Math.max(1, parts.length);
    for (const w of s.split(/\s+/).filter(Boolean)) { words++; syl += syllables(w); }
  }
  if (!words || !sents) return { grade: 0, words, sents };
  const grade = 0.39 * (words / sents) + 11.8 * (syl / words) - 15.59;
  return { grade: Math.round(grade * 10) / 10, words, sents };
}

// ---------- net checks ----------
async function headOk(url) {
  const opts = { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; LifeuntoxLinkCheck/1.0)' }, signal: AbortSignal.timeout(12000) };
  try {
    let r = await fetch(url, { ...opts, method: 'HEAD' });
    if (r.status === 405 || r.status === 403 || r.status === 404) r = await fetch(url, { ...opts, method: 'GET' });
    // Some sites answer 403 to anything that is not a browser (americangrassfed.org); a reader still gets the page.
    if (r.status === 403) r = await fetch(url, { ...opts, method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36', accept: 'text/html,*/*' } });
    return { ok: r.ok, status: r.status };
  } catch (e) { return { ok: false, status: e.name === 'TimeoutError' ? 'timeout' : e.message }; }
}
async function validateHtml(html) {
  try {
    const r = await fetch('https://validator.w3.org/nu/?out=json', {
      method: 'POST', headers: { 'content-type': 'text/html; charset=utf-8', 'user-agent': 'LifeuntoxCheck/1.0' }, body: html, signal: AbortSignal.timeout(30000)
    });
    const j = await r.json();
    return (j.messages || []).filter(m => m.type === 'error').map(m => `line ${m.lastLine}: ${m.message}`);
  } catch (e) { return [`validator unreachable: ${e.message}`]; }
}

// ---------- the checks ----------
async function checkSource(src, opts = {}) {
  const { slug, net = false, builtHtml = null } = opts;
  const fileExists = opts.fileExists || (rel => fs.existsSync(path.join(SITE_DIR, rel)));
  const out = []; const fail = (m, l) => out.push({ level: 'FAIL', m, l }); const warn = (m, l) => out.push({ level: 'WARN', m, l }); const ok = m => out.push({ level: 'ok', m });
  let fm, body;
  try { ({ data: fm, body } = parseFrontmatter(src)); } catch (e) { fail(e.message); return out; }
  const fmLines = src.indexOf(body) >= 0 ? src.slice(0, src.indexOf(body)).split('\n').length - 1 : 0;
  const L = n => (n ? n + fmLines : undefined);

  // frontmatter
  for (const k of ['slug', 'code', 'title', 'sub', 'cat', 'added', 'desc', 'keywords']) if (fm[k] == null || fm[k] === '' || (Array.isArray(fm[k]) && !fm[k].length)) fail(`frontmatter: "${k}" is missing`);
  if (slug && fm.slug && fm.slug !== slug) fail(`frontmatter slug "${fm.slug}" does not match the file name`);
  const cats = opts.categories || knownCategories();
  if (fm.cat) {
    const bad = catProblem(fm.cat), same = knownCat(fm.cat, cats);
    if (same && same !== fm.cat) fail(`frontmatter: cat "${fm.cat}" should be spelled "${same}", like the existing category`);
    else if (typeof fm.cat !== 'string' || bad) fail(`frontmatter: cat "${fm.cat}" ${bad || 'must be text'}`);
    else if (!same) warn(`frontmatter: "${fm.cat}" is a new category; it becomes a new topic button on the guides page. Use an existing one (${cats.join(', ')}) unless none fits`);
  }
  const tags = Array.isArray(fm.tags) ? fm.tags.filter(Boolean) : [];
  if (!tags.length) fail('frontmatter: "tags" is empty. Add 3 or more health and life topics the guide touches beyond its category (sleep, menopause, gut health, kids…)');
  else if (tags.length < 3) warn(`frontmatter: only ${tags.length} tag${tags.length === 1 ? '' : 's'}; aim for 3 or more so the guide is found by topic and linked from related guides`);
  if (tags.some(t => [...cats, String(fm.cat || '')].map(c => c.toLowerCase()).includes(String(t).toLowerCase()))) warn('frontmatter: tags repeat a product category; tags are for topics beyond the category');
  if (fm.code && String(fm.code) !== String(fm.code).toUpperCase()) warn('frontmatter: code should be uppercase');
  const descWords = String(fm.desc || '').split(/\s+/).filter(Boolean).length;
  if (fm.desc && (descWords < 20 || descWords > 45)) warn(`frontmatter: desc is ${descWords} words (aim for 25–40)`);
  if (fm.desc && /\[Add source\]|One-paragraph excerpt/i.test(fm.desc)) fail('frontmatter: desc is still the placeholder');
  for (const k of ['partner_product_1', 'partner_product_2']) {
    if (!fm[k]) warn(`frontmatter: ${k} not set (placement button falls back to the homepage)`);
    else if (/^https?:\/\/(www\.)?notoxchef\.com\/?$/i.test(fm[k])) warn(`frontmatter: ${k} is the NOTOXCHEF homepage; link a specific product`);
  }
  if (!fm.cover) warn('no cover yet (npm run cover -- ' + (slug || fm.slug) + ')');
  else if (!fileExists(fm.cover)) fail(`cover file missing: site/${fm.cover}`);

  // body parse
  let art;
  try { art = renderArticle(body, fm); } catch (e) { fail(`markdown: ${e.message}`); return out; }
  const nodes = art.nodes;
  const lines = body.split(/\r?\n/);

  // scaffold leftovers
  lines.forEach((l, i) => { if (/<!--\s*TODO/i.test(l)) fail('scaffold TODO left in place', L(i + 1)); });
  if (/\[Add source\]/.test(body)) { lines.forEach((l, i) => { if (l.includes('[Add source]')) fail('[Add source] left in place', L(i + 1)); }); }

  // brand
  lines.forEach((l, i) => { if (/\b(LifeUntox|Life Untox|Lifeuntox\.com\b(?!\S))/.test(l) && /LifeUntox|Life Untox/.test(l)) fail('brand name misspelled (it is "Lifeuntox")', L(i + 1)); });
  lines.forEach((l, i) => { if (/[\u{1F525}]/u.test(l)) fail('fire emoji', L(i + 1)); });

  // editorial
  lines.forEach((l, i) => { if (l.includes('—') && !/^\s*(```|<)/.test(l)) fail('em dash (use a comma, full stop or colon)', L(i + 1)); });
  lines.forEach((l, i) => {
    if (/^\s*<!--/.test(l) || /^\s*:::/.test(l) || /^!\[[^\]]*\]\([^)\s]+\)\s*$/.test(l)) return;   // image lines are not prose
    const clean = l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '');
    const fp = clean.match(FIRST_PERSON); if (fp) fail(`first-person singular ("${fp[0]}")`, L(i + 1));
    if (/!/.test(clean.replace(/!\[/g, ''))) warn('exclamation mark', L(i + 1));
    const h = clean.match(HEDGES); if (h) warn(`hedging ("${h[0]}")`, L(i + 1));
    const j = clean.match(JARGON); if (j) warn(`jargon ("${j[0]}")`, L(i + 1));
    const n = clean.match(FORCED_NEG); if (n) warn(`forced negation ("${n[0]}")`, L(i + 1));
  });
  const whoFor = nodes.find(n => n.type === 'heading' && /who (this|it) is (not )?for/i.test(n.text));
  if (whoFor) fail('"who this is for" section is not allowed', L(whoFor.line));

  // structure: canonical order
  const seq = nodes.map(n => n.type === 'block' ? n.name : n.type === 'gate' ? 'gate' : n.type === 'heading' ? `h${n.level}` : n.type);
  const idx = name => seq.indexOf(name);
  const first = { inside: idx('inside'), warn: idx('warn'), promo: idx('promo'), gate: idx('gate'), table: idx('table'), protocol: idx('protocol'), cta: idx('cta') };
  const sourcesIdx = nodes.findIndex(n => n.type === 'heading' && n.level === 2 && /^sources$/i.test(n.text));
  const required = ['inside', 'warn', 'promo', 'gate', 'protocol', 'cta'];
  for (const r of required) if (first[r] < 0) fail(`missing block :::${r}`);
  if (sourcesIdx < 0) fail('missing "## Sources" section');
  const order = ['inside', 'warn', 'promo', 'gate', 'table', 'protocol', 'cta'].filter(k => first[k] >= 0).map(k => first[k]);
  const sorted = order.every((v, i) => i === 0 || v > order[i - 1]);
  if (!sorted) fail('blocks are out of the canonical order (inside → intro → warn → promo → first value → gate → rest → table → protocol → cta → Sources)');
  if (sourcesIdx >= 0 && first.cta >= 0 && sourcesIdx < first.cta) fail('"## Sources" must come after :::cta');
  if (first.inside > 0) { const before = seq.slice(0, first.inside).filter(s => s !== 'html'); if (before.length) warn(':::inside should be the first block'); }
  const introParas = first.warn > 0 ? seq.slice(first.inside + 1, first.warn).filter(s => s === 'para').length : 0;
  if (first.warn > 0 && (introParas < 3 || introParas > 5)) warn(`intro has ${introParas} paragraphs (design system: 3–5)`);

  // images (banner ads): the file must exist under site/
  const walk = (ns, f) => ns.forEach(n => { f(n); if (n.children) walk(n.children, f); });
  walk(nodes, n => { if (n.type === 'stray') fail(`stray "${n.raw}" does not close a block. A :::checks line is one line and needs no closing :::; delete this line`, L(n.line)); });
  walk(nodes, n => { if (n.type === 'image' && !/^https?:\/\//i.test(n.src) && !fileExists(n.src)) fail(`image file missing: site/${n.src}`, L(n.line)); });

  // placements: every paragraph in :::promo and :::cta must fit in two lines (about 150 characters at the article width)
  const MAX_PLACEMENT_PARA = 150;
  nodes.forEach(n => {
    if (n.type === 'block' && (n.name === 'promo' || n.name === 'cta')) (n.children || []).forEach(ch => {
      if (ch.type !== 'para') return;
      const plain = ch.text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_]/g, '');
      if (/^\[[^\]]+\]\([^)\s]+\)$/.test(ch.text.trim())) return;   // the button line
      if (plain.length > MAX_PLACEMENT_PARA) fail(`:::${n.name} paragraph is ${plain.length} characters; placement copy is spaced out in paragraphs of two lines at most (${MAX_PLACEMENT_PARA})`, L(n.line));
    });
  });
  const promos = seq.filter(s => s === 'promo').length, ctas = seq.filter(s => s === 'cta').length;
  if (promos !== 1 || ctas !== 1) fail(`NOTOXCHEF placements: found ${promos} :::promo and ${ctas} :::cta (need exactly one of each)`);
  nodes.forEach(n => {
    if (n.type === 'para' && /NOTOXCHEF/.test(n.text)) warn('NOTOXCHEF mentioned outside the two placements', L(n.line));
    if (n.type === 'block' && n.name === 'cta' && n.arg && CAPS_HEADER.test(n.arg)) fail('ALL-CAPS header in the CTA', L(n.line));
  });

  // gate position
  if (first.promo >= 0 && first.gate >= 0) {
    // Untox guides (placements: untox) put the first box after the first point of value,
    // so the value before the gate is counted from the warning box, not from the promo.
    // Named-sponsor guides (sponsor: Brand) do the same.
    const afterValue = art.app || !!art.sponsor;
    const from = afterValue && first.warn >= 0 ? first.warn : first.promo;
    const between = seq.slice(from + 1, first.gate);
    const h3s = between.filter(s => s === 'h3').length, h2s = between.filter(s => s === 'h2').length;
    if (!(h3s >= 2 || (h3s === 0 && h2s >= 1))) fail(`gate comes before the first value (found ${h3s} numbered items and ${h2s} sections between :::${afterValue ? 'warn' : 'promo'} and :::gate; need 2 items or 1 full section)`);
    if (afterValue) {
      const beforePromo = seq.slice(first.warn + 1, first.promo);
      if (!beforePromo.some(s => s === 'h2' || s === 'h3')) warn('Untox and sponsor guides: the first box (:::promo) reads best after the first point of value, not straight after the warning');
    }
    const preWords = textOf(art.pre).split(/\s+/).filter(Boolean).length, allWords = art.words;
    const share = allWords ? preWords / allWords : 0;
    if (share > 0.5) warn(`${Math.round(share * 100)}% of the guide is before the gate (aim for about 30%)`);
  }

  // coloured blocks in a row
  let run = 0;
  nodes.forEach(n => {
    if (n.type === 'block' && COLOURED.has(n.name)) { run++; if (run === 4) warn('four coloured blocks in a row; cut boxes', L(n.line)); }
    else if (n.type === 'para' || n.type === 'heading') run = 0;
  });

  // length and readability (body copy = everything before Sources)
  const bodyNodes = sourcesIdx >= 0 ? nodes.slice(0, sourcesIdx) : nodes;
  // sentences: paragraphs and list items (for the reading grade); fragments: table cells and check pills (count as words only)
  const collect = (ns, acc = { sentences: [], fragments: [] }) => {
    for (const n of ns) {
      if (n.type === 'para') acc.sentences.push(n.text);
      else if (n.type === 'list') acc.sentences.push(...n.items);
      else if (n.type === 'table') acc.fragments.push(...n.head, ...n.rows.flat());
      else if (n.type === 'block' && n.items) acc.fragments.push(...n.items);
      else if (n.type === 'block' && n.children) collect(n.children, acc);
    }
    return acc;
  };
  const strip = t => t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const { sentences, fragments } = collect(bodyNodes);
  const prose = sentences.map(strip);
  const words = s => s.split(/\s+/).filter(Boolean).length;
  const wordCount = words(prose.join(' ')) + words(fragments.map(strip).join(' ')) + bodyNodes.filter(n => n.type === 'heading').reduce((a, n) => a + words(n.text), 0);
  if (wordCount < 1200 || wordCount > 2500) fail(`word count ${wordCount} (design system: 1,200–2,500)`); else ok(`word count ${wordCount}`);
  const r = readability(prose);
  if (r.grade > 9) fail(`Flesch-Kincaid grade ${r.grade} (fails above 9)`);
  else if (r.grade > 7) warn(`Flesch-Kincaid grade ${r.grade} (target 5–7)`);
  else ok(`Flesch-Kincaid grade ${r.grade}`);
  const longParas = bodyNodes.filter(n => n.type === 'para' && n.text.split(/(?<=[.!?])\s+/).length > 4);
  longParas.forEach(n => warn('paragraph has more than four sentences', L(n.line)));

  // sources
  if (sourcesIdx >= 0) {
    const list = nodes.slice(sourcesIdx + 1).find(n => n.type === 'list');
    if (!list || !list.items.length) fail('Sources list is empty');
    else {
      const linked = list.items.filter(i => /\]\(https?:\/\//.test(i)).length;
      if (linked < list.items.length) warn(`${list.items.length - linked} of ${list.items.length} sources have no link`);
      list.items.forEach(i => { const m = i.match(/\]\((https?:\/\/[^)]+)\)/); if (m && !/\.(gov|edu)(\/|$)|doi\.org|nih\.gov|pubmed|europa\.eu|who\.int|\.ac\.uk/i.test(m[1])) warn(`source is not .gov/.edu/peer-reviewed/regulatory: ${m[1]}`); });
    }
  }
  const numbered = bodyNodes.filter(n => n.type === 'para' && /\b\d{2,}(\.\d+)?%?\b/.test(n.text) && !/\]\(/.test(n.text));
  if (numbered.length) warn(`${numbered.length} paragraph${numbered.length === 1 ? '' : 's'} with a number but no inline source link`);

  // affiliate links must come from the library, so every one is tracked and rendered rel="sponsored"
  const lib = affiliates.urlSet();
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) {
      if (affiliates.looksAffiliate(m[1]) && !lib.has(affiliates.norm(m[1]))) fail(`affiliate link is not in the link library (add it in the studio's Products panel): ${m[1]}`, L(i + 1));
    }
  });
  if (sourcesIdx >= 0) {
    const srcList = nodes.slice(sourcesIdx + 1).find(n => n.type === 'list');
    if (srcList && srcList.items.some(it => [...it.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].some(m => lib.has(affiliates.norm(m[1]))))) fail('an affiliate link is listed under Sources; sources are evidence, never affiliate links');
  }

  // security: guide Markdown may come from AI output, PDFs or pasted text, and the renderer passes
  // lines that start with a tag through as raw HTML. Nothing executable may reach the live page.
  const DANGEROUS_TAG = /<\s*\/?\s*(script|iframe|object|embed|style|link|meta|form|base|svg|math|template|frame|frameset|applet|noscript)\b/i;
  const EVENT_ATTR = /<[^>]*\son[a-z]+\s*=/i;
  const BAD_SCHEME = /^\s*(javascript|vbscript|data|file|blob):/i;
  const ATTR_URL = /\b(?:href|src|srcset|action|formaction|xlink:href)\s*=\s*["']?\s*(javascript|vbscript|data|file|blob):/i;
  const okUrl = u => /^https:\/\//i.test(u) || /^mailto:/i.test(u) || /^(#|\/(?!\/)|assets\/)/.test(u) || !/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^\/\//.test(u);
  src.split(/\r?\n/).forEach((l, i) => {
    const at = i + 1;
    // The renderer shows raw HTML as plain text, so it never belongs in a guide (one-line comments excepted).
    if (/^\s*<[a-zA-Z!\/]/.test(l) && !/^<!--[^<>]*-->\s*$/.test(l) && !DANGEROUS_TAG.test(l)) fail(`raw HTML is not allowed in a guide (write Markdown): ${l.trim().slice(0, 80)}`, at);
    if (DANGEROUS_TAG.test(l)) fail(`unsafe HTML tag in the guide (script, iframe, style, form and similar are never allowed): ${l.trim().slice(0, 80)}`, at);
    if (EVENT_ATTR.test(l)) fail(`unsafe HTML event attribute (on…=) in the guide: ${l.trim().slice(0, 80)}`, at);
    if (ATTR_URL.test(l)) fail(`unsafe URL scheme in an HTML attribute: ${l.trim().slice(0, 80)}`, at);
    for (const m of l.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (BAD_SCHEME.test(m[1])) fail(`unsafe link or image URL: ${m[1].slice(0, 80)}`, at);
      else if (!okUrl(m[1])) fail(`links must be https://, mailto: or site-relative: ${m[1].slice(0, 80)}`, at);
    }
  });
  for (const k of ['partner_product_1', 'partner_product_2']) if (fm[k] && !/^https:\/\/[^\s"'<>]+$/i.test(fm[k])) fail(`frontmatter: ${k} must be an https:// URL`);
  // Frontmatter values that reach HTML attributes on the directory and guide pages must have a strict shape.
  if (fm.color != null && fm.color !== '' && !/^#[0-9a-fA-F]{3,8}$/.test(String(fm.color))) fail('frontmatter: color must be a hex colour like "#1a4a1a"');
  for (const k of ['added', 'updated']) if (fm[k] != null && fm[k] !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(String(fm[k]))) fail(`frontmatter: ${k} must be a date like 2026-12-09`);
  if (fm.cover && !/^assets\/covers\/[a-z0-9]+(?:-[a-z0-9]+)*\.(png|jpe?g)$/.test(String(fm.cover))) fail('frontmatter: cover must be a path like assets/covers/<slug>-1.png');
  for (const k of Object.keys(fm)) if (['__proto__', 'constructor', 'prototype'].includes(k)) fail(`frontmatter: the key ${k} is not allowed`);

  // links + built page
  const links = [...new Set([...body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map(m => m[1]).concat([fm.partner_product_1, fm.partner_product_2].filter(u => /^https?:\/\//.test(u || ''))))];
  if (builtHtml == null) warn('page not built yet (npm run build) so HTML validation and OG checks were skipped');
  else {
    const html = builtHtml;
    if (!/<meta property="og:image" content="[^"]+"/.test(html)) fail('OG image missing');
    if (PARTNER_PLACEMENTS && !/assets\/partner-notoxchef\.png/.test(html)) fail('partner lockup missing from the built page');
    if (!PARTNER_PLACEMENTS && /NOTOXCHEF/.test(html)) fail('NOTOXCHEF appears on the built page while partner placements are switched off');
    if (!/assets\/lifeuntox-header-logo\.png/.test(html)) fail('logo missing from the built page');
    if (!/class="fine">[^<]*education/.test(html)) fail('footer disclosure missing from the built page');
    if (/JetBrains/.test(html)) fail('JetBrains Mono is loaded on the page');
    if (net) {
      const errs = await validateHtml(html);
      if (errs.length) errs.slice(0, 10).forEach(e => fail(`HTML validator: ${e}`)); else ok('HTML validates (W3C Nu validator)');
    }
  }
  if (net && links.length) {
    let bad = 0;
    for (let i = 0; i < links.length; i += 5) {
      const batch = links.slice(i, i + 5);
      const res = await Promise.all(batch.map(headOk));
      res.forEach((r, j) => { if (!r.ok) { bad++; fail(`link does not resolve (${r.status}): ${batch[j]}`); } });
    }
    if (!bad) ok(`${links.length} link${links.length === 1 ? '' : 's'} resolve`);
  } else if (!net) warn('--no-net: links and HTML validation not checked');
  return out;
}

module.exports = { checkSource, readability, headOk, validateHtml };
