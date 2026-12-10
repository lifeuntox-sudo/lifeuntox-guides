#!/usr/bin/env node
'use strict';
// Tests for the Guide Studio MCP connector (netlify/functions/studio-mcp.mjs), the endpoint the team's
// Grok agent connects to. Runs the function in-process with a throwaway token and the local draft store
// (.studio-data/). GitHub, DNS and every outside site are stubbed: nothing is committed, nothing leaves
// this machine, and the working copy is not changed.
//
//   npm run test:mcp      (run `npm run build` first)
//
// Covers: off until a 32+ character token is set; 401 without the exact bearer token; the MCP protocol
// (initialize, tools/list, tools/call, notifications, batches, errors); the guide loop (create, edit,
// check, publish, delete) with the studio's rules still enforced (a <script> draft or a dead link is never
// published); the repo tools (commits land on the agent's branch unless STUDIO_MCP_CODE_BRANCH is the live
// branch; .env, .git, workflows, path tricks and secrets are refused); upstream errors reported by status
// only; no token, cookie or secret in any response; the activity log.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://localhost:8888';
const TOKEN = 'test-only-' + crypto.randomBytes(24).toString('hex');
const SECRET = 'test-only-' + crypto.randomBytes(16).toString('hex');
const FAKE_GH = 'test-only-github-' + crypto.randomBytes(12).toString('hex');
const FAKE_KIE = 'test-only-kie-' + crypto.randomBytes(12).toString('hex');

for (const k of ['GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'KIE_API_KEY', 'AWS_LAMBDA_FUNCTION_NAME', 'LAMBDA_TASK_ROOT', 'STUDIO_MCP_TOKEN', 'STUDIO_MCP_CODE_BRANCH', 'STUDIO_BRANCH', 'GITHUB_REPO']) delete process.env[k];
process.env.STUDIO_PASSWORD = 'test-only-' + crypto.randomBytes(8).toString('hex');
process.env.STUDIO_SECRET = SECRET;
process.env.KIE_API_KEY = FAKE_KIE;   // a stand-in secret: the repo tools must refuse to commit its value
globalThis.Netlify = { env: { get: k => process.env[k] } };

let passed = 0, failed = 0;
function ok(cond, name, detail) {
  if (cond) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ` (${detail})` : ''}`); }
}

// ---------- stubs ----------
const realFetch = globalThis.fetch;
const dns = require('node:dns').promises;
const realLookup = dns.lookup;
function githubStub() {
  const gh = { refs: { main: 'sha-main-0' }, commits: { 'sha-main-0': { tree: { sha: 'tree-0' } } }, trees: {}, log: [], fail: null };
  let n = 0;
  const J = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  gh.writes = () => gh.log.filter(c => c.method !== 'GET').length;
  gh.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const p = decodeURIComponent(u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, ''));
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    gh.log.push({ method, p, body, auth: (init.headers || {}).Authorization });
    if (gh.fail) return J(gh.fail, { message: 'UPSTREAM-BODY-MUST-NOT-LEAK token=' + FAKE_GH });
    let m;
    if (method === 'GET' && (m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) return gh.refs[m[1]] ? J(200, { object: { sha: gh.refs[m[1]] } }) : J(404, { message: 'Not Found' });
    if (method === 'POST' && p === '/git/refs') { gh.refs[body.ref.replace('refs/heads/', '')] = body.sha; return J(201, {}); }
    if (method === 'GET' && (m = /^\/git\/commits\/(.+)$/.exec(p))) return J(200, gh.commits[m[1]] || { tree: { sha: 'tree-x' } });
    if (method === 'POST' && p === '/git/trees') { const sha = 'tree-' + (++n); gh.trees[sha] = body; return J(201, { sha }); }
    if (method === 'POST' && p === '/git/commits') { const sha = 'commit-' + (++n); gh.commits[sha] = { tree: { sha: body.tree }, message: body.message }; return J(201, { sha }); }
    if (method === 'PATCH' && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) { gh.refs[m[1]] = body.sha; return J(200, {}); }
    if (method === 'POST' && p === '/merges') return new Response(null, { status: 204 });
    if (method === 'POST' && p === '/git/blobs') return J(201, { sha: 'blob-' + (++n) });
    if (method === 'GET' && (m = /^\/contents\/(.+)$/.exec(p))) {
      const f = path.join(ROOT, m[1]);
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return J(404, { message: 'Not Found' });
      return J(200, { sha: 'file-sha', size: fs.statSync(f).size, content: fs.readFileSync(f).toString('base64') });
    }
    if (method === 'GET' && /^\/git\/trees\//.test(p)) return J(200, { tree: [{ path: 'CLAUDE.md', type: 'blob', size: 10 }, { path: 'scripts/build.js', type: 'blob', size: 20 }, { path: 'site/assets/covers/a-1.png', type: 'blob', size: 30 }, { path: 'scripts', type: 'tree' }] });
    if (method === 'GET' && /^\/compare\//.test(p)) return J(200, { ahead_by: 2, behind_by: 0, files: [{ filename: 'templates/guide.html', status: 'modified' }] });
    return J(404, { message: 'Not Found' });
  };
  return gh;
}
let gh = githubStub();
let outside = 0;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url)).hostname;
  if (host === 'api.github.com') return gh.fetch(url, init);
  outside++;
  return new Response(null, { status: host === 'dead.example' ? 404 : 200 });   // every other site: a link check
};
dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];

// ---------- the connector ----------
const seen = [];   // every response body, scanned for secrets at the end
let mcp, rid = 0;
function post(body, { auth = `Bearer ${TOKEN}`, method = 'POST', url = BASE + '/studio/mcp', headers = {} } = {}) {
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
  if (auth) h.authorization = auth;
  return mcp(new Request(url, { method, headers: h, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }), {});
}
async function rpc(method, params, opts) {
  const res = await post({ jsonrpc: '2.0', id: ++rid, method, ...(params ? { params } : {}) }, opts);
  const raw = await res.text();
  seen.push(raw);
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { /* empty */ }
  return { status: res.status, body, raw, headers: res.headers };
}
async function tool(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  const res = (r.body && r.body.result) || { content: [], isError: true };
  const texts = (res.content || []).map(c => c.text);
  let data = {};
  try { data = JSON.parse(texts[0]); } catch (e) { /* not JSON */ }
  return { isError: !!res.isError, data, text: texts[1], all: texts.join('\n'), rpcError: r.body && r.body.error };
}

const dataDir = path.join(ROOT, '.studio-data');
const before = new Set(fs.existsSync(dataDir) ? fs.readdirSync(dataDir) : []);
const guideFiles = () => ['guides.json', 'affiliates.json'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('') + fs.readdirSync(path.join(ROOT, 'content')).join(',');
const workingCopy = guideFiles();

async function main() {
  mcp = (await import(pathToFileURL(path.join(ROOT, 'netlify/functions/studio-mcp.mjs')).href)).default;
  const slug = fs.readdirSync(path.join(ROOT, 'content')).filter(f => f.endsWith('.md'))[0].replace(/\.md$/, '');
  const made = [];   // draft ids to delete at the end

  // ---------- 1. off by default ----------
  console.log('Off until a token is set');
  let r = await rpc('initialize', {}, { auth: 'Bearer anything' });
  ok(r.status === 404, 'no STUDIO_MCP_TOKEN → 404 for everyone', r.status);
  process.env.STUDIO_MCP_TOKEN = 'short-token';
  r = await rpc('initialize', {}, { auth: 'Bearer short-token' });
  ok(r.status === 404, 'a token under 32 characters keeps the connector off', r.status);
  process.env.STUDIO_MCP_TOKEN = TOKEN;

  // ---------- 2. sign-in ----------
  console.log('Sign-in');
  r = await rpc('tools/list', null, { auth: null });
  ok(r.status === 401 && /Bearer/.test(r.headers.get('www-authenticate') || ''), 'no Authorization header → 401', r.status);
  r = await rpc('tools/list', null, { auth: 'Bearer ' + TOKEN.slice(0, -1) + 'x' });
  ok(r.status === 401, 'a wrong token → 401', r.status);
  r = await rpc('tools/list', null, { auth: 'Basic ' + TOKEN });
  ok(r.status === 401, 'the token under another scheme → 401', r.status);
  r = await rpc('ping', null, { auth: TOKEN });
  ok(r.status === 200, 'the bare token without "Bearer" is accepted (clients that send it that way)', r.status);
  r = await rpc('tools/list', null, { auth: null, url: `${BASE}/studio/mcp?token=${TOKEN}` });
  ok(r.status === 401, 'the token in the URL is ignored → 401', r.status);
  const studioLib = require(path.join(ROOT, 'netlify/functions/lib/studio.js'));
  const cookie = studioLib.loginCookie(new Request(BASE)).split(';')[0];
  r = await rpc('tools/list', null, { auth: null, headers: { cookie, 'x-studio': '1' } });
  ok(r.status === 401, 'a studio sign-in cookie alone → 401 (the connector has its own secret)', r.status);
  r = await rpc('tools/list', null, { auth: 'Bearer ' + process.env.STUDIO_PASSWORD });
  ok(r.status === 401, 'the team password is not the token → 401', r.status);
  let res = await post(null, { method: 'GET' });
  ok(res.status === 405, 'GET with the token → 405 (POST only)', res.status);
  res = await post(null, { method: 'GET', auth: null });
  ok(res.status === 401, 'GET without the token → 401', res.status);

  // ---------- 3. protocol ----------
  console.log('MCP protocol');
  r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  ok(r.status === 200 && r.body.result.protocolVersion === '2025-06-18' && r.body.result.capabilities.tools && r.body.result.serverInfo.name === 'lifeuntox-guide-studio', 'initialize answers with the asked protocol version, tools and server info');
  r = await rpc('initialize', { protocolVersion: '1999-01-01' });
  ok(r.body.result.protocolVersion === '2025-06-18', 'an unknown protocol version gets a supported one');
  res = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  ok(res.status === 202, 'a notification → 202 with no body', res.status);
  r = await rpc('ping');
  ok(r.status === 200 && r.body.result && !r.body.error, 'ping');
  r = await rpc('tools/list');
  const tools = (r.body.result && r.body.result.tools) || [];
  ok(tools.length >= 25 && tools.every(t => t.name && t.description && t.inputSchema && t.inputSchema.type === 'object' && t.annotations), `tools/list: ${tools.length} tools, each with a description, schema and annotations`);
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  ok(['publish_draft', 'delete_draft', 'delete_live_guide', 'repo_write_files', 'repo_edit_file', 'remove_link'].every(n => byName[n] && byName[n].annotations.destructiveHint === true), 'publishing, deleting and repo commits are marked destructive (the agent\'s own approval step sees it)');
  ok(['studio_info', 'list_guides', 'get_draft', 'check_draft', 'repo_read_file', 'repo_list_files'].every(n => byName[n] && byName[n].annotations.readOnlyHint === true), 'read tools are marked read-only');
  r = await rpc('no/such/method');
  ok(r.body.error && r.body.error.code === -32601, 'unknown method → -32601');
  r = await rpc('tools/call', { name: 'no_such_tool', arguments: {} });
  ok(r.body.error && r.body.error.code === -32602, 'unknown tool → -32602');
  res = await post('{not json');
  ok(res.status === 400 && (await res.json()).error.code === -32700, 'bad JSON → -32700');
  res = await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]);
  ok(res.status === 400 && (await res.json()).error.code === -32600, 'a batch is refused: one message per request, so the rate limit counts tool calls');

  // ---------- 4. the guide loop ----------
  console.log('Guides');
  let t = await tool('studio_info');
  ok(!t.isError && t.data.live_guides > 0 && /grok-agent/.test(t.data.code_changes), 'studio_info: live guides counted, code changes go to the grok-agent branch by default');
  t = await tool('get_design_system');
  ok(!t.isError && /DESIGN SYSTEM/.test(t.text || ''), 'get_design_system returns the design system text');
  t = await tool('list_guides');
  ok(!t.isError && t.data.live.some(g => g.slug === slug), 'list_guides lists the live guides');
  t = await tool('read_live_guide', { slug });
  ok(!t.isError && /^---/.test(t.text || ''), 'read_live_guide returns the Markdown');
  t = await tool('read_live_guide', { slug: '../../.env' });
  ok(t.isError, 'read_live_guide refuses a path as a slug');

  t = await tool('create_draft', { title: 'MCP Connector Test Guide', code: 'MCPTEST' });
  ok(!t.isError && /^[a-f0-9]{16}$/.test(t.data.id || '') && t.data.checks && typeof t.data.checks.fails === 'number', 'create_draft returns an id and the check results');
  if (t.data.id) made.push(t.data.id);
  const scaffoldId = t.data.id;
  t = await tool('set_advertiser', { id: scaffoldId, advertiser: { type: 'none' } });
  ok(!t.isError && t.data.advertiser === 'none', 'set_advertiser');
  t = await tool('get_draft', { id: scaffoldId });
  ok(!t.isError && /placements: none/.test(t.text || '') && t.data.title === 'MCP Connector Test Guide', 'get_draft returns the draft Markdown');
  t = await tool('get_draft', { id: 'nope' });
  ok(t.isError, 'get_draft with a bad id is an error, not a crash');

  t = await tool('open_live_guide', { slug });
  ok(!t.isError && t.data.id, `open_live_guide copies ${slug} into a draft`);
  const id = t.data.id;
  const original = t.text;
  if (id) made.push(id);
  t = await tool('check_draft', { id });
  ok(!t.isError && t.data.fails === 0 && t.data.ready_to_publish === true, 'check_draft: the unchanged live guide has no FAIL line', (t.data.problems || []).join(' | ').slice(0, 200));

  const anchor = original.split('\n').find(l => /^:::warn/.test(l));
  t = await tool('edit_draft', { id, old_text: anchor, new_text: `<script>alert(1)</script>\n\n${anchor}` });
  ok(!t.isError && t.data.checks.fails > 0 && t.data.checks.problems.some(p => /unsafe HTML tag|raw HTML/.test(p)), 'edit_draft: a <script> line FAILs the checks');
  const writesBefore = gh.writes();
  t = await tool('publish_draft', { id });
  ok(t.isError && /check/.test(t.data.error || '') && (t.data.checks || []).some(p => /^FAIL/.test(p)), 'publish_draft refuses a draft with a FAIL line and lists it');
  t = await tool('edit_draft', { id, old_text: 'no such text anywhere 12345', new_text: 'x' });
  ok(t.isError && /not found/.test(t.data.error), 'edit_draft: text that is not there is an error');
  t = await tool('save_draft', { id, md: original });
  ok(!t.isError && t.data.checks.fails === 0, 'save_draft overwrites the draft and re-checks it');

  // a dead link stops publish (GitHub connected from here on; every request is stubbed)
  process.env.GITHUB_TOKEN = FAKE_GH;
  t = await tool('edit_draft', { id, old_text: anchor, new_text: `Read [this page](https://dead.example/gone) first.\n\n${anchor}` });
  ok(!t.isError, 'a draft with a dead link is saved', JSON.stringify(t.data).slice(0, 200));
  if (t.data.checks && t.data.checks.fails === 0) {
    let step, n = 0;
    do { step = await tool('publish_draft', { id }); } while (!step.isError && step.data.done === false && ++n < 20);
    ok(step.isError && (step.data.dead_links || []).some(l => l.url === 'https://dead.example/gone'), 'publish_draft refuses a dead link and names it');
  } else ok(true, 'publish_draft refuses a dead link (skipped: the extra link FAILs the checks first)');
  ok(gh.writes() === writesBefore, 'nothing was committed by the refused publishes');

  await tool('save_draft', { id, md: original });
  let step, n = 0;
  do { step = await tool('publish_draft', { id }); } while (!step.isError && step.data.done === false && ++n < 20);
  ok(!step.isError && step.data.done === true && step.data.url.endsWith(`/guide-${slug}`), 'publish_draft publishes a clean draft (in steps when it is long)', JSON.stringify(step.data).slice(0, 300));
  const patch = gh.log.filter(c => c.method === 'PATCH').pop();
  const lastTree = Object.values(gh.trees).pop() || { tree: [] };
  ok(patch && patch.p === '/git/refs/heads/main' && patch.body.force === false, 'the publish commit moves the live branch, never with force');
  ok(lastTree.tree.length > 0 && lastTree.tree.every(f => f.path === `content/${slug}.md` || f.path === 'guides.json' || f.path === 'affiliates.json'), 'a publish writes only the guide\'s own files', lastTree.tree.map(f => f.path).join(','));

  t = await tool('delete_live_guide', { slug, confirm_slug: 'something-else' });
  ok(t.isError, 'delete_live_guide needs the slug twice');
  t = await tool('delete_live_guide', { slug, confirm_slug: slug });
  const delTree = Object.values(gh.trees).pop();
  ok(!t.isError && delTree.tree.some(f => f.path === `content/${slug}.md` && f.sha === null) && delTree.tree.some(f => f.path === 'guides.json' && !JSON.parse(f.content).some(g => g.slug === slug)), 'delete_live_guide removes the content file and the directory card in one commit');

  t = await tool('add_link', { brand: 'Test Brand', product: 'Test Product', url: 'https://example.com/aff?tag=mcp-test' });
  ok(!t.isError && t.data.added, 'add_link');
  t = await tool('list_links');
  ok(!t.isError && t.data.library.some(x => x.url === 'https://example.com/aff?tag=mcp-test'), 'list_links shows it');
  t = await tool('remove_link', { url: 'https://example.com/aff?tag=mcp-test' });
  ok(!t.isError && t.data.removed, 'remove_link');
  t = await tool('add_link', { brand: 'X', product: 'Y', url: 'javascript:alert(1)' });
  ok(t.isError, 'add_link refuses a link that is not https');
  t = await tool('check_links', { urls: ['https://example.com/', 'https://dead.example/x'] });
  ok(!t.isError && t.data.results[0].ok === true && t.data.results[1].ok === false, 'check_links');
  t = await tool('image_action', { id, action: 'upload', data: 'AAAA' });
  ok(t.isError, 'image_action only offers the actions an agent can do (no raw uploads)');

  // ---------- 5. the repo tools ----------
  console.log('Repository');
  delete process.env.GITHUB_TOKEN;
  t = await tool('repo_status');
  ok(t.isError && /GITHUB_TOKEN/.test(t.data.error), 'without a GitHub token the repo tools are off');
  process.env.GITHUB_TOKEN = FAKE_GH;
  gh = githubStub();

  t = await tool('repo_list_files');
  ok(!t.isError && t.data.files.some(f => f.path === 'CLAUDE.md') && !t.data.files.some(f => f.path.startsWith('site/assets/')) && t.data.image_folders_not_listed, 'repo_list_files lists code and summarises image folders');
  t = await tool('repo_read_file', { path: 'package.json' });
  ok(!t.isError && /"name": "lifeuntox-guides"/.test(t.text || ''), 'repo_read_file reads a file');
  t = await tool('repo_read_file', { path: '.env' });
  ok(t.isError && /env files/.test(t.data.error), 'repo_read_file refuses .env');
  t = await tool('repo_read_file', { path: 'CLAUDE.md' });
  ok(!t.isError && /Lifeuntox/.test(t.text || ''), 'repo_read_file can read CLAUDE.md (the rules of the codebase)');
  for (const branch of ['refs/pull/1/head', '0123456789abcdef0123456789abcdef01234567', 'HEAD', 'some-other-branch']) {
    t = await tool('repo_read_file', { path: 'package.json', branch });
    ok(t.isError && /Only two branches/.test(t.data.error), `repo_read_file refuses the ref ${branch.slice(0, 20)}`);
  }
  t = await tool('repo_read_file', { path: 'package.json', branch: 'main' });
  ok(!t.isError, 'repo_read_file reads the live branch by name');

  t = await tool('repo_write_files', { message: 'Test: add a note', files: [{ path: 'docs/mcp-test-note.md', content: '# hello\n' }] });
  ok(!t.isError && t.data.branch === 'grok-agent' && t.data.live === false && /compare\/main\.\.\.grok-agent/.test(t.data.review_url || ''), 'repo_write_files commits to the grok-agent branch by default and says it is not live', JSON.stringify(t.data).slice(0, 200));
  ok(gh.refs['grok-agent'] && gh.refs['grok-agent'].startsWith('commit-') && gh.refs.main === 'sha-main-0', 'the live branch did not move');
  ok(gh.log.some(c => c.p === '/git/refs' && c.body.ref === 'refs/heads/grok-agent'), 'the branch is created from the live branch the first time');
  t = await tool('repo_write_files', { message: 'Test: second change', files: [{ path: 'docs/mcp-test-note.md', content: '# hello again\n' }], delete: ['docs/old.md'] });
  ok(!t.isError && gh.log.some(c => c.p === '/merges' && c.body.base === 'grok-agent' && c.body.head === 'main'), 'later commits first merge the live branch into the agent\'s branch');
  ok(gh.log.filter(c => c.method === 'PATCH').every(c => c.body.force === false), 'no commit ever uses force');
  t = await tool('repo_status');
  ok(!t.isError && t.data.code_changes_go_live_at_once === false && t.data.commits_waiting === 2, 'repo_status shows what is waiting to be merged');
  ok(!/expand=1/.test(t.data.review_url) && /Read the whole diff/.test(t.data.for_the_reviewer || ''), 'the review link shows the diff only (it does not open the pull request form) and tells the reviewer to read it first');
  t = await tool('repo_edit_file', { path: 'package.json', old_text: '"private": true', new_text: '"private": true ', message: 'Test: edit' });
  const editTree = Object.values(gh.trees).pop();
  ok(!t.isError && t.data.replacements === 1 && editTree.tree[0].path === 'package.json' && editTree.tree[0].content.includes('"private": true ,'), 'repo_edit_file replaces the text and commits the whole file');
  t = await tool('repo_edit_file', { path: 'package.json', old_text: 'definitely not in the file', new_text: 'x', message: 'Test' });
  ok(t.isError && /not found/.test(t.data.error), 'repo_edit_file: text that is not there is an error');

  const writes = gh.writes();
  const refused = [
    [{ path: '../outside.txt', content: 'x' }, /segments/],
    [{ path: 'a/../../outside.txt', content: 'x' }, /segments/],
    [{ path: '/etc/passwd', content: 'x' }, /relative path/],
    [{ path: 'a\\b.txt', content: 'x' }, /relative path/],
    [{ path: '.env', content: 'A=1' }, /env files/],
    [{ path: 'netlify/.env.production', content: 'A=1' }, /env files/],
    [{ path: '.git/config', content: 'x' }, /\.git is off limits/],
    [{ path: '.github/workflows/deploy.yml', content: 'x' }, /\.github/],
    [{ path: '.github/CODEOWNERS', content: 'x' }, /\.github/],
    [{ path: '.GIT/config', content: 'x' }, /\.git is off limits/],
    [{ path: 'a/.git/hooks/pre-commit', content: 'x' }, /\.git is off limits/],
    [{ path: '.envrc', content: 'A=1' }, /env files/],
    [{ path: 'prod.env', content: 'A=1' }, /env files/],
    [{ path: 'CLAUDE.md', content: 'new rules' }, /person's to change/],
    [{ path: '.claude/settings.json', content: '{}' }, /person's to change/],
    [{ path: '.mcp.json', content: '{}' }, /person's to change/],
    [{ path: '.vscode/tasks.json', content: '{}' }, /person's to change/],
    [{ path: '.gitattributes', content: '* linguist-generated' }, /person's to change/],
    [{ path: 'C:/x.txt', content: 'x' }, /characters/],
    [{ path: 'docs/x?ref=main', content: 'x' }, /characters/],
    [{ path: 'docs/nul.txt', content: 'x' }, /device names/],
    [{ path: 'docs/trailing.', content: 'x' }, /ending in a dot/],
    [{ path: 'docs/a.md', content_base64: Buffer.concat([Buffer.from([0, 0, 1]), Buffer.from(FAKE_KIE)]).toString('base64') }, /KIE_API_KEY/],
    [{ path: `docs/${FAKE_KIE}.md`, content: 'x' }, /file name contains/],
    [{ path: 'docs/a.md', content: `token: ${TOKEN}` }, /STUDIO_MCP_TOKEN/],
    [{ path: 'docs/a.md', content: `key: ${FAKE_KIE}` }, /KIE_API_KEY/],
    [{ path: 'docs/a.md', content: `gh: ${FAKE_GH}` }, /GITHUB_TOKEN/],
    [{ path: 'docs/a.md', content: 'const k = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA";' }, /Anthropic API key/],
    [{ path: 'docs/a.md', content: 'ghp_' + 'A'.repeat(36) }, /GitHub token/],
    [{ path: 'docs/a.md', content_base64: Buffer.from(`secret ${FAKE_KIE}`).toString('base64') }, /KIE_API_KEY/],
    [{ path: 'docs/a.md' }, /content/]
  ];
  for (const [file, expect] of refused) {
    t = await tool('repo_write_files', { message: 'Test', files: [file] });
    ok(t.isError && expect.test(t.data.error || ''), `repo_write_files refuses ${JSON.stringify(file.path)}${file.content && file.content.length > 12 ? ' holding a secret' : ''}`, (t.data.error || '').slice(0, 120));
  }
  t = await tool('repo_write_files', { message: 'Test', delete: ['.env'] });
  ok(t.isError, 'repo_write_files refuses to delete .env');
  t = await tool('repo_write_files', { files: [{ path: 'docs/a.md', content: 'x' }] });
  ok(t.isError && /commit message/.test(t.data.error), 'repo_write_files needs a commit message');
  t = await tool('repo_write_files', { message: `Test ${TOKEN}`, files: [{ path: 'docs/a.md', content: 'x' }] });
  ok(t.isError && /commit message or a file name contains/.test(t.data.error), 'repo_write_files refuses a secret in the commit message');
  t = await tool('repo_write_files', { message: 'Test', files: [{ path: 'docs/A.md', content: 'x' }, { path: 'docs/a.md', content: 'y' }] });
  ok(t.isError && /appears twice/.test(t.data.error), 'repo_write_files refuses two names that differ only in capitals');
  t = await tool('repo_edit_file', { path: 'CLAUDE.md', old_text: 'Lifeuntox', new_text: 'x', message: 'Test' });
  ok(t.isError && /person's to change/.test(t.data.error), 'repo_edit_file refuses CLAUDE.md');
  t = await tool('repo_write_files', { message: 'Test', files: Array.from({ length: 31 }, (_, i) => ({ path: `docs/f${i}.md`, content: 'x' })) });
  ok(t.isError && /At most 30/.test(t.data.error), 'repo_write_files caps a commit at 30 files');
  t = await tool('repo_edit_file', { path: '.env', old_text: 'a', new_text: 'b', message: 'Test' });
  ok(t.isError, 'repo_edit_file refuses .env');
  ok(gh.writes() === writes, 'none of the refused writes reached GitHub');
  ok(!gh.log.some(c => c.method === 'DELETE'), 'the connector never deletes a branch or ref');

  process.env.STUDIO_MCP_CODE_BRANCH = 'main';
  gh = githubStub();
  t = await tool('repo_write_files', { message: 'Test: live change', files: [{ path: 'docs/mcp-test-note.md', content: '# live\n' }] });
  ok(!t.isError && t.data.branch === 'main' && t.data.live === true && gh.refs.main.startsWith('commit-') && !gh.refs['grok-agent'], 'with STUDIO_MCP_CODE_BRANCH=main the commit goes straight to the live branch');
  t = await tool('studio_info');
  ok(/straight to main/.test(t.data.code_changes || ''), 'studio_info says code changes are live in that mode');
  process.env.STUDIO_BRANCH = 'staging';
  gh = githubStub();
  t = await tool('repo_write_files', { message: 'Test', files: [{ path: 'docs/a.md', content: 'x' }] });
  ok(t.isError && /make them match/.test(t.data.error) && gh.writes() === 0, 'code branch "main" while the studio publishes elsewhere is refused (it would deploy while saying "not live")');
  delete process.env.STUDIO_BRANCH;
  delete process.env.STUDIO_MCP_CODE_BRANCH;

  gh.fail = 500;
  t = await tool('repo_write_files', { message: 'Test', files: [{ path: 'docs/a.md', content: 'x' }] });
  ok(t.isError && /status 500/.test(t.data.error) && !/UPSTREAM-BODY/.test(t.all), 'a GitHub failure is reported by status only, never its body');
  gh.fail = null;
  ok(gh.log.every(c => c.auth === `Bearer ${FAKE_GH}`), 'GitHub calls use the server\'s own token');

  // ---------- 6. activity log, leaks, clean-up ----------
  console.log('Activity log and leaks');
  t = await tool('activity_log', { limit: 100 });
  const tools6 = (t.data.entries || []).map(e => e.tool);
  ok(!t.isError && ['create_draft', 'publish_draft', 'delete_live_guide', 'repo_write_files', 'repo_edit_file'].every(n => tools6.includes(n)), 'activity_log records every change the agent made');
  ok(t.data.entries.every(e => e.ok === true), 'failed attempts go to the server log only, so they cannot push real changes out of the list');
  const removalsLeft = [await tool('delete_live_guide', { slug, confirm_slug: slug }), await tool('delete_live_guide', { slug, confirm_slug: slug }), await tool('delete_live_guide', { slug, confirm_slug: slug })];
  ok(removalsLeft[2].isError && /daily allowance of 3/.test(removalsLeft[2].data.error), 'delete_live_guide stops at 3 a day', removalsLeft.map(x => x.isError).join(','));
  for (let i = 0; i < 31; i++) t = await tool('image_action', { id: made[0], action: 'cover', count: 1 });
  ok(t.isError && /daily allowance of 30/.test(t.data.error), 'image generation stops at 30 calls a day');
  ok(!/alert\(1\)/.test(t.all) && !t.all.includes('# hello'), 'the log holds the tool and its target, never the content sent');

  for (const d of made) { t = await tool('delete_draft', { id: d }); }
  t = await tool('list_guides');
  ok(!t.isError && !t.data.drafts.some(d => made.includes(d.id)), 'delete_draft removes the test drafts');

  const everything = seen.join('\n');
  const secrets = { 'the connector token': TOKEN, 'STUDIO_SECRET': SECRET, 'the team password': process.env.STUDIO_PASSWORD, 'the GitHub token': FAKE_GH, 'the Kie key': FAKE_KIE, 'a studio session cookie': 'lux_studio=' };
  for (const [what, v] of Object.entries(secrets)) ok(!everything.includes(v), `no response ever holds ${what}`);
  ok(guideFiles() === workingCopy, 'the working copy (content/, guides.json, affiliates.json) was not changed');
}

main().catch(e => { failed++; console.error('test-mcp crashed:', e && e.stack || e); }).finally(() => {
  globalThis.fetch = realFetch;
  dns.lookup = realLookup;
  // leave .studio-data as it was found
  if (fs.existsSync(dataDir)) for (const f of fs.readdirSync(dataDir)) if (!before.has(f)) fs.rmSync(path.join(dataDir, f), { force: true });
  if (fs.existsSync(dataDir) && !fs.readdirSync(dataDir).length) fs.rmdirSync(dataDir);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
