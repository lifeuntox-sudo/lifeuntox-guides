# Lifeuntox guide library

This repo builds guides.lifeuntox.com: a static guide library (directory page + one article page per guide) rendered by `npm run build` from `templates/`, `content/*.md` and `guides.json`, published on Netlify. Plain HTML, CSS and Node scripts only. No framework, no bundler, no dependencies.

Every guide written in this repo follows the design system below. `scripts/new-guide.js` scaffolds it, `scripts/check-guide.js` enforces the starred items.

---

## THE LIFEUNTOX GUIDE DESIGN SYSTEM

Version 2.0, September 2026. Supersedes the June 2026 docx system. Applies to every guide page on guides.lifeuntox.com.

### 1. Brand

- Name: Lifeuntox (never LifeUntox or Life Untox). Company: Lifeuntox LLC. Year: 2026.
- Tagline: "Your trusted source for non-toxic living".
- Voice: The Lifeuntox Team. Never a named founder, never first-person singular.
- Partner: NOTOXCHEF, our official non-toxic cookware partner. Every guide carries the partner pill in the header and two NOTOXCHEF placements.
- Support: support@lifeuntox.com. Community: The Untox Club, https://www.facebook.com/groups/theuntoxclub.

### 2. Design tokens (already in the CSS; do not change)

Colours: ink #1a1a1a, ink-soft #5f5f5c, ink-mute #8d8a80, forest #1a4a1a, moss #2d5a2d, leaf #7cb342, paper #faf8f3, paper-2 #f5f2ea, line #e2ded1, gold #a8871c, red #8b2c2c.

Colour roles: forest for headings and primary buttons; leaf for confirmations and highlights; red only for genuine warnings; **gold is reserved for commercial content** (partner promo card border, final CTA accent, partner pill hover), so a reader can tell editorial from commercial at a glance. Make that one CSS change in Stage 1: switch the promo card's left border and the closing CTA's button from forest/leaf to gold. Nothing else changes.

Type: League Spartan for everything (300 body, 500 subheads, 600 headings, 800 cover titles). JetBrains Mono nowhere on the page (comment codes are never displayed). Body 18px desktop / 17px mobile, line-height 1.6, measure 680px. H2 26px, H3 20px.

### 3. Article anatomy (canonical order)

Every guide is built from these blocks, in this order. `new-guide` scaffolds them; `check-guide` enforces them.

```
HEADER            cover (3D book, left), H1 title, subtitle, meta line
                  (topic · updated date · read time · By The Lifeuntox Team),
                  partner pill: "Lifeuntox is an official partner of NOTOXCHEF"
:::inside         one-sentence contents box: what the reader gets, in numbers
INTRO             the problem, 3–5 short paragraphs, ends by naming the fix
:::warn           the one thing to look for / avoid (red box)
:::promo          NOTOXCHEF placement 1 (gold card)
FIRST VALUE       the first 2 items of the list, or the first full section
:::gate           email gate; everything after is blurred for cold traffic
REST OF VALUE     remaining items or sections
:::table          quick-reference table where the content has one
:::protocol       "How to check any brand yourself" / action steps, numbered
:::cta            NOTOXCHEF placement 2 (gold, larger)
## Sources        numbered list, every claim above links to one of these
FOOTER            disclosure, education-not-advice line
MORE GUIDES       four related guides, auto-picked by topic
```

Length: 1,200–2,500 words of body copy. Read time is computed at build (words ÷ 220).

Gate position rule: the gate sits after roughly 30% of the value, never before the reader has received something usable. For a list guide that means after item 2. For a protocol guide, after the first full step.

### 4. Components and when to use them

| Block | Use for | Never for |
|---|---|---|
| `:::inside` | The contents-in-numbers box at the top | Selling |
| `:::insight Title` | A finding that changes how the reader sees the topic (soft yellow) | Repeating the intro |
| `:::warn Title` | Something to avoid or check, with the exact words to look for (red) | Fear without a fix |
| `:::checks A \| B \| C` | Verified attributes under a brand/product heading | Marketing claims |
| `:::buy` | Where to buy a listed brand | Affiliate copy |
| `:::promo` | NOTOXCHEF placement 1 | Any other product |
| `:::table` (markdown table) | Quick-reference: store × brand, product × attribute | Long prose |
| `:::protocol` (numbered list) | Steps the reader can do this week | Vague advice |
| `:::cta` | NOTOXCHEF placement 2 | — |

Maximum three coloured blocks per screen. If a page is a wall of boxes, cut boxes.

### 5. Partner placements (the two-placement rule)

Exactly two NOTOXCHEF placements per guide, plus the header pill.

Placement 1, `:::promo`, after the first value block. Moderate. Structure:
- One bridge sentence that connects the guide's problem to cookware honestly (chicken → the pan it is cooked in; water → the kettle; produce → the board).
- One sentence on what NOTOXCHEF sells and the standard it meets.
- A specific product link, not the homepage. Link text names the product: "See the 10-inch skillet".

Placement 2, `:::cta`, at the end. Stronger. Structure:
- Recap line tying the guide's result to the product ("You just chose better chicken. Cook it in a better pan.").
- Two sentences on the product and why it passes the Lifeuntox Standard.
- Real offer or code if one exists. Never invent a sale, never invent urgency.
- Specific product link.
- One-line disclosure: "Lifeuntox earns a commission on partner sales. It never changes what we recommend."

Do not write "who this is for / who this is not for" sections. Do not use fire emojis or ALL-CAPS headers in CTAs. Passion comes from the bridge sentence, not from formatting.

### 6. Editorial voice

Passionate but professional. We are on the reader's side, and we say plainly when an industry puts profit ahead of health. Controlled outrage at the system, warmth toward the reader, and always a fix.

Readability: a 10-year-old can follow it. Target Flesch-Kincaid grade 5–7; `check-guide` warns above 7 and fails above 9. Short sentences. Define every technical term the first time it appears, in the same sentence. One idea per paragraph, four sentences maximum.

Always:
- "We" for the brand, "you" for the reader. Active voice.
- Specific numbers ("108 square feet per bird", not "lots of space").
- Named sources, linked inline, listed under Sources. Only .gov, .edu, peer-reviewed journals, regulatory records, or the brand's own published standards. Never invent a citation or a URL; write `[Add source]` and `check-guide` will flag it.
- Open each section with a sentence that says why it matters.
- End every guide with something the reader can do this week.

Never:
- Em dashes. Use a comma, a full stop, or a colon. `check-guide` fails on any em dash outside code.
- First-person singular. Corporate jargon (leverage, optimise, synergy). Hedging (might, perhaps, could be). Exclamation marks. Staccato fragments for effect. Forced negation ("not uncommon").
- Fear without efficacy. Every warning is followed by what to do.
- Medical claims a reviewer would veto. Guides are education, not advice.
- Displaying the comment code. It is searchable metadata only.

### 7. Frontmatter

```yaml
---
slug: clean-meat-directory
code: CHICKEN            # comment word, searchable, never displayed
title: The Clean Meat Directory
sub: 10 safe chicken brands to buy today
cat: Food                # an existing category (Food, Water, Kitchen, Home, Personal care, Family…) or a new one; see "Categories" below
added: 2026-09-11
reads: 0
badge: 10 verified brands
color: "#1a4a1a"         # placeholder book colour until a cover exists
cover: ""                # set by make-cover
keywords: [chicken, meat, poultry, air chilled, chlorine]
desc: One-paragraph excerpt for the card, 25–40 words.
partner_product_1: https://notoxchef.com/...    # placement 1 link
partner_product_2: https://notoxchef.com/...    # placement 2 link
---
```

Slug and file naming: lowercase, hyphens, no dates, e.g. `tap-water-filter-guide`. Page file `guide-<slug>.html`, served at `/guide-<slug>` (no `.html` in any URL). Cover `assets/covers/<slug>-N.png`.

### 8. Quality checklist (`check-guide` automates the starred items)

Brand: logo present; "Lifeuntox" spelled correctly; partner pill present; footer disclosure present.
Editorial: * no em dashes; * grade ≤ 7; * no first-person singular; * no `[Add source]` left; every claim with a number has a linked source; no hedging or exclamation marks.
Structure: * all canonical blocks present in order; * gate after first value; * exactly two NOTOXCHEF placements; * word count 1,200–2,500; sources list non-empty.
Technical: * every link resolves (HEAD request); OG image set; * no console errors; * HTML validates; page renders on a 375px viewport with nothing overflowing.

---

## Repo notes (how the design system is implemented here)

### Layout

```
site/                 what Netlify publishes (built HTML is gitignored; assets are tracked)
templates/index.html  directory page; {{GUIDES}} is replaced with guides.json at build
nav.json              header + footer content, copied from the live Beehiiv site (source of truth)
templates/nav.css     header + footer styles, measured from lifeuntox.com; injected as {{NAV_CSS}}
scripts/lib/nav.js    renders {{HEADER}} and {{FOOTER}} from nav.json
templates/guide.html  article page; {{PLACEHOLDERS}} filled from frontmatter + rendered body
content/<slug>.md     one guide: frontmatter + body in the ::: block syntax above
guides.json           the directory data (one object per guide, display order)
scripts/build.js      renders site/ (guides → build-index → index)
scripts/build-index.js fills each guide's `text` (full-text search) from its built page
scripts/lib/images.js + jpeg.js  derive <cover>.jpg and <cover>-600.jpg from each cover PNG at build (gitignored)
scripts/new-guide.js  scaffold a guide      npm run new-guide -- "Title" --code WORD --cat Topic
scripts/make-cover.js Kie.ai covers         npm run cover -- <slug>
scripts/make-banner.js Kie.ai partner banners   npm run banner -- <campaign>   (spec in banners/<campaign>.json → site/assets/banners/<campaign>-<format>-<n>.jpg)
scripts/make-packshots.py real product photo comparison cards   python scripts/make-packshots.py images/packshots/<slug>.json   (photos in images/products/<key>.src)
banners/<campaign>.json  one partner campaign: product, prices, offer lines, reference photo URLs (current: thaw-max)
templates/cover-reference.png  the approved house-style cover; make-cover sends it as a reference on every run
scripts/check-guide.js lint                 npm run check -- <slug>
site/assets/partner-notoxchef.png  the NOTOXCHEF × Lifeuntox lockup shown in every guide header (replaces the text pill)
scripts/dev.js        local preview with functions   npm run dev  → http://localhost:8888
netlify/functions/    subscribe.mjs (gate, directory strip and footer box post here → Beehiiv API v2 with automation_ids from BEEHIIV_AUTOMATION_IDS; {check:true} = "Already a subscriber?")
                      phone-save.mjs (Beehiiv custom fields, E.164 check, one number per subscriber via Netlify Blobs)
                      lib/beehiiv.js (shared helper, not a function)
```

### Markdown conventions the renderer expects

- Blocks open with `:::name` (optionally `:::name Title`) on their own line and close with `:::`. `:::checks A | B | C` and `:::gate Title` are single lines with no closer.
- `:::gate Title` sets the gate heading ("Get the other 8 brands, free"). Everything after it is behind the gate.
- In `:::promo` and `:::cta`, a final standalone line `[Button text](https://notoxchef.com/product)` becomes the button. If omitted, the button links to `partner_product_1` / `partner_product_2` from the frontmatter.
- `:::table` wraps a normal Markdown pipe table. `:::protocol` wraps a paragraph plus a numbered list.
- A list directly under `## Sources` gets the sources styling automatically.
- Inline: `**bold**`, `*em*`, `[text](url)`. External links get `rel="noopener"` automatically. No raw inline HTML; a line starting with a tag is passed through as a raw block.
- `&` is escaped for you: write `Bell & Evans`.
- A line holding only `![alt text](assets/banners/thaw-max-wide-1.jpg)` is an image. Inside `:::promo` or `:::cta` it is the banner ad: rendered full-bleed at the top of the card, linked to the block's button URL, with width/height read from the file. The promo takes the `wide` banner, the CTA the `cta` banner. `check-guide` fails if the file is missing under `site/`.

### Required frontmatter field beyond section 7: `tags`

`tags: [sleep, menopause, gut health]`: three or more health and life topics the guide touches that are not its product category. They feed the directory search (a reader typing "sleep" finds every guide tagged sleep, whatever its category) and pick the "More free guides" (shared tags first). Never displayed. `new-guide` scaffolds the field, `check-guide` fails when it is empty.

### Categories are open, and the AI picks them (since 2026-12-09, the user's direction)

`cat` is the one topic a guide sits under; each category is a topic button on the guides page, built from guides.json, so a new category gets its button with no other change. The six we started with (Food, Water, Kitchen, Home, Personal care, Family) are the base list; `scaffold.categories()` adds every category in guides.json, with counts.

- **In the Guide Studio, nobody picks the category or tags.** The New guide form has no Category or Tags fields; the scaffold leaves both empty and the AI fills them when it writes the draft, from the categories and tags in use (`studio-drafts` GET returns them; `taxonomyNote` and `CATEGORY_RULES` in `studio-ai.js`). It picks an existing category whenever the guide fits one, and creates a new one (Supplements, Sleep) only when the main subject fits none and more guides on it are likely; never a synonym, plural or narrower version of an existing one. Tags: 3 to 8 lowercase topics beyond the category, reusing existing tag wording. A "Start blank" draft FAILs the check until "Fix FAIL lines with AI" (or a person) fills them.
- **Format** (`catProblem` in `scripts/lib/scaffold.js`, enforced by `check-guide`): 1 to 3 words of letters (and `&`), first letter capital, 24 characters at most. A category that matches an existing one in another case FAILs ("food" → "Food"). A new category gets a WARN saying it becomes a new topic button. `npm run new-guide` accepts a new category the same way.

### Optional frontmatter fields (beyond section 7)

| Field | Purpose | Default |
|---|---|---|
| `deck` | The longer subtitle under the H1 | `sub` |
| `updated` | Date shown as "Updated" and as `dateModified` | `added` |
| `related` | Four slugs for "More free guides" | same topic by reads, then most-read |
| `disclosure` | The fine-print line at the end of the article | standard education-not-advice line |
| `cover_subject` | The one photographic subject make-cover puts on the cover ("a raw free-range whole chicken on a wooden board") | a generic subject for the topic |
| `cover_note` | Extra direction for make-cover ("less shadow, warmer green") | none |
| `sponsor` | A brand name (e.g. `Glassmark Goods`): both `:::promo` and `:::cta` advertise that brand's product (links from `partner_product_1/2`) in the Christmas boxes, with the brand's name as the mark and "Exclusive offer for Lifeuntox readers" under it (`sponsor_note` overrides it). Shown even while `PARTNER_PLACEMENTS` is false, because the user named the product for that guide. In both boxes the baubles hang from the ad's bottom edge so they never cover the ad's headline (the CTA heading is padded clear of them). First box after the first point of value, as for Untox guides | none |
| `sponsor_palette` | Card colour for a sponsor guide's boxes, matched to its ad images: `evergreen` (option 10), `crimson` (deep cranberry, for red/cream/gold ads) `frost` (midnight navy, for snowy blue-and-white ads with navy lettering) or `ice` (steel-blue card, silver frame and button, for pale icy-blue ads with steel-blue lettering and silver baubles) | evergreen |
| `placements` | `untox`: both `:::promo` and `:::cta` advertise our own Untox app instead of NOTOXCHEF, in the Untox house style below. Shown even while `PARTNER_PLACEMENTS` is false, because it is not a sponsor | NOTOXCHEF |

### Untox app placements: the house style (standing rule since 2026-11-20)

Every call to action for the Untox app on this site uses one look, chosen from ten mockups (`mockup/cta-options.html`, option 8 with option 6's calendar tile). Never style an Untox box another way; change it in one place for every guide.

- **Look:** a white card inside a teal-to-lime gradient frame (Untox teal `#147967`, lime `#d1ef84`, sampled from the app banner), 24px corners, a gradient pill flag on the top edge, rounded gradient button with an arrow, app typeface Plus Jakarta Sans (loaded only on pages with Untox boxes). It deliberately looks like an app ad, not part of the cream editorial page.
- **Where:** the first box (`:::promo`) goes after the first point of value (the first item or section after the warning), before the gate; the second box (`:::cta`) at the end, before Sources. `check-guide` counts the gate's value from the warning box for these guides and warns when the promo comes straight after the warning.
- **First box (`:::promo`):** flag (`UNTOX.promoFlag`), an optional banner image across the top inside the frame (a line holding only `![alt](assets/banners/...)`; wide images are fine here), then the date tile on the left (lime month band, big day, short note: currently the founding close date) and the copy and button on the right; on phones the tile sits above the copy.
- **Second box (`:::cta`):** flag (`UNTOX.ctaFlag`), the square banner at the top inside the frame, the headline (`:::cta Headline`), the copy, exactly two lime chips (`:::checks {{UNTOX_SPOTS}} of 1,000 spots left | Closes Tue, Dec 1 · 7 am PST`: spots left and the close date, nothing else), the button, then the fine print from `UNTOX.note`.
- **One place to change it:** `UNTOX` in `scripts/lib/config.js` holds the date tile, the two flag labels, the default link (https://untox.app/founding), the fine print and `spotsLeft`, which replaces `{{UNTOX_SPOTS}}` wherever a guide writes it. Update `spotsLeft` from untox.app/founding before every rebuild during the launch. The date tile drops off by itself the day after its date. Markup: `untoxPromo` / `untoxCta` in `scripts/lib/markdown.js`. CSS: the `.untox` block in `templates/guide.html`.
- **What the copy sells (the user's standing direction, 2026-11-27):** the best healthy alternative within the reader's budget, found without hours of research. Say it is an iPhone app we have been building for months, that this is a private founding beta and the reader is invited in early, before the public price, and that it is iPhone only. Tie the early access to the guide's own topic. Never sell it as "grading your grocery list" and never mention family features. Never mention prices in either box (no $37, no subscription, no price comparison); write times as PST. Urgency comes only from the real close date and the real spots left. Untox does not show prices yet, so the budget claim is that swaps are similar products in the same aisles, plus the included budget guide; never claim it filters by price. "Lifetime" links to https://untox.app/terms.
- **Copy** follows the placement copy standard above (two-line paragraphs, sells, no invented urgency). Launch facts come from the live founding page (untox.app/founding).

### In-article photos

A line holding only an image, outside `:::promo` and `:::cta`, renders as a full-width photo in the article column (`<figure class="fig">`). Generate them with `npm run image -- <slug>` from a spec in `images/<slug>.json` (Kie.ai, 1200 px wide JPEGs in `site/assets/guides/`). Brand names, logos and real packaging are allowed in these photos (the user's direction, 2026-12-09; before that they had to be unbranded). The Guide Studio makes the same photos. The AI plans them (a photo plan: kind, alt text, where each goes) and picks the kind itself: `photo` (Kie.ai generates it from a subject and shape) for scenes, ideas and products with no packaging; `product` (one real front-of-pack photo of a product the guide recommends); `card` ("Usual pick / Cleaner swap") for each swap pair the guide names. The planner has 8 web searches to find each product's official page and gets the Products tab research. For product and card slots the server fetches the photo itself (action `fetch` in `studio-image.mjs`, `netlify/functions/lib/product-image.js`, within 9 s, each source in its own share of the time: the direct image link (read as a page when it answers with HTML); the product page's JSON-LD Product image, og:image or twitter:image; for a `/products/<handle>` page that fails (403, no image, not an image), the store's Shopify product data `/products/<handle>.js`, images only, never its prices; up to 2 other retailer pages per product (`alt_pages`, which the planner fills with Target, Walmart, Ulta, Whole Foods or Instacart pages and the slot shows as "other retailer pages"; Costco and Aldi dropped); then Open Food Facts and Open Beauty Facts matched on brand (beauty words such as sunscreen, SPF or soap put Open Beauty Facts first; when the whole name finds nothing, the brand alone is searched; a 503 or 429 is retried once after a second). The error names every source it tried. https only, private addresses and private redirect hops refused on every path, 2 MB HTML (cut there, the head comes first) / 8 MB image caps, honest User-Agent (a 403 means the next source, never a way round it), magic bytes checked: JPEG, PNG, WebP, GIF or AVIF, which many shop CDNs send), the browser decodes it on a canvas, and the server composes the card (`packshot.compose`, or `packshot.single` for one product, same look as `make-packshots.py`). Each slot makes one option per click ("Generate again" / "Get again" adds another and keeps the earlier ones); "Generate all" starts every slot that has no image and no option yet. Product photos and cards still need the person's tick that each photo shows the front of the right product before Use this. When a product cannot be fetched (Costco and Aldi, or no page found), the slot says why: add the page or an image link to the slot, or upload the photo by hand in the Real photo and Product comparison card sections.

**Real product photos (packshots), since 2026-11-27 at the user's request.** Guides that name brands (first: `9-for-9-budget-swap-sheet`) show the real packages instead: each brand's or retailer's own front-of-pack photo is saved as `images/products/<key>.src`, and `python scripts/make-packshots.py images/packshots/<slug>.json` composes "Usual pick / Cleaner swap" cards (one per swap, plus a grid hero) into `site/assets/guides/<slug>-<name>-1.jpg` in League Spartan (`images/fonts/`, OFL). Needs Pillow. Check every photo is the front of the right product before composing (retailer galleries mix in nutrition panels and other products); `crop` in the spec trims stray strips, `stack: true` stacks wide packs. Products with no packaging (a store rotisserie chicken) keep an unbranded Kie.ai photo. The guide's disclosure says the photos are the brands' own packaging, shown for comparison, with no endorsement. Costco and Aldi block automated downloads; Whole Foods product pages, brand sites, Instacart store pages and Open Food Facts work.

### Guide Studio Products tab: library links are settled (the user's direction, 2026-12-09)

"Research products" (task `products` in `netlify/edge-functions/studio-ai.js`) never re-checks a product the guide already links through our link library. Before any AI call the server loads the library itself (studio-links GET with the caller's cookie; a library or list the browser sends is ignored) and scans the guide (`netlify/edge-functions/lib/library-links.js`, same matching as `site/studio/linkmatch.js`): a body link that is a library affiliate link, or the library product page it stands for, is **settled**. Links in Sources, citations (.gov, .edu, journals), our own sites and the `:::promo` / `:::cta` ads are not products to research. The prompt lists settled products as "keep, do not research, do not propose a swap"; after the reply the code drops any AI row about a settled product and adds the server's own row (`verdict: keep`, `settled: true`), shown as "Library link: kept" with no swap. When every product link is settled, no AI call is made and no quota is spent ("Every product in this guide already uses a library link; nothing to research"). Web searches scale with the products left to research: 25 when nothing is settled, else 3 per open product link plus 4, from 6 to 25. Products named without any link are only found by the AI, so a guide whose links are all settled is not researched for unlinked mentions. A bare HTTP 502 or 504 from the AI endpoint means the hosting answered for a function that gave no response; the studio says so in a plain sentence and never retries on its own (a retry could spend quota twice).

### Data precedence

For a guide with a content file, its frontmatter is the source of truth for the editorial fields (`code, title, sub, cat, added, badge, color, cover, keywords, tags, desc`) and build copies them into guides.json. `reads` and `text` live only in guides.json (never edit `text` by hand; build-index writes it). Guides listed in guides.json without a content file still appear as cards on the directory page, linking nowhere until their page exists.

### Header and footer

Both pages get their header and footer from `nav.json` at build time (`{{HEADER}}`, `{{FOOTER}}`, `{{NAV_CSS}}`). The content and styling copy the live Beehiiv site, lifeuntox.com, so moving between the two feels like one site. When the Beehiiv header or footer changes, update `nav.json` (and `templates/nav.css` if the look changed) and rebuild. Never the other way round. The item with `"current": true` gets `aria-current="page"`. Links to other hosts get `rel="noopener"`; nothing gets `target="_blank"`.

### Email gate switch

`EMAIL_GATE` in `scripts/lib/config.js` is currently **true** (switched off on 2026-11-27, back on 2026-12-07, both at the user's request): the guide is blurred until the reader subscribes (the whole guide, see "What the gate covers" below; only the part after `:::gate` when `GATE_COVERS_ALL` is false). When false, every guide renders already unlocked (`<body class="unlocked">`, the content without `aria-hidden`), so the full text shows with no blur and no email form; the gate markup stays in the page, hidden by the `.unlocked` rules, so the page script, the phone step and the disclosure line keep working, and guides keep their `:::gate` lines either way (check-guide still requires them). Note: a `npm run dev` started before a config change keeps rebuilding `site/` with the old setting; restart it, or deploy from a fresh build.

### What the gate covers

`GATE_COVERS_ALL` in `scripts/lib/config.js` is currently **true** (set 2026-12-13 at the user's request): the gate covers the whole guide, with no readable preview. The build moves everything written before the `:::gate` line behind the gate as well, so the email form sits straight under the header with the blurred guide behind it, and every guide shows one gate heading, "Unlock the full guide, free" (`FULL_GATE_TITLE` in `scripts/build.js`); the per-guide `:::gate Title` is ignored while it is on. When false, the reader gets everything before `:::gate` first and the gate heading is the guide's own. Guides still keep their `:::gate` line in the canonical position (check-guide requires it, and the gate position rule in section 3 still decides where it goes), so switching back needs no content edits. The full text stays in the page HTML either way, so the directory search and search engines still index it. The Guide Studio preview always shows the guide unlocked.

### Sponsor placements switch

`PARTNER_PLACEMENTS` in `scripts/lib/config.js` is currently **false** (switched off on 2026-09-21 at the user's request; never switch it on, or show NOTOXCHEF anywhere, unless the user says so in so many words). When false, the build leaves out the NOTOXCHEF header lockup, the `:::promo` card and the `:::cta` block on every guide; when true, all of them show, ads included; guides keep their `:::promo` and `:::cta` blocks in Markdown either way (the design system and `check-guide` require them). While it is off, `check-guide` fails if "NOTOXCHEF" appears on a built page; while it is on, it fails if the header lockup is missing.

### Seasonal look for the partner boxes

`PARTNER_THEME` in `scripts/lib/config.js` is currently **'christmas'** (set 2026-12-08 at the user's request, option 10 "Evergreen and gold" of `mockup/christmas-ad-options.html`, renders in `mockup/christmas-renders/`): the NOTOXCHEF `:::promo` and `:::cta` boxes get the class `xmas` (velvet evergreen card, gold foil frame and button, three baubles hanging from the top edge). Layout and copy do not change. The markup is `THEME` in `scripts/lib/markdown.js`, the CSS the "Seasonal: Christmas" block in `templates/guide.html`. It shows only while `PARTNER_PLACEMENTS` is true. Set it back to `''` after the holidays.

**Standing rule for new lead magnets (the user's direction, 2026-12-08):** when the user creates a new lead magnet, they say which product its CTA boxes promote. Use these Christmas boxes (option 10 layout and dressing) for that product's `:::promo` and `:::cta`. Never assume the product: NOTOXCHEF only when the user names it. Recolour each guide's boxes to complement its own CTA images so they never clash: sample the dominant colours of that guide's promo and cta images, then pick the card colour, frame and button so they harmonise with the image (keep the evergreen-and-gold if it already works, otherwise shift the card hue or the metal tone). Check the result in a render next to the image before shipping. Keep the baubles, the full-width square ad first, the mark, copy and button order.

### Untox boxes switch

`UNTOX_PLACEMENTS` in `scripts/lib/config.js` is currently **false** (switched off on 2026-12-07 at the user's request, until they say otherwise): the build leaves out both Untox boxes (`:::promo` and `:::cta`) on every guide with `placements: untox`, so those guides carry no ads at all. The blocks stay in the Markdown (check-guide still requires them). The banner image lines were also deleted from those five guides that day; add them back if the boxes return with banners. Set it to true and rebuild to show the boxes again, and update the close date and spots in `UNTOX` first (the founding close date, Dec 1, has passed).

### Partner ads (square) and the copy standard

Ads are **square, 1:1, 1200×1200**, never wide banners. On every screen size the ad comes first at the full width of the card, and the partner mark (the NOTOXCHEF logo, `site/assets/notoxchef-logo.png`, with "Official partner of Lifeuntox"), the copy and the button sit under it. The current campaign is the **Thaw Max Defrosting Tray** (`banners/thaw-max.json`): $79, compare-at $211, 60-day money-back guarantee, lifetime warranty (the chicken and beef guides). Two more campaigns for the guides that came from the PDF lead magnets: the **Titan Titanium Pan** (`banners/titan-pan.json`, $155 everyday size, compare-at $325; cleaning and pantry guides) and the **Titan Double-Side Titanium Cutting Board** (`banners/titan-board.json`, $169, compare-at $315; bathroom guide), and the **Titan Titanium Saucepan** (`banners/titan-saucepan.json`, $129 for the 7.9-inch, compare-at $257; water guide), both bought through the store's real **UNTOX20** code (20% off, no end date) via `notoxchef.com/discount/UNTOX20?redirect=...`. Each guide uses `<campaign>-promo-1.jpg` in the promo and `<campaign>-cta-1.jpg` in the CTA, and its placement copy quotes the same prices.

**Placement copy must sell.** Write the `:::promo` and `:::cta` text the way the great direct-response copywriters would (Hopkins, Ogilvy, Schwartz, Halbert, Sugarman, Bencivenga, Kennedy): open on a vivid picture of the reader's problem tonight, agitate it with a specific consequence, present the product as the clean way out, give proof (what it is made of, what it passes), state the real price and the real guarantee as risk reversal, and close with one plain call to act now. Emotional, specific, honest: no invented deadlines or stock counts, no exclamation marks, no first person singular, no ALL CAPS. Space the copy out: every paragraph in a placement is two lines at most (about 150 characters; `check-guide` fails above that). The promo is moderate (four short paragraphs); the CTA is stronger (the quiet truth, the third way, the offer, the call). The ad headline in the spec should carry the same idea in six words or fewer. Prices are baked into the images and the copy, so when the store price changes: edit the spec, run `npm run banner -- thaw-max`, pick the options, and update the two price sentences in each guide. Urgency in the banners comes only from the compare-at price ("$79 today. $211 when the sale ends.") and a real code; never add a deadline or a stock count that is not on the product page. **Read prices from the Shopify Admin (the NOTOXCHEF store connector, `price` and `compareAtPrice`), never from `notoxchef.com/products/<handle>.json` fetched from this machine: that endpoint returns the GBP-market numbers for a UK visitor without a currency sign, and the site's readers are in the US.** Check them at the start of every round.

### Guide Studio MCP connector (/studio/mcp, since 2026-12-10)

At the user's request the team's Grok Bot connects to the studio through a remote MCP server: `netlify/functions/studio-mcp.mjs` (Streamable HTTP, stateless JSON-RPC, 25 tools) and `netlify/functions/lib/studio-mcp-repo.js`. Setup, the tool list and how to turn it off: `docs/grok-mcp-connector.md`.

- **Sign-in:** `Authorization: Bearer <STUDIO_MCP_TOKEN>`, its own secret (32+ characters), never the team password. Unset, the endpoint answers 404; changing it cuts the agent off at once. The token is never accepted from the URL or a cookie.
- **Guide tools call the studio's own functions in-process** with a session minted on the server, so every studio rule still applies to the agent: publish is refused while a check FAILs or a link is dead and writes only the guide's own files. A new studio action becomes available to the agent only when a tool is added for it in `TOOLS`.
- **Code tools** (`repo_*`) commit to `STUDIO_MCP_CODE_BRANCH`: default `grok-agent`, which a person reviews and merges; `main` deploys the agent's code at once. Never change that default, and never set it to `main` in code: it is the user's choice, made in Netlify. Refused in both modes: env files, `.git`, `.github/`, this file, `.claude/`, `.vscode/`, `.mcp.json`, `.gitattributes`, any file, file name or commit message holding a secret value or key pattern, force pushes, branch deletion, reading any ref but the live and code branches. A pull request from the code branch builds a Netlify deploy preview that runs the branch: the secrets must be scoped to production (or previews off) before the first merge.
- **Limits and record:** one JSON-RPC message per request (no batches), 600 requests per 10 minutes per IP, 30 image-generation calls and 3 live-guide removals a day, and every change (tool and target, never the content) written to the function log and to an activity log in the studio store (`mcp/audit.json`, tool `activity_log`). Upstream errors are reported by status only.
- Run `npm run build` then `npm run test:mcp` and `npm run test:security` after any change to the connector or to a studio function it calls.

### Rules for working in this repo

- Never commit `.env`. Anything that touches an API key runs in `netlify/functions/`.
- Security headers come from `templates/_headers`; the build hashes every inline script into the CSP, so a new inline `<script>` in a template just works after `npm run build`, but any external script host must be added to `script-src` there. Netlify allows two code-based rate-limit rules on this plan; both are used (subscribe, phone-save).
- Every form must carry the hidden honeypot field `website` and send it with the request; the functions treat a filled honeypot as a bot.
- Do not change the design tokens or the page layout. The mockup's look is canonical.
- Search behaviour on the directory page (typo correction, synonyms, multi-topic OR filters, chips, sticky toolbar, live region, URL state, full-text snippets) lives in `templates/index.html` and must not be altered by a refactor.
- Definition of done for any round: (1) the footer matches the live lifeuntox.com footer (re-copy it into `nav.json` first), (2) every guide URL is clean (`/guide-<slug>`), (3) placement copy meets the standard above, (4) ads are square, (5) the directory search finds each guide by its comment word (`code`), by its tags and category, and by words in its body text; test all three after every content change.
- API-created subscribers never fire Beehiiv's "signup" automation trigger. The subscribe function passes `automation_ids` (env `BEEHIIV_AUTOMATION_IDS`) so they enter the onboarding automations; a new automation that should include site signups needs the **Add by API** trigger published in Beehiiv and its id added to that variable (local .env and Netlify).
- Beehiiv is the only database. The one derived store is the phone → email index in Netlify Blobs (`netlify/functions/lib/phones.js`), which exists only because Beehiiv cannot look a subscriber up by phone; it can be rebuilt from Beehiiv at any time with `npm run phone-index`.
