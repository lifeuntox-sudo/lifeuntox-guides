# Project context: Lifeuntox Guide Studio

Written 2026-12-09. Read this, PROGRESS.md and HANDOVER.md before changing anything. CLAUDE.md stays the source of truth for the design system and the site's standing rules.

## What is being built
The lead magnet creator becomes a web app for the Lifeuntox team at **guides.lifeuntox.com/studio**. Today a guide is made by talking to Claude Code in this repo. The studio does the same loop in a browser:

1. AI drafts the guide from a topic, notes or a PDF, in the design system and voice.
2. AI researches the **best** product for every recommendation in the guide, on merit (not on what is already in the link library), and proposes affiliate links. The user pastes an affiliate link for any product not yet in the library, and it is saved there.
3. Edit with a live preview and the check-guide results.
4. Generate and pick the cover (Kie.ai, house-style reference). CTA box ads are uploaded (sponsor images) or generated from a campaign spec in `banners/`.
5. One-click publish: goes live when check-guide has no FAIL lines.

The approved plan: `C:\Users\Tonya\.claude\plans\shimmering-frolicking-kettle-of-3e34ef53-d3bb-4abb-85f3-584a6ced38ab.md`.

## Decisions made by the user (2026-12-09)
- **Team only**, not SaaS.
- **One shared password** (env `STUDIO_PASSWORD`).
- **Publish goes live** when checks pass (no approval step).
- **Link library**, starting empty. The AI always proposes the best product for each recommendation, even when the library holds a different one; new links are added as they come.
- Scope: AI writes the guide, edit and preview, covers and ad images, one-click publish, affiliate links.

## Architecture decisions (made in this session)
- Same stack as the site: static HTML, plain JS, Netlify Functions. **No new npm dependencies** (CLAUDE.md rule), so the Claude API is called with raw `fetch`, not the Anthropic SDK.
- UI: `site/studio/index.html` + `studio.js` + `studio.css` (external JS, so the CSP needs no new hashes). Preview in a sandboxed `<iframe srcdoc>`.
- Sign-in: HMAC-signed HttpOnly SameSite=Strict cookie, 7 days. Mutating calls need header `x-studio: 1` plus a same-site Origin. Built in `netlify/functions/lib/studio.js`.
- AI calls run in a **Netlify Edge Function** (`netlify/edge-functions/studio-ai.js`, path `/studio/api/ai`, not written yet), because drafting with web research takes minutes and normal functions time out. Plan: send response headers at once, heartbeat every ~10 s, make non-streaming Messages API calls inside, loop on `pause_turn` (at most 5). Model `claude-opus-5-5`, `thinking: {type: "adaptive"}`, `output_config.effort: "high"`, `anthropic-version: 2026-10-21`, web search tool `web_search_20260209`, PDF as a base64 `document` block, and server-side refusal fallbacks (`anthropic-beta: server-side-fallback-2026-07-01`, `fallbacks: "default"`). No `temperature`/`top_p`. The edge function checks the same cookie with WebCrypto (key = `STUDIO_SECRET`, or sha256 hex of `"lux-studio:" + STUDIO_PASSWORD`).
- The system prompt is the design system from CLAUDE.md, generated into `netlify/edge-functions/lib/design-system.js` by the build (and committed so dev works).
- Long work in normal functions is split into short client-driven calls: Kie.ai (start tasks, then poll one task per call), link checks (5 URLs per call), publish (one GitHub blob per call, then one commit call).
- Storage: Netlify Blobs store `studio` (`drafts/<id>.json`, `img/<id>/<name>`, `library/affiliates.json`). Off Netlify, `.studio-data/` (gitignored).
- Publishing commits through the GitHub API (env `GITHUB_TOKEN`, `GITHUB_REPO` default `lifeuntox-sudo/lifeuntox-guides`, `STUDIO_BRANCH` default `main`): `content/<slug>.md`, chosen images, the `guides.json` entry, `affiliates.json`. Netlify then builds. Without a token (local dev) it writes the working copy.
- `site/assets` is 179 MB, too big to bundle into functions. The build will write `site/studio/assets.json` (list of asset paths) and functions check file existence against it.
- Affiliate links: any link whose URL is in `affiliates.json` renders `rel="sponsored nofollow noopener"` and adds a disclosure line under the meta line. Check-guide fails a link that looks like an affiliate link but is not in the library, and fails an affiliate link under Sources.
- New frontmatter value `placements: none` (2026-12-09, second session): a guide with no advertiser keeps its `:::promo` / `:::cta` blocks (check-guide needs them) but they never render, whatever the site switches say. It is the studio's default, so nothing ever falls back to NOTOXCHEF.
- Long AI calls: the edge function streams `{"t":"ping"}` lines every 10 s and makes non-streaming Messages API calls inside (cheap on edge CPU); the UI reads the stream. Kie.ai, link checks and publish are split into short calls the browser drives.
- Advertiser for the CTA boxes is chosen per guide (none, Untox, a named sponsor, NOTOXCHEF only if named), per the standing rules in CLAUDE.md.

## Environment variables the user must set (Netlify, and .env for local)
`STUDIO_PASSWORD`, optional `STUDIO_SECRET`, `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` (fine-grained, Contents read/write on the repo), optional `GITHUB_REPO`, `STUDIO_BRANCH`. `KIE_API_KEY` already exists.
