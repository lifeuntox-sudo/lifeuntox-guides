'use strict';
// Minimal 2D drawing with no dependencies: anti-aliased path fill, rounded rectangles, image paste,
// and TrueType text (League Spartan, images/fonts/). Used by scripts/lib/packshot.js to compose
// "Usual pick / Cleaner swap" cards on the server, where Python and Pillow are not available.
//
// Images are { width, height, channels: 3, data: Uint8Array } as produced by ./png.js.
// Paths are arrays of contours; a contour is an array of [x, y] points in pixels (closed implicitly).
// Fill uses the signed-area accumulation method (as in font-rs): exact coverage per pixel, nonzero-ish
// winding (overlaps clamp to full coverage), so curves and diagonal edges come out smooth.
const fs = require('fs');

// ---------- colour + canvas ----------
const hex = c => { const s = String(c).replace('#', ''); return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)); };
function canvas(width, height, bg = '#ffffff') {
  const data = new Uint8Array(width * height * 3); const [r, g, b] = hex(bg);
  for (let i = 0; i < data.length; i += 3) { data[i] = r; data[i + 1] = g; data[i + 2] = b; }
  return { width, height, channels: 3, data };
}

// ---------- path fill ----------
function accumulateLine(acc, w, h, x0, y0, x1, y1) {
  if (y0 === y1) return;
  let dir = 1;
  if (y0 > y1) { dir = -1; [x0, y0, x1, y1] = [x1, y1, x0, y0]; }
  const dxdy = (x1 - x0) / (y1 - y0);
  let x = x0;
  if (y0 < 0) x -= y0 * dxdy;
  const yEnd = Math.min(h, Math.ceil(y1));
  for (let y = Math.max(0, Math.floor(y0)); y < yEnd; y++) {
    const row = y * w;
    const dy = Math.min(y + 1, y1) - Math.max(y, y0);
    const xnext = x + dxdy * dy;
    const d = dy * dir;
    const xa = Math.max(0, Math.min(x, xnext)), xb = Math.max(0, Math.max(x, xnext));
    const xaf = Math.floor(xa), xai = xaf, xbc = Math.ceil(xb), xbi = xbc;
    if (xai >= w - 1) { acc[row + w - 1] += d; x = xnext; continue; }
    if (xbi <= xai + 1) {
      const xmf = 0.5 * (xa + xb) - xaf;
      acc[row + xai] += d - d * xmf;
      acc[row + xai + 1] += d * xmf;
    } else {
      const s = 1 / (xb - xa), x0f = xa - xaf;
      const a0 = 0.5 * s * (1 - x0f) * (1 - x0f);
      const x1f = xb - xbc + 1, am = 0.5 * s * x1f * x1f;
      acc[row + xai] += d * a0;
      if (xbi === xai + 2) acc[row + xai + 1] += d * (1 - a0 - am);
      else {
        const a1 = s * (1.5 - x0f);
        acc[row + xai + 1] += d * (a1 - a0);
        for (let xi = xai + 2; xi < xbi - 1 && xi < w; xi++) acc[row + xi] += d * s;
        const a2 = a1 + (xbi - xai - 3) * s;
        if (xbi - 1 < w) acc[row + xbi - 1] += d * (1 - a2 - am);
      }
      if (xbi < w) acc[row + xbi] += d * am;
    }
    x = xnext;
  }
}

// Fills contours onto img in colour (alpha 0..1). Coordinates are pixels, y down.
function fillPath(img, contours, color, alpha = 1) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of contours) for (const [x, y] of c) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (!isFinite(minX)) return;
  const ox = Math.max(0, Math.floor(minX)), oy = Math.max(0, Math.floor(minY));
  const ex = Math.min(img.width, Math.ceil(maxX) + 1), ey = Math.min(img.height, Math.ceil(maxY) + 1);
  if (ex <= ox || ey <= oy) return;
  const w = ex - ox + 2, h = ey - oy;
  const acc = new Float32Array(w * h + 2);
  for (const c of contours) {
    for (let i = 0; i < c.length; i++) {
      const [ax, ay] = c[i], [bx, by] = c[(i + 1) % c.length];
      accumulateLine(acc, w, h, ax - ox, ay - oy, bx - ox, by - oy);
    }
  }
  const [r, g, b] = hex(color);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) {
      sum += acc[y * w + x];
      const cov = Math.min(1, Math.abs(sum)) * alpha;
      const px = ox + x;
      if (cov <= 0.002 || px >= img.width) continue;
      const p = ((oy + y) * img.width + px) * 3, d = img.data;
      d[p] = d[p] + (r - d[p]) * cov; d[p + 1] = d[p + 1] + (g - d[p + 1]) * cov; d[p + 2] = d[p + 2] + (b - d[p + 2]) * cov;
    }
  }
}

function roundRectPath(x0, y0, x1, y1, r) {
  r = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  const pts = [], seg = Math.max(4, Math.ceil(r / 2));
  const corner = (cx, cy, a0) => { for (let i = 0; i <= seg; i++) { const a = a0 + (Math.PI / 2) * (i / seg); pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
  corner(x1 - r, y0 + r, -Math.PI / 2); corner(x1 - r, y1 - r, 0); corner(x0 + r, y1 - r, Math.PI / 2); corner(x0 + r, y0 + r, Math.PI);
  return pts;
}
// Pillow's rounded_rectangle(box, radius, fill, outline, width): the outline sits inside the box.
function roundRect(img, x0, y0, x1, y1, r, { fill, outline, width = 0 } = {}) {
  if (outline && width > 0) {
    fillPath(img, [roundRectPath(x0, y0, x1, y1, r)], outline);
    if (fill) fillPath(img, [roundRectPath(x0 + width, y0 + width, x1 - width, y1 - width, Math.max(0, r - width))], fill);
  } else if (fill) fillPath(img, [roundRectPath(x0, y0, x1, y1, r)], fill);
}
const rect = (img, x0, y0, x1, y1, color) => fillPath(img, [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], color);

// Copies src (3 or 4 channels; alpha composited on white) onto dst at integer x, y.
function paste(dst, src, x, y) {
  const ch = src.channels;
  for (let sy = 0; sy < src.height; sy++) {
    const dy = y + sy; if (dy < 0 || dy >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const dx = x + sx; if (dx < 0 || dx >= dst.width) continue;
      const s = (sy * src.width + sx) * ch, d = (dy * dst.width + dx) * 3;
      const a = ch === 4 ? src.data[s + 3] / 255 : 1;
      for (let k = 0; k < 3; k++) dst.data[d + k] = Math.round(src.data[s + k] * a + 255 * (1 - a));
    }
  }
}

// ---------- TrueType ----------
// Reads the tables needed to draw text: cmap (format 4 or 12), glyf/loca (simple and composite
// glyphs), hmtx, hhea, head. No hinting and no kerning (as Pillow's basic layout without GPOS).
function loadFont(file) {
  const buf = Buffer.isBuffer(file) ? file : fs.readFileSync(file);
  const tables = {};
  const n = buf.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    tables[buf.toString('latin1', o, o + 4)] = { off: buf.readUInt32BE(o + 8), len: buf.readUInt32BE(o + 12) };
  }
  for (const t of ['cmap', 'glyf', 'loca', 'hmtx', 'hhea', 'head', 'maxp']) if (!tables[t]) throw new Error(`font has no ${t} table`);
  const head = tables.head.off, hhea = tables.hhea.off;
  const unitsPerEm = buf.readUInt16BE(head + 18), locFormat = buf.readInt16BE(head + 50);
  const numGlyphs = buf.readUInt16BE(tables.maxp.off + 4);
  const ascender = buf.readInt16BE(hhea + 4), descender = buf.readInt16BE(hhea + 6), numHMetrics = buf.readUInt16BE(hhea + 34);
  const loca = i => (locFormat ? buf.readUInt32BE(tables.loca.off + i * 4) : buf.readUInt16BE(tables.loca.off + i * 2) * 2);
  const advance = g => buf.readUInt16BE(tables.hmtx.off + Math.min(g, numHMetrics - 1) * 4);

  // cmap: prefer a Unicode full-repertoire subtable (format 12), else BMP (format 4).
  let cmap4 = null, cmap12 = null;
  { const c = tables.cmap.off, count = buf.readUInt16BE(c + 2);
    for (let i = 0; i < count; i++) {
      const pid = buf.readUInt16BE(c + 4 + i * 8), eid = buf.readUInt16BE(c + 6 + i * 8), sub = c + buf.readUInt32BE(c + 8 + i * 8);
      const fmt = buf.readUInt16BE(sub);
      if ((pid === 3 && eid === 10) || (pid === 0 && fmt === 12)) { if (fmt === 12) cmap12 = sub; }
      else if ((pid === 3 && eid === 1) || pid === 0) { if (fmt === 4) cmap4 = sub; }
    } }
  const glyphCache = new Map();
  function glyphIndex(cp) {
    if (cmap12) {
      const groups = buf.readUInt32BE(cmap12 + 12);
      for (let i = 0; i < groups; i++) {
        const g = cmap12 + 16 + i * 12, s = buf.readUInt32BE(g), e = buf.readUInt32BE(g + 4);
        if (cp >= s && cp <= e) return buf.readUInt32BE(g + 8) + cp - s;
      }
      return 0;
    }
    if (!cmap4 || cp > 0xffff) return 0;
    const segX2 = buf.readUInt16BE(cmap4 + 6), ends = cmap4 + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
    for (let i = 0; i < segX2; i += 2) {
      const end = buf.readUInt16BE(ends + i); if (cp > end) continue;
      const start = buf.readUInt16BE(starts + i); if (cp < start) return 0;
      const delta = buf.readInt16BE(deltas + i), ro = buf.readUInt16BE(ranges + i);
      if (!ro) return (cp + delta) & 0xffff;
      const g = buf.readUInt16BE(ranges + i + ro + (cp - start) * 2);
      return g ? (g + delta) & 0xffff : 0;
    }
    return 0;
  }
  // Glyph outline as contours of { x, y, on } in font units.
  function outline(g, depth = 0) {
    if (glyphCache.has(g)) return glyphCache.get(g);
    let contours = [];
    if (g < numGlyphs && depth < 8) {
      const start = loca(g), end = loca(g + 1);
      if (end > start) {
        const p0 = tables.glyf.off + start, nc = buf.readInt16BE(p0);
        if (nc >= 0) contours = simpleGlyph(p0, nc);
        else contours = compositeGlyph(p0, depth);
      }
    }
    glyphCache.set(g, contours);
    return contours;
  }
  function simpleGlyph(p0, nc) {
    let p = p0 + 10; const endPts = [];
    for (let i = 0; i < nc; i++) { endPts.push(buf.readUInt16BE(p)); p += 2; }
    const nPts = nc ? endPts[nc - 1] + 1 : 0;
    p += 2 + buf.readUInt16BE(p);   // skip instructions
    const flags = [];
    while (flags.length < nPts) { const f = buf[p++]; flags.push(f); if (f & 8) { let r = buf[p++]; while (r--) flags.push(f); } }
    const xs = [], ys = [];
    let v = 0;
    for (const f of flags) { if (f & 2) { const d = buf[p++]; v += f & 16 ? d : -d; } else if (!(f & 16)) { v += buf.readInt16BE(p); p += 2; } xs.push(v); }
    v = 0;
    for (const f of flags) { if (f & 4) { const d = buf[p++]; v += f & 32 ? d : -d; } else if (!(f & 32)) { v += buf.readInt16BE(p); p += 2; } ys.push(v); }
    const out = []; let s = 0;
    for (const e of endPts) { const c = []; for (let i = s; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: !!(flags[i] & 1) }); out.push(c); s = e + 1; }
    return out;
  }
  function compositeGlyph(p0, depth) {
    let p = p0 + 10, flags; const out = [];
    do {
      flags = buf.readUInt16BE(p); const gi = buf.readUInt16BE(p + 2); p += 4;
      let dx, dy;
      if (flags & 1) { dx = buf.readInt16BE(p); dy = buf.readInt16BE(p + 2); p += 4; } else { dx = buf.readInt8(p); dy = buf.readInt8(p + 1); p += 2; }
      if (!(flags & 2)) { dx = 0; dy = 0; }   // point-matching offsets are not supported (rare in Latin text)
      let a = 1, b = 0, c = 0, d = 1;
      const f2 = q => buf.readInt16BE(q) / 16384;
      if (flags & 8) { a = d = f2(p); p += 2; } else if (flags & 0x40) { a = f2(p); d = f2(p + 2); p += 4; } else if (flags & 0x80) { a = f2(p); b = f2(p + 2); c = f2(p + 4); d = f2(p + 6); p += 8; }
      for (const cont of outline(gi, depth + 1)) out.push(cont.map(pt => ({ x: pt.x * a + pt.y * c + dx, y: pt.x * b + pt.y * d + dy, on: pt.on })));
    } while (flags & 0x20);
    return out;
  }
  return { unitsPerEm, ascender, descender, glyphIndex, outline, advance };
}

// Flattens a TrueType contour (quadratic B-splines) into pixel points.
function flatten(cont, tx) {
  const n = cont.length; if (n < 2) return [];
  // start on an on-curve point (or the midpoint of the first two off-curve points)
  let startIdx = cont.findIndex(p => p.on);
  const pts = [];
  let start;
  if (startIdx < 0) { start = { x: (cont[0].x + cont[1].x) / 2, y: (cont[0].y + cont[1].y) / 2, on: true }; startIdx = 0; }
  else start = cont[startIdx];
  pts.push(tx(start.x, start.y));
  let prev = start, ctrl = null;
  const quad = (p0, c, p1) => {
    const [x0, y0] = tx(p0.x, p0.y), [cx, cy] = tx(c.x, c.y), [x1, y1] = tx(p1.x, p1.y);
    const steps = Math.max(2, Math.min(24, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3)));
    for (let i = 1; i <= steps; i++) { const t = i / steps, u = 1 - t; pts.push([u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1]); }
  };
  for (let k = 1; k <= n; k++) {
    const p = k === n && cont[startIdx].on ? start : cont[(startIdx + k) % n];
    if (p.on) { if (ctrl) quad(prev, ctrl, p); else pts.push(tx(p.x, p.y)); prev = p; ctrl = null; }
    else if (ctrl) { const mid = { x: (ctrl.x + p.x) / 2, y: (ctrl.y + p.y) / 2, on: true }; quad(prev, ctrl, mid); prev = mid; ctrl = p; }
    else ctrl = p;
  }
  if (ctrl) quad(prev, ctrl, start);
  return pts;
}

const textWidth = (font, size, text) => [...String(text)].reduce((w, ch) => w + font.advance(font.glyphIndex(ch.codePointAt(0))), 0) * size / font.unitsPerEm;

// Draws text. anchor as Pillow: first letter l|m (left, middle), second t|m (ascender top, middle).
function drawText(img, font, size, x, y, text, color, anchor = 'lt') {
  const s = size / font.unitsPerEm;
  if (anchor[0] === 'm') x -= textWidth(font, size, text) / 2;
  const base = anchor[1] === 'm' ? y + ((font.ascender + font.descender) / 2) * s : y + font.ascender * s;
  const contours = []; let pen = x;
  for (const ch of String(text)) {
    const g = font.glyphIndex(ch.codePointAt(0));
    const ox = pen;
    for (const c of font.outline(g)) { const f = flatten(c, (fx, fy) => [ox + fx * s, base - fy * s]); if (f.length > 2) contours.push(f); }
    pen += font.advance(g) * s;
  }
  fillPath(img, contours, color);
}

module.exports = { canvas, fillPath, roundRect, rect, paste, loadFont, drawText, textWidth, hex };
