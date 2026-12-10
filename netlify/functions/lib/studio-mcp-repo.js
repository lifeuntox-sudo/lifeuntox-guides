'use strict';
// Repository access for the Guide Studio MCP connector (netlify/functions/studio-mcp.mjs): list, read
// and commit files in the site's GitHub repo, with the studio's own GITHUB_TOKEN.
//
//   Where code changes land   STUDIO_MCP_CODE_BRANCH (default "grok-agent"). When it names another
//                             branch than the live one (STUDIO_BRANCH, default main), the agent's code
//                             changes wait there for a person to merge. Set it to the live branch
//                             ("main") and every commit deploys at once.
//   Never written             .git, env files, .github/, files that steer other tools or the review
//                             (CLAUDE.md, .claude/, .mcp.json, .vscode/, .gitattributes), a file, path or
//                             commit message that holds the value of a server secret or anything shaped
//                             like an API key, and names Windows cannot check out.
//   Deploy previews           a pull request from the agent's branch makes Netlify build and run that
//                             branch. docs/grok-mcp-connector.md says how to keep the keys out of previews.
//   Never done                force pushes, branch deletion, history rewrites (refs move with force: false).
const path = require('path');
const studio = require('./studio.js');
const { SECRET_VARS, KEY_PATTERNS } = require(path.join(studio.ROOT, 'scripts', 'lib', 'studio-build.js'));

const MAX_FILES = 30;
const MAX_TEXT = 1500 * 1024;          // characters per text file
const MAX_BINARY = 4 * 1024 * 1024;    // decoded bytes per binary file (the request body is capped at 6 MB)
const LIST_CAP = 1500;
// Folders that are almost all images: left out of an unfiltered listing, shown as counts.
const BULKY = ['site/assets/', 'images/', 'mockup/', 'beehiiv/'];

const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/;
const siteBranch = () => studio.BRANCH();
function codeBranch() {
  const b = String(process.env.STUDIO_MCP_CODE_BRANCH || '').trim();
  return BRANCH_RE.test(b) && !b.includes('..') && !b.endsWith('/') ? b : 'grok-agent';
}
// "Live" is judged by STUDIO_BRANCH. If the code branch is main or master while the studio publishes
// somewhere else, commits would deploy while every tool said "not live": refuse until a person fixes it.
function checkSetup() {
  if (!codeIsLive() && /^(main|master)$/i.test(codeBranch())) {
    throw studio.safeError(`STUDIO_MCP_CODE_BRANCH is "${codeBranch()}" but the studio publishes to "${siteBranch()}". A person has to make them match, or choose another code branch, in the server's settings.`, 503);
  }
}
const codeIsLive = () => codeBranch() === siteBranch();

const encPath = p => String(p).split('/').map(encodeURIComponent).join('/');
const needGitHub = () => { if (!studio.hasGitHub()) throw studio.safeError('GITHUB_TOKEN is not set on the server, so the repository tools are off.', 503); };

// → a reason the path is refused, or null when it may be read and written.
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
function badPath(p) {
  if (typeof p !== 'string' || !p || p.length > 300) return 'the path must be 1 to 300 characters';
  if (/[\u0000-\u001f\u007f\\<>:"|?*]/.test(p) || p.startsWith('/') || p.endsWith('/')) return 'use a relative path with forward slashes and no < > : " | ? * characters';
  if (/[^\x20-\x7e]/.test(p)) return 'file names here use plain ASCII characters only';
  const segs = p.split('/');
  if (segs.some(s => !s || s === '.' || s === '..' || s.trim() !== s || s.endsWith('.') || DEVICE.test(s))) return 'empty, "." and ".." path segments, names ending in a dot or space, and Windows device names are not allowed';
  if (segs.some(s => /^\.git$/i.test(s) || /^git~\d/i.test(s))) return '.git is off limits';
  if (segs.some(s => (/^\.env/i.test(s) || /\.env$/i.test(s)) && !/^\.env\.example$/i.test(s))) return 'env files hold secrets and are never read or written here';
  const top = segs[0].toLowerCase();
  if (top === '.github') return 'the .github folder (workflows, actions, code owners) is off limits';
  if (top === '.claude' || top === '.vscode' || top === '.cursor' || (segs.length === 1 && ['.mcp.json', '.gitattributes', '.gitmodules'].includes(top))) return 'files that configure other tools or the code review are a person\'s to change';
  return null;
}
// Readable, but only a person changes it: CLAUDE.md is the standing instructions for the team's coding agent and the studio AI's prompt.
const personOnly = p => (/^claude\.md$/i.test(p) ? 'CLAUDE.md holds the standing rules for this codebase and is a person\'s to change. Propose the change in your reply instead.' : null);
// Files that decide what the build and the server run: a reviewer should read these first.
const SENSITIVE = /^(netlify\.toml|package(-lock)?\.json|scripts\/|netlify\/|templates\/_headers$)/i;

// → what kind of secret the text holds (never the value), or null.
function secretIn(text, env = process.env) {
  for (const k of [...SECRET_VARS, 'STUDIO_MCP_TOKEN']) {
    const v = String(env[k] || '').trim();
    if (v.length >= 8 && text.includes(v)) return `the value of ${k}`;
  }
  for (const [label, re] of KEY_PATTERNS) if (re.test(text)) return label;
  return null;
}

async function refSha(branch) {
  try { return (await studio.gh(`/git/ref/heads/${encPath(branch)}`)).object.sha; }
  catch (e) { if (e.status === 404) return null; throw e; }
}

// The branch reads default to: the agent's branch once it exists (so it sees its own pending edits), else the live one.
async function readBranch(asked) {
  if (asked != null && asked !== '') {
    const b = String(asked);
    if (b !== siteBranch() && b !== codeBranch()) throw studio.safeError(`Only two branches can be read: "${siteBranch()}" (live) and "${codeBranch()}" (the agent's code branch).`);
    return b;
  }
  if (codeIsLive()) return siteBranch();
  return (await refSha(codeBranch())) ? codeBranch() : siteBranch();
}

// The branch code is committed to. Created from the live branch the first time; after that the live
// branch is merged in before each commit (a no-op when nothing is new), so the agent always edits the
// current site and its branch merges back cleanly.
async function ensureCodeBranch() {
  checkSetup();
  const branch = codeBranch(), base = siteBranch();
  if (branch === base) return { branch, created: false };
  if (!(await refSha(branch))) {
    const baseSha = await refSha(base);
    if (!baseSha) throw studio.safeError(`The ${base} branch was not found in the repo.`, 500);
    await studio.gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseSha }) });
    return { branch, created: true };
  }
  try {
    await studio.gh('/merges', { method: 'POST', body: JSON.stringify({ base: branch, head: base, commit_message: `Merge ${base} into ${branch}` }) });
  } catch (e) {
    if (e.status === 409) throw studio.safeError(`The ${branch} branch conflicts with ${base}. A person has to merge or delete the ${branch} branch on GitHub before more code changes can be made.`, 409);
    throw e;
  }
  return { branch, created: false };
}

// One commit on `branch`. files: [{ path, text } | { path, sha }], deletions: [path]. Retries once if the branch moved.
async function commit({ branch, files = [], deletions = [], message }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const head = await refSha(branch);
    if (!head) throw studio.safeError(`The ${branch} branch was not found in the repo.`, 500);
    const headCommit = await studio.gh(`/git/commits/${head}`);
    let tree;
    try {
      tree = await studio.gh('/git/trees', { method: 'POST', body: JSON.stringify({
        base_tree: headCommit.tree.sha,
        tree: [
          ...files.map(f => (f.sha ? { path: f.path, mode: '100644', type: 'blob', sha: f.sha } : { path: f.path, mode: '100644', type: 'blob', content: f.text })),
          ...deletions.map(p => ({ path: p, mode: '100644', type: 'blob', sha: null }))
        ]
      }) });
    } catch (e) {
      if (e.status === 422 && deletions.length) throw studio.safeError('A file to delete does not exist on that branch (or a path is not valid). List the files first.', 422);
      throw e;
    }
    if (tree.sha === headCommit.tree.sha) return { sha: head, unchanged: true };
    const made = await studio.gh('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [head] }) });
    try {
      await studio.gh(`/git/refs/heads/${encPath(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: made.sha, force: false }) });
      return { sha: made.sha, unchanged: false };
    } catch (e) {
      if (e.status !== 422 || attempt) throw e;   // the branch moved under us: rebuild on the new head once
    }
  }
}

// ---------- the tools ----------
async function status() {
  needGitHub();
  checkSetup();
  const branch = codeBranch(), base = siteBranch(), repoName = studio.REPO();
  const out = { repo: repoName, live_branch: base, code_branch: branch, code_changes_go_live_at_once: codeIsLive() };
  if (codeIsLive()) return out;
  out.code_branch_exists = !!(await refSha(branch));
  if (out.code_branch_exists) {
    const cmp = await studio.gh(`/compare/${encPath(base)}...${encPath(branch)}`);
    out.commits_waiting = cmp.ahead_by;
    out.commits_behind_live = cmp.behind_by;
    out.files_changed = (cmp.files || []).slice(0, 100).map(f => ({ path: f.filename, status: f.status, ...(SENSITIVE.test(f.filename) ? { read_carefully: 'this file decides what the build or the server runs' } : {}) }));
    out.review_url = `https://github.com/${repoName}/compare/${base}...${branch}`;
    out.for_the_reviewer = 'Read the whole diff at review_url before opening a pull request: a pull request makes Netlify build and run this branch.';
  }
  return out;
}

async function list({ prefix = '', branch } = {}) {
  needGitHub();
  prefix = String(prefix || '').replace(/^\/+/, '');
  if (prefix && badPath(prefix.replace(/\/+$/, ''))) throw studio.safeError('That folder path is not allowed.');
  const ref = await readBranch(branch);
  const t = await studio.gh(`/git/trees/${encPath(ref)}?recursive=1`);
  const hidden = {};
  const files = [];
  let total = 0;
  for (const e of t.tree || []) {
    if (e.type !== 'blob' || !e.path.startsWith(prefix)) continue;
    const bulky = BULKY.find(b => e.path.startsWith(b) && !prefix.startsWith(b));
    if (bulky) { hidden[bulky] = (hidden[bulky] || 0) + 1; continue; }
    total++;
    if (files.length < LIST_CAP) files.push({ path: e.path, size: e.size });
  }
  return { branch: ref, prefix, total, files, ...(total > files.length ? { note: `Only the first ${LIST_CAP} are listed. Pass a prefix to narrow it.` } : {}),
    ...(Object.keys(hidden).length ? { image_folders_not_listed: hidden, hint: 'Pass one of these folders as the prefix to list it.' } : {}) };
}

async function readBuffer(p, ref) {
  let f;
  try { f = await studio.gh(`/contents/${encPath(p)}?ref=${encodeURIComponent(ref)}`); }
  catch (e) { if (e.status === 404) return null; throw e; }
  if (Array.isArray(f)) throw studio.safeError('That path is a folder. Use repo_list_files with it as the prefix.');
  let b64 = f.content;
  if (!b64 && f.sha) b64 = (await studio.gh(`/git/blobs/${f.sha}`)).content;
  return Buffer.from(b64 || '', 'base64');
}
const looksBinary = buf => buf.subarray(0, 8000).includes(0);

async function read({ path: p, branch, start_line, end_line } = {}) {
  needGitHub();
  const bad = badPath(p);
  if (bad) throw studio.safeError(`Not read: ${bad}.`);
  const ref = await readBranch(branch);
  const buf = await readBuffer(p, ref);
  if (!buf) throw studio.safeError(`No file at ${p} on the ${ref} branch.`, 404);
  if (looksBinary(buf)) return { meta: { path: p, branch: ref, bytes: buf.length, binary: true, note: 'A binary file (an image or a font): its bytes are not returned.' } };
  let text = buf.toString('utf8');
  const lines = text.split('\n');
  const from = Math.max(1, Number(start_line) || 1), to = Math.min(lines.length, Number(end_line) || lines.length);
  if (from > 1 || to < lines.length) text = lines.slice(from - 1, to).join('\n');
  const meta = { path: p, branch: ref, lines: lines.length, shown: `${from}-${to}` };
  if (text.length > 300000) { text = text.slice(0, 300000); meta.note = 'Cut at 300,000 characters. Read the rest with start_line and end_line.'; }
  return { meta, text };
}

// files: [{ path, content } | { path, content_base64 }], delete: [path], message.
async function write({ files, delete: del, message } = {}) {
  needGitHub();
  files = Array.isArray(files) ? files : [];
  del = Array.isArray(del) ? del : [];
  message = String(message || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
  if (!message) throw studio.safeError('A commit message is required: one line that says what changed and why.');
  if (!files.length && !del.length) throw studio.safeError('Nothing to commit: pass files to write or paths to delete.');
  if (files.length + del.length > MAX_FILES) throw studio.safeError(`At most ${MAX_FILES} files in one commit.`);
  const seen = new Set();
  for (const p of [...files.map(f => f && f.path), ...del]) {
    const bad = badPath(p) || personOnly(p);
    if (bad) throw studio.safeError(`Not written: ${String(p).slice(0, 80)}: ${bad}${/[.]$/.test(bad) ? '' : '.'}`);
    if (seen.has(p.toLowerCase())) throw studio.safeError(`The path ${p} appears twice (names that differ only in capitals count as the same file).`);
    seen.add(p.toLowerCase());
  }
  const named = secretIn([message, ...seen].join('\n'));
  if (named) throw studio.safeError(`Not written: the commit message or a file name contains ${named}.`);
  const prepared = [];
  for (const f of files) {
    if (typeof f.content === 'string') {
      if (f.content.length > MAX_TEXT) throw studio.safeError(`${f.path} is too large (the limit is ${MAX_TEXT / 1024} KB of text per file).`);
      const hit = secretIn(f.content);
      if (hit) throw studio.safeError(`Not written: ${f.path} contains ${hit}. Secrets stay in the server's environment variables, never in the repo.`);
      prepared.push({ path: f.path, text: f.content });
    } else if (typeof f.content_base64 === 'string') {
      const buf = Buffer.from(f.content_base64.replace(/^data:[^,]+,/, ''), 'base64');
      if (!buf.length || buf.length > MAX_BINARY) throw studio.safeError(`${f.path}: binary files must be 1 byte to ${MAX_BINARY / 1024 / 1024} MB.`);
      const hit = secretIn(buf.toString('latin1'));   // every byte kept, so a secret inside a binary file is still found
      if (hit) throw studio.safeError(`Not written: ${f.path} contains ${hit}.`);
      prepared.push({ path: f.path, buf });
    } else throw studio.safeError(`${f.path}: pass "content" (text) or "content_base64" (binary).`);
  }
  const { branch, created } = await ensureCodeBranch();
  for (const f of prepared) {
    if (f.buf) f.sha = (await studio.gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: f.buf.toString('base64'), encoding: 'base64' }) })).sha;
  }
  const full = `${message.slice(0, 2000)}\n\nCommitted by the Grok agent through the Guide Studio MCP connector.`;
  const r = await commit({ branch, files: prepared, deletions: del, message: full });
  const live = codeIsLive();
  return {
    committed: !r.unchanged, commit: r.sha, branch, ...(created ? { branch_created: true } : {}),
    written: prepared.map(f => f.path), deleted: del,
    ...(r.unchanged ? { note: 'The files already had this exact content. Nothing changed.' } : live
      ? { live: true, note: `Committed to ${branch}, the live branch. Netlify rebuilds and the change is live in 2 to 4 minutes.` }
      : { live: false, note: `Committed to the ${branch} branch. It is not live: a person reviews and merges it into ${siteBranch()}.`,
          review_url: `https://github.com/${studio.REPO()}/compare/${siteBranch()}...${branch}`,
          ...(prepared.some(f => SENSITIVE.test(f.path)) || del.some(p => SENSITIVE.test(p)) ? { for_the_reviewer: 'This commit changes files that decide what the build or the server runs. Read the diff before opening a pull request.' } : {}) })
  };
}

async function edit({ path: p, old_text, new_text, replace_all, message } = {}) {
  needGitHub();
  const bad = badPath(p) || personOnly(p);
  if (bad) throw studio.safeError(`Not written: ${bad}${/[.]$/.test(bad) ? '' : '.'}`);
  if (typeof old_text !== 'string' || !old_text || typeof new_text !== 'string') throw studio.safeError('old_text and new_text are required.');
  const { branch } = await ensureCodeBranch();
  const buf = await readBuffer(p, branch);
  if (!buf) throw studio.safeError(`No file at ${p} on the ${branch} branch.`, 404);
  if (looksBinary(buf)) throw studio.safeError('That is a binary file. Replace it whole with repo_write_files.');
  const text = buf.toString('utf8');
  const count = text.split(old_text).length - 1;
  if (!count) throw studio.safeError('old_text was not found in the file. Read the file again and copy the text exactly, line endings included.');
  if (count > 1 && !replace_all) throw studio.safeError(`old_text appears ${count} times. Add surrounding text to make it unique, or pass replace_all: true.`);
  const next = replace_all ? text.split(old_text).join(new_text) : text.replace(old_text, () => new_text);
  const out = await write({ files: [{ path: p, content: next }], message: message || `Edit ${p}` });
  return { ...out, replacements: replace_all ? count : 1 };
}

module.exports = { siteBranch, codeBranch, codeIsLive, badPath, secretIn, refSha, commit, status, list, read, write, edit, needGitHub };
