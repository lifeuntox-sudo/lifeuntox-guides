'use strict';
// "Usual pick / Cleaner swap" comparison card in Node, the same look as scripts/make-packshots.py
// (pair_image: 1200×760, paper background, a red and a forest pill, white rounded cards with the
// brand's own front-of-pack photo and its name in League Spartan, a divider down the middle).
// Used by the Guide Studio (netlify/functions/studio-image.mjs), where Python is not available.
//
//   compose({ usual: { img, name }, swap: { img, name }, caption? }) → image { width, height, channels: 3, data }
//   single({ img, name, caption? })                                  → the same, one product on its own
//   img: a decoded image from ./png.js (any size; near-white margins are trimmed, as in the Python script).
const path = require('path');
const { ROOT } = require('./config');
const png = require('./png');
const R = require('./raster');

const PAPER = '#faf8f3', LINE = '#e2ded1', INK = '#1a1a1a', INK_SOFT = '#5f5f5c', RED = '#8b2c2c', FOREST = '#1a4a1a';
const FONT_DIR = path.join(ROOT, 'images', 'fonts');
const fonts = {};
const font = w => fonts[w] || (fonts[w] = R.loadFont(path.join(FONT_DIR, `LeagueSpartan-${w}.ttf`)));

// Trims near-white margins so every pack fills its card the same way (make-packshots.py photo()).
function trimWhite(img) {
  const { width: w, height: h, channels: ch, data } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * ch;
      const a = ch === 4 ? data[p + 3] / 255 : 1;
      const l = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) * a + 255 * (1 - a);
      if (255 - l > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0) return img;
  const cw = x1 - x0 + 1, chh = y1 - y0 + 1, out = new Uint8Array(cw * chh * ch);
  for (let y = 0; y < chh; y++) out.set(data.subarray(((y0 + y) * w + x0) * ch, ((y0 + y) * w + x1 + 1) * ch), y * cw * ch);
  return { width: cw, height: chh, channels: ch, data: out };
}

// Fits inside maxW×maxH keeping the aspect ratio (never enlarges, as Pillow's thumbnail()).
function thumbnail(img, maxW, maxH) {
  const s = Math.min(1, maxW / img.width, maxH / img.height);
  return s < 1 ? png.resize(img, Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s))) : img;
}

function wrap(f, size, text, maxW) {
  const lines = []; let cur = '';
  for (const wd of String(text).split(/\s+/).filter(Boolean)) {
    const t = (cur + ' ' + wd).trim();
    if (R.textWidth(f, size, t) > maxW && cur) { lines.push(cur); cur = wd; } else cur = t;
  }
  lines.push(cur);
  return lines;
}

function card(im, x, y, w, h, photo, label, nameSize) {
  R.roundRect(im, x, y, x + w, y + h, 22, { fill: '#ffffff', outline: LINE, width: 2 });
  const nameH = nameSize * 2 + 26;
  const ph = thumbnail(trimWhite(photo), w - 48, h - nameH - 40);
  R.paste(im, ph, Math.round(x + (w - ph.width) / 2), Math.round(y + 24 + (h - nameH - 40 - ph.height) / 2));
  const f = font(500), lines = wrap(f, nameSize, label, w - 32);
  let ty = y + h - nameH + Math.floor((nameH - Math.min(2, lines.length) * (nameSize + 6)) / 2);
  for (const ln of lines.slice(0, 2)) { R.drawText(im, f, nameSize, x + w / 2, ty, ln, INK, 'mt'); ty += nameSize + 6; }
}

function pill(im, x, y, text, color, size = 30) {
  const f = font(700), tw = R.textWidth(f, size, text);
  R.roundRect(im, x, y, x + tw + 44, y + size + 26, (size + 26) / 2, { fill: color });
  R.drawText(im, f, size, x + 22, y + (size + 26) / 2 + 2, text, '#ffffff', 'lm');
}

function compose({ usual, swap, caption }) {
  const capSize = 26, capLines = caption ? wrap(font(500), capSize, caption, 1200 - 72).slice(0, 2) : [];
  const W = 1200, M = 36, G = 36, capH = capLines.length ? capLines.length * (capSize + 8) + 22 : 0, H = 760 + capH;
  const im = R.canvas(W, H, PAPER);
  const colw = Math.floor((W - 2 * M - G) / 2);
  const sides = [[usual, 'Usual pick', RED], [swap, 'Cleaner swap', FOREST]];
  sides.forEach(([item, label, color], side) => {
    const x0 = M + side * (colw + G);
    pill(im, x0, M, label, color);
    const top = M + 56 + 24, h = 760 - top - M;
    card(im, x0, top, colw, h, item.img, item.name, 30);
  });
  R.rect(im, W / 2 - 1.5, M + 10, W / 2 + 1.5, 760 - M - 10, LINE);
  let ty = 760 - 8;
  for (const ln of capLines) { R.drawText(im, font(500), capSize, W / 2, ty, ln, INK_SOFT, 'mt'); ty += capSize + 8; }
  return im;
}

// One product, the same look: a white rounded card on paper with the front-of-pack photo and its name,
// an optional caption under it. 1200×800 (plus the caption), so it sits in the article like a 3:2 photo.
function single({ img, name, caption }) {
  const capSize = 26, capLines = caption ? wrap(font(500), capSize, caption, 1200 - 72).slice(0, 2) : [];
  const W = 1200, M = 36, capH = capLines.length ? capLines.length * (capSize + 8) + 22 : 0, H = 800 + capH;
  const im = R.canvas(W, H, PAPER);
  const cw = 680, ch = 800 - 2 * M;
  card(im, Math.round((W - cw) / 2), M, cw, ch, img, name, 32);
  let ty = 800 - 8;
  for (const ln of capLines) { R.drawText(im, font(500), capSize, W / 2, ty, ln, INK_SOFT, 'mt'); ty += capSize + 8; }
  return im;
}

module.exports = { compose, single, trimWhite, thumbnail };
