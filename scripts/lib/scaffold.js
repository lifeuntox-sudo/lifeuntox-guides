'use strict';
// The guide scaffold: frontmatter + every canonical block with TODO notes.
// Shared by scripts/new-guide.js and the studio.
const { quoteIfNeeded } = require('./frontmatter');

// The categories the site started with. The list is open: the AI picks one of the existing
// categories, or names a new one (Supplements, Sleep) when the guide's subject fits none of them.
// A new category becomes a new topic button on the guides page by itself.
const CATS = ['Water', 'Kitchen', 'Home', 'Personal care', 'Family', 'Food'];

// The categories in use: the base six plus every cat in guides.json, with how many guides use each.
function categories(guides) {
  const count = new Map(CATS.map(c => [c, 0]));
  for (const g of guides || []) {
    const c = cleanCat(g && g.cat);
    if (!c || catProblem(c)) continue;
    const known = [...count.keys()].find(k => k.toLowerCase() === c.toLowerCase()) || c;
    count.set(known, (count.get(known) || 0) + 1);
  }
  return [...count].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
const cleanCat = c => String(c == null ? '' : c).trim().replace(/\s+/g, ' ');
// A category's format: 1 to 3 words of letters (or &), first word capitalised, 24 characters at most.
// Returns what is wrong, or '' when it is fine.
function catProblem(cat) {
  const c = cleanCat(cat);
  if (!c) return 'is empty';
  if (c.length > 24) return 'is longer than 24 characters';
  if (!/^[A-Za-z]+(?: (?:&|[A-Za-z]+)){0,2}$/.test(c)) return 'must be 1 to 3 words of letters (and &)';
  if (!/^[A-Z]/.test(c)) return 'must start with a capital letter';
  return '';
}
// The tags in use across guides.json, most used first: the AI reuses their wording.
function commonTags(guides, max = 120) {
  const count = new Map();
  for (const g of guides || []) for (const t of (Array.isArray(g && g.tags) ? g.tags : [])) {
    const k = String(t).trim().toLowerCase();
    if (k && k.length <= 40) count.set(k, (count.get(k) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([t]) => t);
}
// The spelling of a known category that matches cat case-insensitively, or null.
function knownCat(cat, known) {
  const c = cleanCat(cat).toLowerCase();
  const list = (known || CATS).map(k => (typeof k === 'string' ? k : k.name));
  return list.find(k => k.toLowerCase() === c) || null;
}

function slugify(title) {
  return String(title).toLowerCase().replace(/^the\s+/, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function frontmatter(g, subject) {
  const kw = (g.keywords && g.keywords.length ? g.keywords : []).map(quoteIfNeeded).join(', ');
  const tg = (g.tags && g.tags.length ? g.tags : []).map(quoteIfNeeded).join(', ');
  return `---
slug: ${g.slug}
code: ${g.code}            # comment word, searchable, never displayed
title: ${quoteIfNeeded(g.title)}
sub: ${quoteIfNeeded(g.sub)}
cat: ${g.cat ? quoteIfNeeded(g.cat) : '""'}                # the AI picks it: an existing category (Food, Water, Kitchen, Home, Personal care, Family…) or a new one when none fits
added: ${g.added}
reads: ${g.reads || 0}
badge: ${quoteIfNeeded(g.badge || '')}
color: "${g.color}"         # placeholder book colour until a cover exists
cover: ""                # set by make-cover
cover_subject: ${quoteIfNeeded(subject)}   # the one photographic subject on the cover
keywords: [${kw}]
tags: [${tg}]   # REQUIRED: 3+ health and life topics the guide touches beyond its category (sleep, menopause, pregnancy, gut health, kids, pets…). Searchable, never displayed.
desc: ${quoteIfNeeded(g.desc)}
partner_product_1: https://notoxchef.com/    # placement 1 link: a specific product, not the homepage
partner_product_2: https://notoxchef.com/    # placement 2 link: a specific product, not the homepage
---
`;
}

function body(g) {
  return `
:::inside
<!-- TODO: one sentence, in numbers, of what the reader gets. -->
5 brands we checked ourselves, where to buy each one, and a 4-step test for anything not on this list.
:::

<!-- TODO INTRO: the problem in 3 to 5 short paragraphs, ending by naming the fix. Open with why it matters. -->
## The problem, in one plain sentence

Why this matters, in one sentence. Then the problem, plainly, with a specific number.

The second paragraph explains how the industry got here.

The third paragraph names the fix: the one thing the reader can look for.

:::warn The one thing to look for
<!-- TODO: the exact words to look for or avoid, then what to do about it. -->
If the label does not say "the exact words", assume the worst. Look for the exact words on the front of the pack, then do this.
:::

:::promo
<!-- TODO: one bridge sentence (this guide's problem → cookware), one sentence on what NOTOXCHEF sells and the standard it meets, then a specific product link. -->
<!-- Square ad beside the text: a line holding only "![alt](assets/banners/<campaign>-promo-1.jpg)" (npm run banner -- <campaign>). Copy must sell: picture the problem, agitate it, present the fix, name the price and the guarantee, one clear call. -->
Bridge sentence that connects this problem to the pan it is cooked in. NOTOXCHEF sells cookware with no PFAS coatings, tested to the Lifeuntox Standard.

[See the 10-inch skillet](https://notoxchef.com/)
:::

<!-- TODO FIRST VALUE: the first 2 items of the list, or the first full section, before the gate. -->
## The 5 brands

### 1. First brand
:::checks Verified attribute | Verified attribute | Verified attribute
Why this brand matters, then what we verified, with a number.

:::buy
Store names, and a link to [the brand's own page](https://example.com/).
:::

### 2. Second brand
:::checks Verified attribute | Verified attribute | Verified attribute
Why this brand matters, then what we verified, with a number.

:::buy
Store names, and a link to [the brand's own page](https://example.com/).
:::

:::gate Get the other 3 brands, free

### 3. Third brand
:::checks Verified attribute | Verified attribute | Verified attribute
Why this brand matters, then what we verified, with a number.

:::buy
Store names, and a link to [the brand's own page](https://example.com/).
:::

### 4. Fourth brand
:::checks Verified attribute | Verified attribute | Verified attribute
Why this brand matters, then what we verified, with a number.

:::buy
Store names, and a link to [the brand's own page](https://example.com/).
:::

### 5. Fifth brand
:::checks Verified attribute | Verified attribute | Verified attribute
Why this brand matters, then what we verified, with a number.

:::buy
Store names, and a link to [the brand's own page](https://example.com/).
:::

## Quick reference: where to shop

:::table
| Store | Clean brands available |
|---|---|
| Store one | Brand, Brand |
| Store two | Brand |
| Online direct | Brand, Brand |
:::

## How to check any brand yourself

:::protocol
Shopping somewhere that stocks none of these? Use this 4-step test this week.

1. **Look for the exact words on the pack.** What it means if they are missing.
2. **Check for a third-party stamp.** Which stamps count.
3. **Read the brand's website.** What an open company says, and what silence means.
4. **Test it at home.** One thing the reader can observe.
:::

:::cta You just chose better ${g.cat.toLowerCase() === 'food' ? 'food' : 'products'}. Cook with a better pan.
<!-- TODO: two sentences on the product and why it passes the Lifeuntox Standard. A real offer or code only if one exists. -->
<!-- Square ad beside the copy: a line holding only "![alt](assets/banners/<campaign>-cta-1.jpg)". Stronger than the promo: the quiet truth, the third way, the price that ends, the risk reversal, then the call. -->
Two sentences on the product and the standard it meets.

[See the 10-inch skillet](https://notoxchef.com/)
:::

## Sources

1. [Add source] Regulatory guidance (.gov) behind the main claim.
2. [Add source] Peer-reviewed study behind the main number.
`;
}

module.exports = { CATS, categories, commonTags, catProblem, knownCat, cleanCat, slugify, frontmatter, body };
