# Handover: Lifeuntox Guide Studio

Rewritten 2026-12-09 at the end of the third session (security hardening). Read PROJECT_CONTEXT.md first (its "Security" section holds the user's nine rules), then PROGRESS.md (82%, 14 items; not comparable with the earlier 81% of 13).

## State of the repo
- The shared checkout stays on `main` (last commit `bcc26d2`) with all studio work **uncommitted in the working tree**. Never switch branches, stash or reset it: other sessions use it.
- The same work is committed on the local branch **`guide-studio`**, made without switching: copy `.git/index` to a temporary file, set `GIT_INDEX_FILE` to it, `git add` the studio files, `git write-tree`, `git commit-tree <tree> -p <parent>`, then `git branch -f guide-studio <sha>`. First commit `99d272b` (the studio), second commit on top of it (security). **Not pushed.** Ask the user before pushing or opening the PR.
- New this session: `netlify/functions/studio-quota.mjs`, `scripts/test-security.js` (`npm run test:security`). Changed: `scripts/lib/check.js` (injection and frontmatter lint), `scripts/lib/markdown.js` (CRLF; raw HTML escaped, unsafe URLs → `#`), `scripts/lib/studio-build.js` (leak scan), `templates/_headers` (studio CSP), `templates/index.html` (two `esc()`), `scripts/dev.js` (127.0.0.1), every studio function, the edge function, `site/studio/` (sandbox, data-URL images, PNG uploads), docs.

## Verified this session
- `npm run test:security`: 90 passed, 0 failed (list in PROGRESS.md item 14). It leaves `.studio-data/` empty.
- `npm run build` + `node scripts/check-guide.js --all --no-net`: every guide page, `_redirects` and the check output identical to the baseline; `index.html` differs only by the two escapes; `_headers` by the `/studio/*` block.
- An independent security review (separate agent, read-only) found 7 issues; 6 fixed and tested, 1 documented (see PROGRESS.md item 14).

## Not verified, and why
- The signed-in studio in a real browser, including the fully sandboxed preview (`sandbox=""`, opaque origin) showing pending images as data URLs and published assets via `<base href="/">` under the studio CSP: `.env` has no `STUDIO_PASSWORD`, and adding a launch config was refused earlier. Check this first.
- A real Claude call, a real Kie cover, Netlify Blobs (login limit, ETag quota updates), the edge function's long stream on Netlify, a real GitHub commit.

## Gotchas
- CLAUDE.md edits are refused by the permission check. Proposed text (now with a Security bullet) is in `CLAUDE-studio-section.md`, for the user to approve.
- CRLF files: `scripts/lib/markdown.js`, `templates/guide.html`, and several studio files (`studio-links.mjs`, `studio-publish.mjs`, `site/studio/studio.js`, `lib/studio.js`). Use the Edit tool, or normalise line endings in a script. Python/JS string escaping in heredocs mangled `\b` and `\/` twice this session: prefer the Edit tool for regex-heavy edits.
- `localhost:8888` now binds to 127.0.0.1 only.
- Uploads are PNG only, 4.3 MB at full size (Netlify's 6 MB request limit, base64 included); the browser converts any image to PNG first.
- The user should set a monthly spend limit on the Anthropic workspace, keep Kie.ai credits capped, and use a fine-grained GitHub token (this repo, Contents read/write, with an expiry).

## Next steps, in order
1. User: approve `CLAUDE-studio-section.md`, add `STUDIO_PASSWORD` and `ANTHROPIC_API_KEY` to `.env`.
2. Drive the studio in the browser at http://localhost:8888/studio/ (sign in, AI draft, preview with a pending image, fix FAILs, products, library link, images, local publish; then remove the test guide).
3. Ask the user, then push `guide-studio` and open the PR. On the Netlify deploy preview: set the env vars and `STUDIO_BRANCH` to a throwaway branch, publish a test guide, check the commit, build, directory search (code, tags/category, body words), the login limit and the quota; delete the test guide.
