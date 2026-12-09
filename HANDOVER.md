# Handover: Lifeuntox Guide Studio

Rewritten 2026-12-09 from the working tree at the end of the second session. Read PROJECT_CONTEXT.md first, then PROGRESS.md (81%).

## State of the repo
Branch `main`, last commit `bcc26d2`. All studio work is uncommitted in the working tree (the task: commit on a branch, PR, ask before pushing).

Modified: `.gitignore`, `.env.example`, `README.md`, `netlify.toml`, `scripts/build.js`, `scripts/check-guide.js`, `scripts/dev.js`, `scripts/lib/images.js`, `scripts/lib/markdown.js` (CRLF; adds `placements: none`), `scripts/make-banner.js`, `scripts/make-cover.js`, `scripts/new-guide.js`, `templates/_headers`, `templates/guide.html`.
New: `affiliates.json`, `scripts/lib/{affiliates,check,kie,scaffold,studio-build}.js`, `netlify/functions/lib/{studio,studio-render}.js`, `netlify/functions/studio-{login,drafts,preview,image,links,publish}.mjs`, `netlify/edge-functions/studio-ai.js`, `netlify/edge-functions/lib/design-system.js` (generated, committed), `site/studio/{index.html,studio.js,studio.css}`, `CLAUDE-studio-section.md` (proposed CLAUDE.md text), these three docs.

## Verified this session
- `npm run build` and `node scripts/check-guide.js --all --no-net`: every built page, `_redirects` and the check output identical to the baseline taken at the start; `_headers` differs only by the new `/studio/*` block.
- Node harnesses over the real function modules (scripts in the session scratchpad, not in the repo): sign-in and CSRF, drafts, preview + checks, image upload/choose/serve, link library → `rel="sponsored"`, publish with a stubbed GitHub API, the AI edge function with a stubbed Claude API (see PROGRESS.md for each result).
- `npm run dev` → `/studio/` shows the sign-in page with no console errors ("STUDIO_PASSWORD is not set" because .env has none).

## Not verified, and why
- Signed-in UI in the browser: `.env` has no `STUDIO_PASSWORD`; adding a test launch config was refused by the permission check.
- Real Claude API call: no `ANTHROPIC_API_KEY` in `.env`.
- Kie.ai cover generation from the studio: not run (spends credits); it reuses `scripts/lib/kie.js`, which the CLI uses.
- Netlify: Blobs, the edge function's long-running stream (Netlify edge functions allow 50 ms CPU but long I/O waits; drafting makes non-streaming Claude calls of a few minutes), function bundle size with `included_files`, a real GitHub commit.

## Gotchas
- CLAUDE.md edits are refused by the auto-mode permission check. The proposed section is in `CLAUDE-studio-section.md`; apply it (user approval), delete that file, rebuild.
- `scripts/lib/markdown.js` and `templates/guide.html` are CRLF: use the Edit tool.
- Node prints a MODULE_TYPELESS warning when dev.js imports the edge function (ESM in a CommonJS package). Harmless.
- Publish keeps `draft.images` after a commit so the preview works until the deploy finishes; a later re-publish uploads them again (same blob).
- The publish wait loop compares the page before and after; it gives up after 10 minutes with a note.

## Next steps, in order
1. User: approve the CLAUDE.md text (or apply it by hand), add `STUDIO_PASSWORD` and `ANTHROPIC_API_KEY` to `.env`.
2. Drive the studio in the browser at http://localhost:8888/studio/: sign in, create a guide with AI, fix FAILs, research products, add a library link, upload/generate a cover and ads, publish locally (writes the working copy; then remove the test guide).
3. Commit on branch `guide-studio` (made without switching the shared checkout), push after the user says yes, open a PR. Netlify deploy preview: set the env vars, set `STUDIO_BRANCH` to a throwaway branch, publish a test guide, confirm the commit, the build and directory search (code, tags/category, body words), then delete the test guide.
