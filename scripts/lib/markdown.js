'use strict';
// Renders guide Markdown (plus the ::: blocks from the design system) to the
// exact HTML the article template expects. Zero dependencies on purpose: the
// output must match the hand-built mockup and stay predictable.
//
// Blocks:
//   :::inside ... :::            contents-in-numbers box
//   :::insight Title ... :::     soft-yellow finding
//   :::warn Title ... :::        red warning box
//   :::checks A | B | C          one-line verified-attribute pills
//   :::buy ... :::               where to buy
//   :::promo ... :::             NOTOXCHEF placement 1 (last line "[label](url)" = button);
//                                with frontmatter `placements: untox` both placements advertise the Untox app
//   :::table ... :::             wraps a Markdown table
//   :::protocol ... :::          numbered action steps (no wrapper element)
//   :::cta Title ... :::         NOTOXCHEF placement 2 (last line "[label](url)" = button)
//                                with frontmatter `sponsor: Brand` both placements advertise that brand
//                                (Christmas boxes, `sponsor_palette`), whatever PARTNER_PLACEMENTS says
//   :::gate Title                marker: everything after it sits behind the email gate
//   ![alt](assets/banners/x.jpg) a line holding only an image. Inside :::promo or
//                                :::cta it is the banner ad, linked to the button URL.

const { PARTNER_PLACEMENTS, PARTNER_THEME, UNTOX_PLACEMENTS, UNTOX } = require('./config');

// Seasonal dressing for the NOTOXCHEF boxes (PARTNER_THEME in config.js).
const BAUBLE = c => `<svg viewBox="0 0 40 60" width="30" height="45"><rect x="15" y="10" width="10" height="7" rx="1.5" fill="#c9a227"/><circle cx="20" cy="36" r="17" fill="${c}"/><path d="M5 36 Q20 28 35 36" stroke="#fff" stroke-width="1.5" fill="none" opacity=".45"/><ellipse cx="13" cy="29" rx="4" ry="6" fill="#fff" opacity=".35" transform="rotate(30 13 29)"/></svg>`;
const BAUBLES = cs => '<div class="baubles" aria-hidden="true">' + cs.map(([c, h]) => `<span style="--h:${h}px">${BAUBLE(c)}</span>`).join('') + '</div>\n';
const XMAS = { cls: ' xmas', decor: BAUBLES([['#b3261e', 34], ['#c9a227', 58], ['#1f6b3a', 22]]) };
const THEME = PARTNER_THEME === 'christmas' ? XMAS : { cls: '', decor: '' };
// Per-guide palettes for the Christmas boxes (`sponsor_palette` in a guide's frontmatter), picked
// so the card complements that guide's own ad images. '' / evergreen = the option 10 default.
const SPONSOR_THEMES = {
  evergreen: XMAS,
  crimson: { cls: ' xmas crimson', decor: BAUBLES([['#1f6b3a', 34], ['#c9a227', 58], ['#f4e6cf', 22]]) },
  frost: { cls: ' xmas frost', decor: BAUBLES([['#b3261e', 34], ['#c9a227', 58], ['#dfe9f5', 22]]) },
  ice: { cls: ' xmas ice', decor: BAUBLES([['#c8d3dc', 34], ['#8fbcd6', 58], ['#e9f2f8', 22]]) }
};
const { imageSize } = require('./images');
const affiliates = require('./affiliates');
// Affiliate links seen in the article being rendered (reset by renderArticle).
let affSet = null, affCount = 0;
const LOGO = imageSize('assets/notoxchef-logo.png') || { width: 512, height: 512 };   // the NOTOXCHEF logo shown in the promo mark
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => esc(s).replace(/"/g, '&quot;');

const INLINE = /\\([\\*_\[\]`#])|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|\*([^*\s](?:[^*]*?[^*\s])?)\*/g;

// Executable or local URL schemes never reach the page (check-guide also FAILs them).
const UNSAFE_SCHEME = /^\s*(javascript|vbscript|data|file|blob):/i;
const safeUrl = url => (UNSAFE_SCHEME.test(String(url)) ? '#' : url);

function link(text, url) {
  url = safeUrl(url);
  const external = /^https?:\/\//i.test(url);
  const aff = external && affSet && affSet.has(affiliates.norm(url));
  if (aff) affCount++;
  return `<a href="${escAttr(url)}"${aff ? ' rel="sponsored nofollow noopener"' : external ? ' rel="noopener"' : ''}>${inline(text)}</a>`;
}

function inline(src) {
  const re = new RegExp(INLINE.source, 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    if (m[1] !== undefined) out += esc(m[1]);
    else if (m[2] !== undefined) out += link(m[2], m[3]);
    else if (m[4] !== undefined) out += '<strong>' + inline(m[4]) + '</strong>';
    else out += '<em>' + inline(m[5]) + '</em>';
    last = re.lastIndex;
  }
  return out + esc(src.slice(last));
}

const isFence = l => /^:::/.test(l);
const isHeading = l => /^#{1,6}\s/.test(l);
const isListItem = l => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l);
const isTableRow = l => /^\s*\|/.test(l);
const isRawHtml = l => /^<[a-zA-Z!\/]/.test(l);
const SAFE_COMMENT = /^<!--[^<>]*-->\s*$/;
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

function parseBlocks(lines) {
  const nodes = []; let i = 0;
  // Safety net: every pass of the loop below must consume a line. A pass that does not would spin forever
  // (and grow nodes until the function runs out of memory), so stop with a readable error instead.
  let passes = 0; const maxPasses = lines.length * 2 + 10;
  while (i < lines.length) {
    if (++passes > maxPasses) throw new Error(`Could not read the guide structure near line ${i + 1}`);
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = line.match(/^:::(\w+)(?:[ \t]+(.*))?$/))) {
      const name = m[1], arg = (m[2] || '').trim();
      if (name === 'gate') { nodes.push({ type: 'gate', title: arg, line: i + 1 }); i++; continue; }
      if (name === 'checks') {
        nodes.push({ type: 'block', name, arg, items: arg.split('|').map(s => s.trim()).filter(Boolean), line: i + 1 });
        i++; continue;
      }
      const start = i; const inner = []; i++;
      while (i < lines.length && !/^:::\s*$/.test(lines[i])) inner.push(lines[i++]);
      if (i >= lines.length) throw new Error(`Unclosed :::${name} block opened on line ${start + 1}`);
      i++;
      nodes.push({ type: 'block', name, arg, children: parseBlocks(inner), line: start + 1 });
      continue;
    }
    if ((m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/))) { nodes.push({ type: 'heading', level: m[1].length, text: m[2], line: i + 1 }); i++; continue; }
    if (isListItem(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line); const items = [];
      while (i < lines.length && lines[i].trim()) {
        const im = lines[i].match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
        if (im) items.push(im[1]);
        else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      nodes.push({ type: 'list', ordered, items, line: i + 1 }); continue;
    }
    if (isTableRow(line)) {
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const body = rows.slice(1).filter(r => !/^\s*\|?\s*:?-{2,}/.test(r)).map(cells);
      nodes.push({ type: 'table', head: cells(rows[0]), rows: body, line: i + 1 }); continue;
    }
    // A ::: line that opens no block (a stray closer, e.g. after a one-line :::checks) is kept as a 'stray' node:
    // it renders nothing and check-guide FAILs it with its line number.
    if (isFence(line)) { nodes.push({ type: 'stray', raw: line.trim(), line: i + 1 }); i++; continue; }
    if ((m = line.match(IMAGE_LINE))) { nodes.push({ type: 'image', alt: m[1], src: m[2], line: i + 1 }); i++; continue; }
    if (SAFE_COMMENT.test(line)) {   // one-line HTML comment (scaffold notes): never swallows the next line
      nodes.push({ type: 'html', raw: line, line: i + 1 }); i++; continue;
    }
    if (isRawHtml(line)) {
      const raw = []; const start = i;
      while (i < lines.length && lines[i].trim() && !(i > start && (isFence(lines[i]) || isHeading(lines[i])))) raw.push(lines[i++]);
      nodes.push({ type: 'html', raw: raw.join('\n'), line: start + 1 }); continue;
    }
    const para = []; const start = i;
    while (i < lines.length && lines[i].trim() && !isFence(lines[i]) && !isHeading(lines[i]) && !isTableRow(lines[i]) && !isListItem(lines[i]) && !IMAGE_LINE.test(lines[i])) para.push(lines[i++].trim());
    if (i === start) para.push(lines[i++].trim());   // e.g. a heading line with no text ("## "): take it as text so the loop always moves on
    nodes.push({ type: 'para', text: para.join(' '), line: start + 1 });
  }
  return nodes;
}

function renderNodes(nodes, ctx) { return nodes.map(n => renderNode(n, ctx)).filter(Boolean).join('\n'); }

function renderNode(n, ctx) {
  switch (n.type) {
    case 'heading':
      if (n.level === 2) ctx.lastH2 = n.text;
      return `<h${n.level}>${inline(n.text)}</h${n.level}>`;
    case 'para': return `<p>${inline(n.text)}</p>`;
    case 'list': {
      const tag = n.ordered ? 'ol' : 'ul';
      const cls = /^sources$/i.test(ctx.lastH2 || '') ? ' class="sources"' : '';
      return `<${tag}${cls}>\n${n.items.map(i => `<li>${inline(i)}</li>`).join('\n')}\n</${tag}>`;
    }
    case 'table':
      return `<table>\n<thead><tr>${n.head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead>\n<tbody>\n` +
        n.rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('\n') + `\n</tbody>\n</table>`;
    // Raw HTML never reaches the page: guide Markdown can come from AI output, PDFs or pasted text.
    // Only a one-line comment with no tags inside passes through; anything else shows as plain text
    // (and check-guide FAILs it).
    case 'html': return SAFE_COMMENT.test(n.raw) ? n.raw : `<p>${esc(n.raw)}</p>`;
    case 'image': return `<figure class="fig">${imageTag(n)}</figure>`;   // in-article photo (banners inside promo/cta are handled by splitBanner)
    case 'gate': return '';
    case 'block': return renderBlock(n, ctx);
  }
  return '';
}

// <img> with its real width and height (read from the file under site/) so the
// page never shifts while the banner loads. Site-relative paths only.
function imageTag(n, extra = '') {
  const d = imageSize(n.src);
  const size = d ? ` width="${d.width}" height="${d.height}"` : '';
  return `<img src="${escAttr(safeUrl(n.src))}" alt="${escAttr(n.alt)}"${size} loading="lazy" decoding="async"${extra}>`;
}

// The banner ad of a promo/cta block: its image nodes, linked to the button URL.
function splitBanner(children, href) {
  const images = children.filter(c => c.type === 'image');
  const rest = children.filter(c => c.type !== 'image');
  const ad = images.map(img => `<a class="ad" href="${escAttr(href)}" rel="noopener">${imageTag(img)}</a>`).join('\n');
  return { rest, ad };
}

// A block whose only child is one paragraph renders it inline (no <p>), matching the mockup.
function body(children, ctx) {
  if (children.length === 1 && children[0].type === 'para') return inline(children[0].text);
  return renderNodes(children, ctx);
}

// If the block ends with a standalone "[label](url)" paragraph, that becomes the button.
function splitButton(children) {
  const last = children[children.length - 1];
  const m = last && last.type === 'para' && last.text.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
  return m ? { rest: children.slice(0, -1), label: m[1], url: m[2] } : { rest: children };
}

// ---------- Untox app placements (`placements: untox`) ----------
// The house style for every Untox call to action (chosen 2026-11-20, mockup option 8):
// white card in a teal-to-lime gradient frame with a pill flag on the top edge.
// The first box adds the launch-date calendar tile (from mockup option 6); the second
// box carries the square banner, the headline, the copy, :::checks as offer chips, the button.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function untoxCalendar() {
  const cal = UNTOX.calendar;
  if (!cal || !cal.date) return '';
  const d = new Date(cal.date + 'T12:00:00Z');
  if (Date.now() > d.getTime() + 36 * 3600 * 1000) return '';   // the launch window has passed: drop the tile
  return `<div class="cal" aria-hidden="true"><span>${MONTHS[d.getUTCMonth()]}</span><b>${d.getUTCDate()}</b><small>${esc(cal.note || cal.time || '')}</small></div>`;
}
// First box. An optional image line inside the block becomes a banner across the top of the card.
function untoxPromo(c, ctx) {
  const { rest: afterButton, label, url } = splitButton(c);
  const href = url || ctx.partner1 || UNTOX.url;
  const { rest, ad } = splitBanner(afterButton, href);
  const cal = untoxCalendar();
  return `<div class="promo untox${cal ? '' : ' no-cal'}${ad ? ' has-banner' : ''}">\n<span class="flag">${esc(UNTOX.promoFlag)}</span>\n${ad ? ad + '\n' : ''}${cal}<div class="ux-copy">\n${renderNodes(rest, ctx)}\n` +
    `<a class="btn" href="${escAttr(href)}" rel="noopener">${inline(label || 'Claim your Founding spot')}</a>\n</div>\n</div>`;
}
function untoxCta(n, c, ctx) {
  const { rest: afterButton, label, url } = splitButton(c);
  const href = url || ctx.partner2 || UNTOX.url;
  const { rest, ad } = splitBanner(afterButton, href);
  return `<div class="cta untox">\n<span class="flag">${esc(UNTOX.ctaFlag)}</span>\n${ad ? ad + '\n' : ''}<div class="in">\n${n.arg ? `<h3>${inline(n.arg)}</h3>\n` : ''}${renderNodes(rest, ctx)}\n` +
    `<a class="btn" href="${escAttr(href)}" rel="noopener">${inline(label || 'Claim your Founding spot')}</a>\n` +
    `<small>${esc(UNTOX.note)}</small>\n</div>\n</div>`;
}

// ---------- Named sponsor placements (`sponsor: Brand` in frontmatter) ----------
// A lead magnet whose boxes promote a product the user named for that guide. Always the
// Christmas boxes (option 10 layout, recoloured per guide with `sponsor_palette`), shown
// whatever PARTNER_PLACEMENTS says, because the user asked for this product on this guide.
function sponsorBox(kind, n, c, ctx) {
  const { rest: afterButton, label, url } = splitButton(c);
  const href = url || (kind === 'promo' ? ctx.partner1 : ctx.partner2) || ctx.partner1;
  const { rest, ad } = splitBanner(afterButton, href);
  const t = SPONSOR_THEMES[ctx.sponsorPalette] || XMAS;
  const mark = `<div class="mark sponsor-mark">${esc(ctx.sponsor)}<small>${esc(ctx.sponsorNote || 'Exclusive offer for Lifeuntox readers')}</small></div>`;
  if (kind === 'promo') {
    return `<div class="promo${ad ? ' has-ad sponsor' : ''}${t.cls}">\n${ad ? ad + '\n' : ''}${t.decor}${mark}\n${renderNodes(rest, ctx)}\n` +
      `<a class="btn btn-solid" href="${escAttr(href)}" rel="noopener">${inline(label || 'Shop ' + ctx.sponsor)}</a>\n</div>`;
  }
  // Like the promo: with an ad, the baubles hang from the ad's bottom edge so they never cover its headline.
  return `<div class="cta${ad ? ' has-ad sponsor' : ''}${t.cls}">\n${ad ? ad + '\n' : ''}${t.decor}${n.arg ? `<h3>${inline(n.arg)}</h3>\n` : ''}${renderNodes(rest, ctx)}\n` +
    `<a class="btn" href="${escAttr(href)}" rel="noopener">${inline(label || 'Shop ' + ctx.sponsor)}</a>\n` +
    `<small>Lifeuntox earns a commission on partner sales. It never changes what we recommend.</small>\n</div>`;
}

function renderBlock(n, ctx) {
  const c = n.children || [];
  switch (n.name) {
    case 'inside': return `<div class="inside"><b>Inside:</b> ${body(c, ctx)}</div>`;
    case 'warn': return `<div class="warn"><b>${inline(n.arg)}</b> ${body(c, ctx)}</div>`;
    case 'insight': return `<div class="insight"><b>${inline(n.arg)}</b> ${body(c, ctx)}</div>`;
    case 'checks': return `<div class="checks">${n.items.map(i => `<span>${inline(i)}</span>`).join('')}</div>`;
    case 'buy': return `<div class="buy"><b>Where to buy:</b> ${body(c, ctx)}</div>`;
    case 'promo': {
      if (ctx.noAds) return '';
      if (ctx.app) return UNTOX_PLACEMENTS ? untoxPromo(c, ctx) : '';
      if (ctx.sponsor) return sponsorBox('promo', n, c, ctx);
      if (ctx.partner === false) return '';
      const { rest: afterButton, label, url } = splitButton(c);
      const href = url || ctx.partner1 || 'https://notoxchef.com';
      const { rest, ad } = splitBanner(afterButton, href);
      const mark = ad
        ? `<div class="mark"><img src="assets/notoxchef-logo.png" alt="NOTOXCHEF" width="${LOGO.width}" height="${LOGO.height}" loading="lazy" decoding="async"><small>Official partner of Lifeuntox</small></div>`
        : `<div class="mark">NOTOXCHEF<small>Official partner</small></div>`;
      return `<div class="promo${ad ? ' has-ad' : ''}${THEME.cls}">\n${THEME.decor}${ad ? ad + '\n' : ''}${mark}\n${renderNodes(rest, ctx)}\n` +
        `<a class="btn btn-solid" href="${escAttr(href)}" rel="noopener">${inline(label || 'Shop NOTOXCHEF')}</a>\n</div>`;
    }
    case 'cta': {
      if (ctx.noAds) return '';
      if (ctx.app) return UNTOX_PLACEMENTS ? untoxCta(n, c, ctx) : '';
      if (ctx.sponsor) return sponsorBox('cta', n, c, ctx);
      if (ctx.partner === false) return '';
      const { rest: afterButton, label, url } = splitButton(c);
      const href = url || ctx.partner2 || 'https://notoxchef.com';
      const { rest, ad } = splitBanner(afterButton, href);
      return `<div class="cta${ad ? ' has-ad' : ''}${THEME.cls}">\n${THEME.decor}${ad ? ad + '\n' : ''}${n.arg ? `<h3>${inline(n.arg)}</h3>\n` : ''}${renderNodes(rest, ctx)}\n` +
        `<a class="btn" href="${escAttr(href)}" rel="noopener">${inline(label || 'Shop NOTOXCHEF cookware')}</a>\n` +
        `<small>Lifeuntox earns a commission on partner sales. It never changes what we recommend.</small>\n</div>`;
    }
    case 'table':
    case 'protocol': return renderNodes(c, ctx);
    default: return `<div class="${escAttr(n.name)}">${n.arg ? `<b>${inline(n.arg)}</b> ` : ''}${body(c, ctx)}</div>`;
  }
}

const textOf = html => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

// Renders a guide body. Returns the HTML before and after the gate, the gate
// title, the sequence of top-level blocks (for check-guide), and a word count.
// Live launch numbers kept in config.js so one edit updates every guide.
const fillTokens = md => md.replace(/\{\{UNTOX_SPOTS\}\}/g, UNTOX.spotsLeft);

function renderArticle(md, fm = {}) {
  affSet = affiliates.urlSet(); affCount = 0;
  const nodes = parseBlocks(fillTokens(md).split(/\r?\n/));
  const gi = nodes.findIndex(n => n.type === 'gate');
  // placements: untox → both blocks advertise our own Untox app (always shown; the sponsor switch does not apply).
  const app = String(fm.placements || '').toLowerCase() === 'untox';
  // sponsor: Brand → both blocks advertise the product the user named for this guide, in the Christmas boxes.
  const sponsor = !app && fm.sponsor ? String(fm.sponsor) : '';
  // placements: none → no advertiser on this guide: both blocks stay in the Markdown (check-guide needs them) but never render.
  const noAds = String(fm.placements || '').toLowerCase() === 'none';
  const ctx = { lastH2: null, partner: PARTNER_PLACEMENTS, app, sponsor, noAds, sponsorNote: fm.sponsor_note, sponsorPalette: String(fm.sponsor_palette || '').toLowerCase(), partner1: fm.partner_product_1, partner2: fm.partner_product_2 };
  const pre = renderNodes(gi < 0 ? nodes : nodes.slice(0, gi), ctx);
  const post = gi < 0 ? '' : renderNodes(nodes.slice(gi + 1), ctx);
  const text = textOf(pre + ' ' + post);
  return {
    pre, post, nodes, app, sponsor,
    affiliateLinks: affCount,
    hasGate: gi >= 0,
    gateTitle: gi >= 0 ? nodes[gi].title : '',
    text,
    words: text ? text.split(' ').length : 0
  };
}

module.exports = { renderArticle, parseBlocks, inline, esc, escAttr, textOf, fillTokens };
