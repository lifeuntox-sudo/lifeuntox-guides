# Lifeuntox guide library

The free guide library at guides.lifeuntox.com: a directory of 3D book covers with search, topic filters, sort and pagination, and one article page per guide with an email gate. Static HTML on Netlify, Netlify Functions for anything that touches an API key, Beehiiv as the only database.

## Quick start

```bash
cp .env.example .env      # fill in the keys
npm run build             # renders site/
npm run dev               # http://localhost:8888 with live rebuild + local functions
```

Run `npm install` once: the only dependency is `@netlify/blobs`, used by the phone opt-in function. Node 22.12 or newer.

## Publishing a guide

```bash
npm run new-guide -- "The Tap Water Filter Guide" --code WATER --cat Water --tags "hormones, pregnancy, kids"
#   → content/tap-water-filter-guide.md scaffolded, entry added to guides.json
#   tags = health and life topics beyond the category; required, searchable, never shown
#   write the guide in content/tap-water-filter-guide.md
npm run check -- tap-water-filter-guide     # lint against the design system
npm run cover -- tap-water-filter-guide     # 3 cover options via Kie.ai, -1 is selected
npm run build                               # render + full-text index
git push                                    # Netlify builds and deploys
```

The design system every guide follows, plus the Markdown block syntax, lives in [CLAUDE.md](CLAUDE.md).

`new-guide` fills the frontmatter, scaffolds every canonical block with `<!-- TODO -->` notes, and reuses the guides.json entry if the slug already has a placeholder card (its read count and excerpt are kept). `check` prints FAIL lines (blocking: exit code 1) and WARN lines (judgement calls) with line numbers; it also HEAD-requests every link and validates the built HTML with the W3C validator. Use `--no-net` offline and `--all` for every guide.

## Guide Studio (/studio)

The team web app at **guides.lifeuntox.com/studio** does the same loop in a browser, for anyone on the team: sign in with the shared password, fill in the new-guide form (title, comment word, category, tags, who the CTA boxes advertise, notes, an optional PDF), and the AI writes the guide in the design system with web research. Then edit with a live preview and the check results, ask the AI to revise or fix the FAIL lines, research the best product for each recommendation and save affiliate links to the library, generate or upload the cover and box ads, and press Publish. Publish is refused while any check fails or any link is dead; otherwise it commits the guide to GitHub and Netlify puts it live in 2 to 4 minutes. "Edit a live guide" opens a published guide the same way.

Locally: add `STUDIO_PASSWORD` (and `ANTHROPIC_API_KEY` for the AI) to `.env`, run `npm run dev`, open http://localhost:8888/studio/. Without `GITHUB_TOKEN`, Publish writes the guide into the working copy instead of committing.

**Security.** Keys never reach the browser: every API key is read only inside `netlify/functions/` and the edge function, errors from Kie.ai, GitHub or Claude are reported as "failed (status N)" without their body, and every build fails if a secret value or a key pattern appears under `site/` (`leakScan` in `scripts/lib/studio-build.js`). Every studio endpoint needs the signed cookie, plus `x-studio: 1` and a same-site Origin for changes; sign-in allows 5 tries per 15 minutes per IP. Guide Markdown from the AI, PDFs or pasted text cannot put script on the live site: the renderer shows raw HTML as plain text, check-guide FAILs it along with unsafe URLs and malformed frontmatter, and Publish re-runs the checks on the server and writes only the guide's own files. The AI has quotas (30 calls an hour per sign-in, 60 an hour for the team). To sign everyone out, change `STUDIO_SECRET`. Use a fine-grained GitHub token for this repo only, Contents read/write, with an expiry, and set a monthly spend limit on the Anthropic workspace and a cap on Kie.ai credits. Run `npm run build` then `npm run test:security` after any studio change; the full list of rules is in PROJECT_CONTEXT.md.

## Layout

| Path | What it is |
|---|---|
| `site/` | What Netlify publishes. `index.html` and `guide-*.html` are built (gitignored). `assets/` is source. |
| `templates/index.html` | The directory page. All search/filter/sort/pagination logic is in its inline script. `{{GUIDES}}` is injected at build. |
| `templates/guide.html` | The article page. Header, gate, phone opt-in, share row, more-guides footer. |
| `content/<slug>.md` | One guide: YAML frontmatter + body using `:::` blocks. |
| `guides.json` | Directory data, one object per guide, in display order. `text` is written by build-index. |
| `scripts/build.js` | Renders everything: guide pages, then the full-text index, then the directory. |
| `scripts/build-index.js` | Fills each guide's `text` from its built page for full-text search and snippets. |
| `scripts/new-guide.js` | Scaffolds a guide in the canonical section order. |
| `scripts/make-cover.js` | Generates three cover options with Kie.ai and sets `cover`. |
| `scripts/make-banner.js`, `banners/<campaign>.json` | Generates the partner banner ads (wide for the promo card, cta for the closing block, square for the newsletter) with Kie.ai from a campaign spec, at exact sizes, as JPEGs in `site/assets/banners/` (tracked). |
| `scripts/lib/images.js`, `jpeg.js` | At build, derive a full-size JPEG (header, Open Graph) and a 600px JPEG (grid) from each cover PNG. Gitignored; rebuilt on Netlify. |
| `nav.json` | Header and footer content, copied from the live Beehiiv site. Rendered into both pages at build by `scripts/lib/nav.js` with `templates/nav.css`. |
| `scripts/check-guide.js` | Lint: readability grade, banned words, structure, links, and unsafe HTML or URLs (script, iframe, event attributes, javascript:). |
| `scripts/test-security.js` | `npm run test:security`: the Guide Studio security tests (leak scan, 401/403 on every endpoint, injection, publish allowlist, uploads, AI errors and quota). |
| `scripts/test-mcp.js` | `npm run test:mcp`: the MCP connector tests (off without a token, 401 without the exact bearer token, the protocol, the guide loop with the studio rules still enforced, repo commits on the agent's branch, refused paths and secrets, no leaks). |
| `scripts/dev.js` | Local static server with rebuild-on-change and `/.netlify/functions/*` routed to the function handlers. |
| `netlify/functions/subscribe.mjs` | The email gate, the directory strip and the footer box post here. `{email, slug}` subscribes via Beehiiv API v2 (`utm_source=guides`, `utm_campaign=<slug>`); `{email, check:true}` answers whether the address is an active subscriber ("Already a subscriber?"). Rate limited: 10 requests per minute per IP. |
| `netlify/functions/phone-save.mjs` | Saves an opted-in phone number to Beehiiv custom fields (`phone`, `sms_consent`) with a server-side E.164 check. One number per subscriber: a number already held by another email is refused. Rate limited: 5 requests per minute per IP. |
| `netlify/functions/lib/phones.js` | The phone → email index in Netlify Blobs (store `phones`) that answers "who holds this number?", which the Beehiiv API cannot. Derived from Beehiiv; rebuild with `npm run phone-index`. Falls back to a local JSON file under `.netlify/` in `npm run dev`. |
| `netlify/functions/lib/beehiiv.js` | Shared helper: API call, JSON responses, same-origin check. Not a function itself. |
| `site/studio/` | The Guide Studio UI (`index.html`, `studio.js`, `studio.css`). `assets.json` is written by the build (gitignored). |
| `netlify/functions/studio-*.mjs`, `lib/studio.js`, `lib/studio-render.js` | Guide Studio: sign-in, drafts, preview + checks, images (Kie.ai and uploads), link library and link checks, publish (GitHub commit), `studio-quota` (AI calls per sign-in). Drafts live in Netlify Blobs store `studio` (`.studio-data/` locally). |
| `netlify/edge-functions/studio-ai.js`, `lib/design-system.js` | The studio's AI (draft, revise, product research) on the Claude API. The prompt file is generated from CLAUDE.md by the build. |
| `netlify/functions/studio-mcp.mjs`, `lib/studio-mcp-repo.js` | The MCP connector at `/studio/mcp` for the team's Grok Bot: every studio action as a tool, plus read and commit access to the repo. Setup and the two code modes: `docs/grok-mcp-connector.md`. |
| `affiliates.json` | The affiliate link library. Links listed here render `rel="sponsored"` with a disclosure line; check-guide fails unlisted affiliate links. |
| `mockup/` | The original hand-built mockup, kept for reference. Safe to delete once the built pages are approved. |
| `PROMPT.md` | The original brief and setup steps this repo was built from. |
| `DECISIONS.md` | Every call made without asking during the build, per stage. |

## Environment

| Variable | Used by |
|---|---|
| `BEEHIIV_API_KEY`, `BEEHIIV_PUB_ID` | `netlify/functions/subscribe.mjs` and `phone-save.mjs` |
| `BEEHIIV_AUTOMATION_IDS` | Comma-separated Beehiiv automation ids (`aut_…`) that every new subscriber from the site is enrolled in. Subscribers created through the API never fire Beehiiv's "signup" trigger, so each listed automation must carry the **Add by API** trigger (published, not just drafted) or Beehiiv ignores it. Currently the six onboarding automations (Day 3 survey nudge, Day 7 Facebook invite, Day 10 SMS ask, Day 14 check-in, 30-day testimonial, anniversaries). Not the Instagram lead-magnet welcome: site signups already get the publication welcome email, and that automation talks about DMs. |
| `BEEHIIV_FORM_ACTION` (optional) | An https URL to post gate emails to instead of the subscribe function. Leave empty to use the function. |
| `BEEHIIV_PHONE_FIELD`, `BEEHIIV_SMS_CONSENT_FIELD` (optional) | Custom field names phone-save writes to. Defaults `phone`, `sms_consent`. |
| `KIE_API_KEY` | `scripts/make-cover.js`, `scripts/make-banner.js` |
| `SITE_URL` (optional) | Canonical / Open Graph / JSON-LD URLs. Netlify's own `URL` is used when unset. |
| `STUDIO_PASSWORD`, `STUDIO_SECRET` (optional) | Guide Studio sign-in (one shared team password; the secret signs the cookie, derived from the password when unset). |
| `ANTHROPIC_API_KEY` | Guide Studio AI (`netlify/edge-functions/studio-ai.js`). |
| `GITHUB_TOKEN`, `GITHUB_REPO`, `STUDIO_BRANCH` (optional) | Guide Studio publish: fine-grained token with Contents read/write on this repo; repo defaults to `lifeuntox-sudo/lifeuntox-guides`, branch to `main`. |
| `STUDIO_MCP_TOKEN`, `STUDIO_MCP_CODE_BRANCH` (optional) | MCP connector for the Grok Bot. The token (32+ random characters) is the bearer secret; unset, the connector answers 404. The code branch is where the agent's code commits land: default `grok-agent` (a person merges it), `main` to deploy them at once. |

Set the same variables in Netlify → Site configuration → Environment variables. On Netlify the site needs `BEEHIIV_API_KEY`, `BEEHIIV_PUB_ID`, `BEEHIIV_AUTOMATION_IDS` and `SITE_URL`; the Guide Studio adds `STUDIO_PASSWORD`, `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` and `KIE_API_KEY` (it generates covers on the server).

## Hosting and DNS

- Netlify site: `lifeuntox-guides` (team `lifeuntox`), https://lifeuntox-guides.netlify.app. Admin: https://app.netlify.com/projects/lifeuntox-guides
- Every push to `main` on GitHub (`lifeuntox-sudo/lifeuntox-guides`) triggers `npm run build` and a deploy, once the repository is linked under Site configuration → Build & deploy → Continuous deployment.
- Custom domain `guides.lifeuntox.com`: add it under Domain management, then create this DNS record at your DNS provider:

| Type | Name | Value |
|---|---|---|
| CNAME | `guides` | `lifeuntox-guides.netlify.app` |

Netlify issues the HTTPS certificate automatically once the record resolves (usually within an hour). Until then the site is reachable at the netlify.app address.

## How a page is built

1. `content/<slug>.md` is parsed: frontmatter → page data, body → HTML via `scripts/lib/markdown.js` (a small purpose-built renderer for the `:::` blocks; no dependency).
2. The body is split at `:::gate`. While `GATE_COVERS_ALL` in `scripts/lib/config.js` is true (the current setting), the whole body sits inside the blurred, gated wrapper and the email form comes straight after the header. When it is false, everything before `:::gate` is visible and only the rest is gated.
3. `templates/guide.html` placeholders are filled: title, deck, topic, updated date, read time (words ÷ 220), cover (3D CSS book until a cover image exists), Open Graph and Twitter meta, Article JSON-LD, the four "More free guides", the Beehiiv form action.
4. `build-index.js` extracts the article text from the built page (minus the gate form chrome) into `guides.json` → `text`.
5. `templates/index.html` gets `guides.json` injected as the `GUIDES` array, plus a `page` flag per guide so cards only link to pages that exist.

Frontmatter is the source of truth for a guide's editorial fields and is synced into `guides.json` on each build. `reads` and `text` live only in `guides.json`.

## Covers

```bash
npm run cover -- <slug>                       # 3 options at 2K, resized to 1200×1600
npm run cover -- <slug> --note "less shadow, warmer green"
npm run cover -- <slug> --dry-run             # print the prompt only
```

The prompt is built from the guide's frontmatter (`title`, `sub`, `badge`, `cover_subject`, optional `cover_note`) and the brand cover brief: a photoreal 3D hardback, turned about 15° left, white studio background, Lifeuntox wordmark (sent as a reference image), title in bold geometric sans, subtitle, one photographic subject, leaf-green badge sticker. Two reference images go with every request: the wordmark, and `templates/cover-reference.png`, the approved house-style cover that new covers must match. To change the house style, replace that file. Output goes to `site/assets/covers/<slug>-1.png`, `-2.png`, `-3.png`; `cover` is set to `-1` in both the frontmatter and `guides.json`. Change it to `-2` or `-3` to swap, then `npm run build`. Each 2K image costs 18 Kie.ai credits.

## Public data feed

`npm run build` copies `guides.json` into `site/`, so the directory data is available at https://guides.lifeuntox.com/guides.json with `Access-Control-Allow-Origin: *` and a five-minute cache (set in `site/_headers`). Each object carries `slug, code, title, sub, desc, cat, added, reads, cover, color, badge, keywords, tags` and, once the guide page exists, `text`. Build the page URL as `https://guides.lifeuntox.com/guide-<slug>.html`; `cover` is the PNG path, and `<cover minus .png>.jpg` / `-600.jpg` are the lighter JPEG versions.

## Embeds

`beehiiv/free-guides-block.html` is the self-contained "Free guides" block for the lifeuntox.com homepage (a Beehiiv custom HTML section). It fetches `/guides.json`, shows the four newest guides with covers, and links to the library. It is the source of truth for the block: paste the whole file into Beehiiv whenever it changes. It starts with `<base target="_top">` so links navigate the page, not Beehiiv's srcdoc iframe.

## Partner ads

`npm run banner -- thaw-max` reads `banners/thaw-max.json` (product, prices, offer lines, a reference photo URL) and asks Kie.ai for two options of each square ad (1200×1200): `promo` for the `:::promo` card and `cta` for the `:::cta` block, each with its own headline. A guide shows one with a line holding only `![alt](assets/banners/thaw-max-promo-1.jpg)` inside the block; the page shows the square first at full width, then the copy, and links the image to the block's button URL. In the promo card the mark under the ad is the NOTOXCHEF logo (`site/assets/notoxchef-logo.png`). `wide` (21:9) is still available for email headers. Prices live in the images and in the placement copy, so a price change means a regenerate plus two sentences per guide. `PARTNER_PLACEMENTS` in `scripts/lib/config.js` switches every placement (lockup, promo, CTA) on or off.

## Security

- **Rate limits:** `subscribe` 10/min per IP, `phone-save` 5/min per IP, enforced in the function (`lib/ratelimit.js`, state in Netlify Blobs) and also declared as Netlify edge rules in each function's config. Over the limit returns 429 with Retry-After and the page shows its "try again in a moment" message. The Free plan allows two edge rules, which is why the subscriber check lives inside `subscribe`.
- **Headers** (generated into `site/_headers` by the build from `templates/_headers`): a Content Security Policy that allows scripts only from this site plus the exact sha256 hashes of our own inline scripts, styles from this site and Google Fonts, images from this site, connections to this site only, no framing (`frame-ancestors 'none'`), no plugins, forms only to this site; plus `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`. Netlify adds HSTS and forces HTTPS.
- **Functions:** JSON bodies capped at 4 KB, every field validated server-side (email shape and length, E.164 phone, +1 area/exchange rules), same-origin check on browser requests, generic error codes with no stack traces, `Cache-Control: no-store` on responses. The Beehiiv key never leaves the server.
- **Honeypot:** every form carries a hidden `website` field. If a bot fills it, the function answers "ok" and does nothing.
- **Secrets:** `.env` is gitignored; keys live only in Netlify's environment (marked secret).
- Dependencies: one (`@netlify/blobs`), `npm audit` clean.

## URLs

Guide pages are served at `/guide-<slug>` with no extension (Netlify serves `guide-<slug>.html` there); `site/_redirects` (generated by the build from `templates/_redirects`, one explicit line per guide because Netlify only allows a splat at the end of a path) sends the `.html` addresses and `/index.html` to the clean forms with a 301. Canonical, Open Graph, JSON-LD, directory cards, share links and the Beehiiv embed all use the clean form. `npm run dev` resolves clean URLs the same way.

## Gate behaviour

The article unlocks when any of these is true: the visitor unlocked before on this device (`localStorage`), the URL carries `?s=1` (use this on every newsletter and DM link), or the visitor submits the gate form. "Already a subscriber?" switches the form to a check against Beehiiv and unlocks only for an active subscription. The form unlocks immediately and posts the email in the background to `/.netlify/functions/subscribe`, which creates the subscriber through the Beehiiv API (double opt-in follows the publication setting). Then the optional phone step (occasional marketing texts, opt-in) appears and posts to `/.netlify/functions/phone-save`.

Why a function and not the Beehiiv embed: Beehiiv's current subscribe forms render inside an iframe with a bot challenge, so there is no form action URL a static page can post to. The API key stays on the server; the browser only ever talks to the site's own functions.
