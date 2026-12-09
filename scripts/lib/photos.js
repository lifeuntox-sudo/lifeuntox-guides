'use strict';
// In-article photos (CLAUDE.md "In-article photos"): shared by make-image.js and the Guide Studio.
//
//   A guide shows a photo with a line holding only ![alt](assets/guides/<slug>-<name>-<n>.jpg)
//   outside :::promo / :::cta. Files are 1200 px wide JPEGs.
//
// Spec convention (images/<slug>.json, and the Studio's photo plan):
//   { "style": "shared direction", "images": [ { "name", "aspect", "prompt", "alt"?, "after"? } ] }
// "after" (Studio only) names where the photo goes: a heading or a few words from the paragraph it follows.
const png = require('./png');
const jpeg = require('./jpeg');

const WIDTH = 1200;
const QUALITY = 84;
const MAX_HEIGHT = 1800;   // tall uploads are cropped to 2:3 at most, so one photo never fills a phone screen twice
const RATIOS = { '3:2': [3, 2], '4:3': [4, 3], '16:9': [16, 9], '1:1': [1, 1], '2:3': [2, 3], '4:5': [4, 5] };
// The house look, from the hand-made guides' specs (images/*.json); a plan may override it.
const STYLE = 'Bright, natural-light editorial home photograph for a calm, warm non-toxic living guide: cream (#faf8f3) and soft wood tones with touches of forest green, soft window light, realistic, magazine style, gentle shadows, no clutter. People, if any, look natural, relaxed and anatomically correct, with five fingers per hand. Every product, jar, box, bottle and bag is plain and unbranded: no brand names, no logos, no labels with words, no display screens with text. No text anywhere in the image.';
const GUARD = 'One single continuous photograph, not a collage. No logos, no brand names, no readable packaging text, no watermarks, no trademarks pressed into the food.';

const aspectOf = a => (RATIOS[a] ? a : '3:2');
const photoPrompt = (style, prompt) => [style || STYLE, prompt, GUARD].filter(Boolean).join('\n');
const photoInput = (prompt, aspect, resolution = '2K') => ({ prompt, aspect_ratio: aspectOf(aspect), resolution, output_format: 'png' });
// A file-name word: lowercase letters, digits and single hyphens, 1–40 chars.
const nameWord = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'photo';

// Any decoded image → a fresh 1200 px wide baseline JPEG (pixels only: nothing from the source file survives).
function toArticleJpeg(img) {
  if (img.height / img.width > MAX_HEIGHT / WIDTH) {   // crop the centre of very tall images
    const keep = Math.round(img.width * MAX_HEIGHT / WIDTH), y0 = Math.floor((img.height - keep) / 2), row = img.width * img.channels;
    img = { ...img, height: keep, data: img.data.slice(y0 * row, (y0 + keep) * row) };
  }
  const h = Math.max(1, Math.round(WIDTH * img.height / img.width));
  if (img.width !== WIDTH || img.height !== h) img = png.resize(img, WIDTH, h);
  if (img.channels === 4) {   // flatten transparency onto white
    const out = new Uint8Array(img.width * img.height * 3);
    for (let i = 0, j = 0; i < img.data.length; i += 4, j += 3) { const a = img.data[i + 3] / 255; for (let k = 0; k < 3; k++) out[j + k] = Math.round(img.data[i + k] * a + 255 * (1 - a)); }
    img = { width: img.width, height: img.height, channels: 3, data: out };
  }
  return jpeg.encode(img, QUALITY);
}

// ---------- placing an image line in a guide ----------
const IMAGE_LINE = /^!\[[^\]]*\]\([^)\s]+\)\s*$/;
const norm = s => String(s).toLowerCase().replace(/[*_`#>[\]()]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
const SINGLE = /^:::(checks|gate)(\s|$)/;
const OPENER = /^:::[a-z]+/;

function bodyStart(lines) {
  if (!/^﻿?---\s*$/.test(lines[0] || '')) return 0;
  const end = lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l));
  return end < 0 ? 0 : end + 1;
}
// Index of the ::: block opener that contains line i, or -1.
function blockAround(lines, start, i) {
  let open = -1;
  for (let k = start; k <= i; k++) {
    const t = lines[k].trim();
    if (open < 0 && OPENER.test(t) && !SINGLE.test(t)) open = k;
    else if (open >= 0 && t === ':::' && k < i) open = -1;
    else if (open >= 0 && t === ':::' && k === i) return open;
  }
  return open;
}
const closerOf = (lines, open) => { for (let k = open + 1; k < lines.length; k++) if (lines[k].trim() === ':::') return k; return lines.length - 1; };
function paragraphEnd(lines, i) {
  while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#{1,6}\s|:::)/.test(lines[i + 1].trim()) && !IMAGE_LINE.test(lines[i + 1].trim())) i++;
  return i;
}

// Inserts `imageLine` into md after the place `where` names:
//   { line: n }      the editor's cursor line (1-based, frontmatter counted)
//   { after: text }  a heading or a few words of the line the photo follows
// The photo goes after the end of that paragraph or block (after a heading: after the section's opening
// paragraph), never inside a ::: block, and never inside :::promo / :::cta. Throws a message to show.
function placeImageLine(md, imageLine, where = {}) {
  const lines = String(md).split(/\r?\n/), start = bodyStart(lines);
  let i = -1;
  if (Number.isInteger(where.line) && where.line > 0) i = Math.min(lines.length - 1, Math.max(start, where.line - 1));
  else if (where.after) {
    const want = norm(where.after);
    if (want) {
      const cand = [];
      for (let k = start; k < lines.length; k++) { const n = norm(lines[k]); if (n && n.includes(want)) cand.push(k); }
      i = cand.find(k => /^#{1,6}\s/.test(lines[k])) ?? cand[0] ?? -1;
    }
    if (i < 0) throw new Error(`"${String(where.after).slice(0, 60)}" is not in the guide. Edit where the photo goes (a heading, or a few words of the paragraph it follows).`);
  } else throw new Error('Say where the photo goes: put the cursor in the editor on the paragraph it follows.');

  // Skip back over blank lines to the paragraph the cursor sits under.
  while (i > start && !lines[i].trim()) i--;
  const t = lines[i].trim();
  const open = blockAround(lines, start, i);
  if (open >= 0) i = closerOf(lines, open);
  else if (/^#{1,6}\s/.test(t)) {
    let k = i + 1; while (k < lines.length && !lines[k].trim()) k++;
    if (k < lines.length && !/^#{1,6}\s/.test(lines[k].trim())) {
      i = OPENER.test(lines[k].trim()) && !SINGLE.test(lines[k].trim()) ? closerOf(lines, k) : paragraphEnd(lines, k);
    }
  } else if (OPENER.test(t) && !SINGLE.test(t)) i = closerOf(lines, i);
  else i = paragraphEnd(lines, i);
  const inAd = blockAround(lines, start, i);
  if (inAd >= 0 && /^:::(promo|cta)/.test(lines[inAd].trim())) throw new Error('A photo cannot go inside the ad boxes.');
  const ins = ['', imageLine];
  if (i + 1 < lines.length && lines[i + 1].trim()) ins.push('');
  lines.splice(i + 1, 0, ...ins);
  return lines.join('\n');
}

// Replaces the line that shows `sitePath` (a re-pick for the same slot). Returns null when it is not there.
function replaceImageLine(md, sitePath, imageLine) {
  const lines = String(md).split(/\r?\n/);
  const k = lines.findIndex(l => IMAGE_LINE.test(l.trim()) && l.includes(`](${sitePath})`));
  if (k < 0) return null;
  lines[k] = imageLine;
  return lines.join('\n');
}

const cleanAlt = s => String(s || '').replace(/[[\]()\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

module.exports = { WIDTH, QUALITY, RATIOS, STYLE, GUARD, aspectOf, photoPrompt, photoInput, nameWord, toArticleJpeg, placeImageLine, replaceImageLine, cleanAlt, IMAGE_LINE };
