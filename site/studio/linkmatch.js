// Finds where a guide links a product, so "Use in guide" can swap that link
// for the affiliate link. Loaded by the Studio page and required by the tests.
(function (root) {
  'use strict';
  const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;

  function parse(u) { try { return new URL(u); } catch (e) { return null; } }
  function host(u) { const x = parse(u); return x ? x.hostname.toLowerCase().replace(/^www\./, '') : ''; }
  // Same page: ignores http/https, www., letter case, a trailing slash, ?query and #hash.
  function samePage(a, b) {
    const x = parse(a), y = parse(b);
    if (!x || !y) return false;
    const key = u => host(u.href) + decodeURI(u.pathname).toLowerCase().replace(/\/+$/, '');
    return key(x) === key(y);
  }
  const words = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
  const compact = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  // Links in the article body. Sources are citations, never product links.
  function bodyLinks(md) {
    const cut = md.search(/^##\s+Sources\b/m);
    const end = cut < 0 ? md.length : cut;
    const out = [];
    LINK.lastIndex = 0;
    let m;
    while ((m = LINK.exec(md)) && m.index < end) {
      out.push({ start: m.index, end: m.index + m[0].length, text: m[1], url: m[2] });
    }
    return out;
  }

  // How strongly the link and its paragraph name the product.
  function score(md, l, p) {
    const brand = words(p.brand), name = words(p.name);
    const text = l.text.toLowerCase();
    const from = md.lastIndexOf('\n\n', l.start), to = md.indexOf('\n\n', l.end);
    const para = md.slice(from < 0 ? 0 : from, to < 0 ? md.length : to).toLowerCase();
    let s = 0;
    for (const w of brand) { if (text.includes(w)) s += 3; else if (para.includes(w)) s += 1; }
    for (const w of name) { if (text.includes(w)) s += 2; else if (para.includes(w)) s += 0.5; }
    return s;
  }

  // The one best link, or none when two tie or nothing names the product.
  function best(md, list, p, needScore) {
    if (!list.length) return { pick: null, tied: [] };
    const scored = list.map(l => Object.assign({ score: score(md, l, p) }, l)).sort((a, b) => b.score - a.score);
    if (scored.length === 1 && (!needScore || scored[0].score > 0)) return { pick: scored[0], tied: [] };
    if (scored[0].score > 0 && scored[0].score > scored[1].score) return { pick: scored[0], tied: [] };
    return { pick: null, tied: scored.filter(l => l.score === scored[0].score) };
  }

  // how: 'already' | 'page' (same product page, safe to swap) | 'site' (another page on
  // the same site) | 'name' (a link whose text names the brand) | '' (nothing found).
  function matchProductLink(md, p, affUrl) {
    const links = bodyLinks(md);
    if (links.some(l => l.url === affUrl)) return { how: 'already', matches: [], tied: [] };
    if (p.productUrl) {
      const page = links.filter(l => samePage(l.url, p.productUrl));
      if (page.length) return { how: 'page', matches: page, tied: [] };
      const h = host(p.productUrl);
      const site = links.filter(l => host(l.url) === h);
      // On the brand's own site one link is enough; on a shop (amazon.com) the link must name the product.
      const own = words(p.brand).some(w => w.length >= 4 && compact(h).includes(w)) || (compact(p.brand).length >= 4 && compact(h).includes(compact(p.brand)));
      const r = best(md, site, p, !own);
      if (r.pick) return { how: 'site', matches: [r.pick], tied: [] };
      if (r.tied.length > 1) return { how: '', matches: [], tied: r.tied };
    }
    const brand = String(p.brand || '').toLowerCase().trim();
    const named = brand.length >= 3 ? links.filter(l => l.text.toLowerCase().includes(brand)) : [];
    const r = best(md, named, p, true);
    if (r.pick) return { how: 'name', matches: [r.pick], tied: [] };
    return { how: '', matches: [], tied: r.tied };
  }

  // Swaps the address of each matched link, keeping its text.
  function applyLinks(md, matches, url) {
    let out = md;
    for (const l of matches.slice().sort((a, b) => b.start - a.start)) {
      out = out.slice(0, l.start) + `[${l.text}](${url})` + out.slice(l.end);
    }
    return out;
  }

  const api = { matchProductLink, applyLinks, samePage, bodyLinks };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StudioLinks = api;
})(this);
