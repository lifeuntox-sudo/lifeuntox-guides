// Which products a guide already links through our link library (the Products tab's "settled" picks).
// Used by the AI edge function (studio-ai.js) before the 'products' research, with the library the server
// loads itself (studio-links GET), never a list the browser sent.
//
// A guide link is a library link when it is one of the library's affiliate links (same address, ignoring a
// trailing slash and #hash, as scripts/lib/affiliates.js norm does), or the library product page it stands
// for (same page as site/studio/linkmatch.js samePage: http/https, www., case, slash, ?query and #hash ignored).
// Links in Sources, citations (.gov, .edu, journals), our own sites and the :::promo / :::cta ads are never
// products to research; every other body link is an "open" product link the AI may research.

const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;
const norm = u => String(u || '').trim().replace(/#.*$/, '').replace(/\/+$/, '');
function parse(u) { try { return new URL(u); } catch (e) { return null; } }
function host(u) { const x = parse(u); return x ? x.hostname.toLowerCase().replace(/^www\./, '') : ''; }
function pageKey(u) {
  const x = parse(u);
  if (!x) return '';
  let p = x.pathname;
  try { p = decodeURI(p); } catch (e) { /* keep it encoded */ }
  return host(x.href) + p.toLowerCase().replace(/\/+$/, '');
}
export function samePage(a, b) { const x = pageKey(a); return !!x && x === pageKey(b); }

const CITATION = /(^|\.)(gov|edu|mil|int|gov\.uk|ac\.uk|nhs\.uk|europa\.eu|gc\.ca|who\.int|doi\.org|nih\.gov|pubmed\.ncbi\.nlm\.nih\.gov|sciencedirect\.com|springer\.com|link\.springer\.com|wiley\.com|nature\.com|jamanetwork\.com|nejm\.org|bmj\.com|thelancet\.com|oup\.com|mdpi\.com|frontiersin\.org|plos\.org|cell\.com|acs\.org|tandfonline\.com|sagepub\.com|researchgate\.net|wikipedia\.org|ewg\.org|consumerreports\.org|iarc\.fr)$/i;
const OWN = /(^|\.)(lifeuntox\.com|untox\.app|facebook\.com)$/i;

// Body links (before ## Sources), each marked when it sits inside a :::promo or :::cta block.
function scanLinks(md) {
  md = String(md || '');
  const cut = md.search(/^##\s+Sources\b/m);
  const body = cut < 0 ? md : md.slice(0, cut);
  const sources = [];
  if (cut >= 0) { LINK.lastIndex = 0; let s; const tail = md.slice(cut); while ((s = LINK.exec(tail))) sources.push(s[2]); }
  // Ad blocks: :::promo / :::cta up to their closing :::
  const ads = [];
  const re = /^:::(promo|cta)\b[^\n]*\n[\s\S]*?^:::\s*$/gm;
  let a;
  while ((a = re.exec(body))) ads.push([a.index, a.index + a[0].length]);
  const out = [];
  LINK.lastIndex = 0;
  let m;
  while ((m = LINK.exec(body))) {
    const at = m.index;
    out.push({ text: m[1], url: m[2], ad: ads.some(([s, e]) => at >= s && at < e), cited: sources.some(u => samePage(u, m[2])) });
  }
  return out;
}

const s = (v, n) => String(v == null ? '' : v).replace(/[<>\r\n|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const httpsOr = u => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) && String(u).length <= 1000 ? String(u) : '');

// The library entry a link stands for: 'affiliate' (it is the affiliate link) or 'page' (the product page).
function libraryEntry(url, lib) {
  const n = norm(url);
  const aff = lib.find(e => e && norm(e.url) === n);
  if (aff) return { entry: aff, how: 'affiliate' };
  const page = lib.find(e => e && e.productUrl && samePage(url, e.productUrl));
  return page ? { entry: page, how: 'page' } : null;
}

// → { settled: [{ brand, product, url, productUrl, program, text, how }], open: [{ text, url }] }
// settled: one per library entry the guide links (outside the ads). open: other product links, one per page.
export function scanGuide(md, library) {
  const lib = (Array.isArray(library) ? library : []).filter(e => e && typeof e === 'object' && httpsOr(e.url));
  const settled = [], open = [];
  for (const l of scanLinks(md)) {
    if (l.ad) continue;
    const hit = libraryEntry(l.url, lib);
    if (hit) {
      const prev = settled.find(x => x.url === hit.entry.url);
      if (prev) { if (hit.how === 'affiliate') prev.how = 'affiliate'; continue; }
      settled.push({ brand: s(hit.entry.brand, 80), product: s(hit.entry.product, 160), url: httpsOr(hit.entry.url), productUrl: httpsOr(hit.entry.productUrl),
        program: s(hit.entry.program, 80), text: s(l.text, 160), how: hit.how });
      continue;
    }
    const h = host(l.url);
    if (l.cited || !h || CITATION.test(h) || OWN.test(h)) continue;
    if (open.some(x => samePage(x.url, l.url))) continue;
    open.push({ text: s(l.text, 160), url: l.url });
  }
  return { settled, open };
}

// Web searches for the research: 25 when nothing is settled, else about 3 per open product link (6 to 25).
export function searchBudget(scan) {
  if (!scan.settled.length) return 25;
  return Math.max(6, Math.min(25, 3 * scan.open.length + 4));
}

const words = v => String(v || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
const compact = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Does an AI row speak about this settled product (its link, its page, or its brand and name)?
function about(p, st) {
  const urls = [p.productUrl, p.libraryMatch].filter(Boolean);
  if (urls.some(u => norm(u) === norm(st.url) || (st.productUrl && samePage(u, st.productUrl)) || samePage(u, st.url))) return true;
  const brand = compact(st.brand);
  if (brand.length < 3) return false;
  const name = words(st.product);
  const rowBrand = compact(p.brand), pick = compact(p.currentPick), line = String(p.guideLine || '').toLowerCase();
  // A swap whose current pick is this product, or that is quoted from this product's own link text.
  if (p.verdict === 'swap' && (pick.includes(brand) || (st.text && line.includes(st.text.toLowerCase())))) return true;
  if (rowBrand !== brand) return false;
  const rowName = words(p.name);
  return !name.length || name.some(w => rowName.includes(w));
}

// The hard rule after the research: a library-linked product is always kept as it is. Any AI row about it
// (a swap or a re-check) is dropped, and the server's own row, verdict "keep", stands in for it.
export function settledRow(st) {
  return {
    guideLine: st.text, name: st.product, brand: st.brand, verdict: 'keep', settled: true, linked: st.how,
    currentPick: s(`${st.brand} ${st.product}`, 160),
    why: st.how === 'affiliate' ? 'Already linked through our link library. Kept as it is and not researched again.'
      : 'The guide links this product\'s page and our link library holds its affiliate link. Kept as it is and not researched again: use the library link in the guide.',
    evidence: [], productUrl: st.productUrl, programs: st.program ? [st.program] : [], libraryMatch: st.url
  };
}
export function enforceSettled(products, settled) {
  const rows = (Array.isArray(products) ? products : []).filter(p => !settled.some(st => about(p, st)))
    .map(p => Object.assign({}, p, { settled: false }));
  return [...settled.map(settledRow), ...rows];
}
