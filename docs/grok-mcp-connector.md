# Guide Studio MCP connector (for the team's Grok Bot)

The connector lets a Grok Bot work the Guide Studio and the site's repo: write, edit, check, publish and remove guides, manage the affiliate link library, start cover and photo generation, and read and change the site's code.

- **URL:** `https://guides.lifeuntox.com/studio/mcp`
- **Transport:** Streamable HTTP (Grok Bot's "Remote HTTPS" type)
- **Sign-in:** the HTTP header `Authorization: Bearer <STUDIO_MCP_TOKEN>`

The code is `netlify/functions/studio-mcp.mjs` and `netlify/functions/lib/studio-mcp-repo.js`. Tests: `npm run build`, then `npm run test:mcp`.

## Set it up (once)

1. **Make the token.** Run this and copy the line it prints. Treat it like a password: it is never typed into a chat.

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

2. **Netlify** → the guides site → Site configuration → Environment variables. Add:

   | Variable | Value |
   |---|---|
   | `STUDIO_MCP_TOKEN` | the token from step 1 |
   | `STUDIO_MCP_CODE_BRANCH` | leave unset for the safe default (`grok-agent`), or `main` for direct access (see "Code changes") |

   `STUDIO_PASSWORD` and `GITHUB_TOKEN` are already there for the studio. Then **Deploys → Trigger deploy**, so the functions pick the variables up.

3. **Grok Bot** (desktop app) → **Connect apps** → **Add a custom connector**:
   - **Name:** Lifeuntox Guide Studio
   - **Type:** Remote HTTPS
   - **Server URL:** `https://guides.lifeuntox.com/studio/mcp`
   - **HTTP headers:** name `Authorization`, value `Bearer ` followed by the token (one space between them)
   - Leave the OAuth Client ID empty. Choose **Add plugin**.

4. **Try it.** Ask the Bot: "Use the Lifeuntox Guide Studio connector: call studio_info and list the live guides."

For an agent built on the xAI API instead of the Grok Bot app, pass the same URL as a remote MCP tool: `{"type": "mcp", "server_url": "https://guides.lifeuntox.com/studio/mcp", "server_label": "lifeuntox-studio", "authorization": "<the token>"}`. The API puts `authorization` in the Authorization header itself; if the server answers 401, send it as `"Bearer <the token>"`.

## What the Bot can do

| Area | Tools | Goes live? |
|---|---|---|
| Read | `studio_info`, `get_design_system`, `list_guides`, `read_live_guide`, `get_draft`, `check_draft`, `list_links`, `activity_log` | no |
| Drafts | `create_draft`, `open_live_guide`, `save_draft` (overwrite), `edit_draft`, `set_advertiser`, `delete_draft` | no: drafts are private to the studio |
| Publish | `publish_draft`, `delete_live_guide` | **yes**, on the public site in 2 to 4 minutes |
| Link library | `add_link`, `remove_link`, `check_links` | with the next publish |
| Images | `image_action` (covers, box ads, photos on Kie.ai; choose or discard an option) | when the guide is published |
| Code | `repo_status`, `repo_list_files`, `repo_read_file`, `repo_write_files`, `repo_edit_file` | see below |

Everything a signed-in team member can do in the studio, the Bot can do, and the studio's rules still hold: a guide with a FAIL line or a dead link is never published, publishing writes only the guide's own files, and raw HTML or script in a guide is refused.

The Bot cannot see pictures through this connector. It can start cover options, but a person should look at them in the studio before one is chosen.

Limits on the Bot: 600 requests per 10 minutes, 30 image-generation calls a day, 3 live-guide removals a day.

## Code changes: two modes

- **Default (`STUDIO_MCP_CODE_BRANCH` unset).** The Bot's code commits land on the `grok-agent` branch. Nothing changes on the live site until a person opens the review link (`repo_status` returns it), reads the diff and merges it into `main`. Guides still publish straight to the live site, as they do from the studio.
- **Direct (`STUDIO_MCP_CODE_BRANCH=main`).** Every code commit deploys to the live site in 2 to 4 minutes, with nobody in between.

Why the default is not direct: the site's functions hold the API keys (Beehiiv, GitHub, Claude, Kie.ai). An agent that reads web pages and documents can be steered by text planted in them. In direct mode a steered agent could ship a function that sends those keys somewhere, or break the email gate, and it would be live before anyone looked. In the default mode the same mistake waits on a branch.

### Before the first merge: keep the keys out of deploy previews

A pull request from `grok-agent` makes Netlify build a deploy preview. The preview runs the branch's build script and its functions, and while the pull request stays open every new commit from the Bot rebuilds it, unread. If the previews can see the site's keys, the branch is not really waiting for review. Do one of these once, in Netlify:

- **Scope the secrets to production.** Site configuration → Environment variables → each of `BEEHIIV_API_KEY`, `GITHUB_TOKEN`, `ANTHROPIC_API_KEY`, `KIE_API_KEY`, `STUDIO_PASSWORD`, `STUDIO_SECRET`, `STUDIO_MCP_TOKEN` → "Different value for each deploy context" → a value for Production only.
- **Or turn Deploy Previews off** (Site configuration → Build & deploy → Deploy Previews → None) and keep branch deploys on the production branch only.

Then the routine for a merge: open the review link from `repo_status` (it shows the diff, it does not open a pull request), read all of it, starting with any file marked `read_carefully` (`netlify.toml`, `package.json`, `scripts/`, `netlify/`), and merge only then.

### Never, in either mode

The connector never writes env files, `.git`, anything under `.github/`, `CLAUDE.md`, `.claude/`, `.vscode/`, `.mcp.json` or `.gitattributes` (they steer other tools or the review itself, so a person changes them), or a file, file name or commit message that holds a secret value or anything shaped like an API key. It never force-pushes or deletes a branch, and it reads only the live branch and its own code branch.

## Turning it off

- **Cut the Bot off now:** delete or change `STUDIO_MCP_TOKEN` in Netlify and redeploy. Without the variable the URL answers 404 to everyone.
- **See what it did:** ask the Bot for `activity_log`, read the function log in Netlify (Logs → Functions → studio-mcp: every change is a line starting `mcp change:`, and the Bot cannot touch that log), or read the commit history on GitHub (code commits say "Committed by the Grok agent"; guide commits say "from the Guide Studio").
- **Undo a commit:** revert it on GitHub. Netlify redeploys.

Grok Bot shows an approval card before actions it judges consequential. The connector marks publishing, deleting and code commits as destructive so those cards appear; an "Ask first" rule in the Bot's Custom Rules ("Ask first before publishing or deleting with the Lifeuntox Guide Studio connector") makes it certain.
