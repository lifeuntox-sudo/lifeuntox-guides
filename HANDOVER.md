# Handover: Lifeuntox Guide Studio

Rewritten 2026-12-09 at the end of the third session (security hardening). Read PROJECT_CONTEXT.md first (its "Security" section holds the user's nine rules), then PROGRESS.md (86%, 14 items; not comparable with the earlier 81% of 13).

## State of the repo
- The shared checkout stays on `main` (last commit `bcc26d2`) with all studio work **uncommitted in the working tree**. Never switch branches, stash or reset it: other sessions use it.
- The same work is committed on the local branch **`guide-studio`**, made without switching: copy `.git/index` to a temporary file, set `GIT_INDEX_FILE` to it, `git add` the studio files, `git write-tree`, `git commit-tree <tree> -p <parent>`, then `git branch -f guide-studio <sha>`. First commit `99d272b` (the studio), then security, browser-test fixes and docs on top. **Pushed; PR https://github.com/lifeuntox-sudo/lifeuntox-guides/pull/1 is open** (the user opened it: the `gh` account untox-dotcom is not a collaborator, so `gh pr create` fails). Netlify's deploy-preview checks pass.
- New this session: `netlify/functions/studio-quota.mjs`, `scripts/test-security.js` (`npm run test:security`). Changed: `scripts/lib/check.js` (injection and frontmatter lint), `scripts/lib/markdown.js` (CRLF; raw HTML escaped, unsafe URLs → `#`), `scripts/lib/studio-build.js` (leak scan), `templates/_headers` (studio CSP), `templates/index.html` (two `esc()`), `scripts/dev.js` (127.0.0.1), every studio function, the edge function, `site/studio/` (sandbox, data-URL images, PNG uploads), docs.

## Verified this session
- `npm run test:security`: 90 passed, 0 failed (list in PROGRESS.md item 14). It leaves `.studio-data/` empty.
- `npm run build` + `node scripts/check-guide.js --all --no-net`: every guide page, `_redirects` and the check output identical to the baseline; `index.html` differs only by the two escapes; `_headers` by the `/studio/*` block.
- An independent security review (separate agent, read-only) found 7 issues; 6 fixed and tested, 1 documented (see PROGRESS.md item 14).

## Not verified, and why
- Signed-in studio in the browser: done locally (PROGRESS item 10). Still open: a real AI draft, uploads through the file picker, and the preview on Netlify (images load there through `<base href="/">`; on localhost Chrome's Private Network Access rule blocks them, so the studio inlines them as data: URLs).
- `.env` now holds the user's `STUDIO_PASSWORD` and a random `STUDIO_SECRET` (local only; the user still sets both in Netlify).
- A real Claude call, a real Kie cover, Netlify Blobs (login limit, ETag quota updates), the edge function's long stream on Netlify, a real GitHub commit.

## Gotchas
- CLAUDE.md edits are refused by the permission check. Proposed text (now with a Security bullet) is in `CLAUDE-studio-section.md`, for the user to approve.
- CRLF files: `scripts/lib/markdown.js`, `templates/guide.html`, and several studio files (`studio-links.mjs`, `studio-publish.mjs`, `site/studio/studio.js`, `lib/studio.js`). Use the Edit tool, or normalise line endings in a script. Python/JS string escaping in heredocs mangled `\b` and `\/` twice this session: prefer the Edit tool for regex-heavy edits.
- `localhost:8888` now binds to 127.0.0.1 only.
- Uploads are PNG only, 4.3 MB at full size (Netlify's 6 MB request limit, base64 included); the browser converts any image to PNG first.
- The user should set a monthly spend limit on the Anthropic workspace, keep Kie.ai credits capped, and use a fine-grained GitHub token (this repo, Contents read/write, with an expiry).

## Next steps, in order
1. User: approve `CLAUDE-studio-section.md`, add `ANTHROPIC_API_KEY` to `.env` (the password is already there), and set the Netlify env vars, including a random `STUDIO_SECRET`.
2. With an API key: an AI draft and product research at http://localhost:8888/studio/, then a local publish (writes the working copy; remove the test guide after).
3. On the PR's Netlify deploy preview: set the env vars and `STUDIO_BRANCH` to a throwaway branch, publish a test guide, check the commit, build, directory search (code, tags/category, body words), the login limit and the quota; delete the test guide.
