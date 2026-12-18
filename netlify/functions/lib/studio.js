'use strict';
// Shared helpers for the Guide Studio functions (netlify/functions/studio-*.mjs).
//
//   Sign-in   one shared team password (env STUDIO_PASSWORD). A successful login sets an
//             HttpOnly, SameSite=Strict cookie holding an expiry and its HMAC; every studio
//             request checks it. The HMAC key is STUDIO_SECRET, or derived from the password
//             when that is unset (so changing the password signs everyone out).
//             netlify/edge-functions/studio-ai.js checks the same cookie with WebCrypto.
//   CSRF      mutating requests must carry the header "x-studio: 1" (a cross-site form
//             cannot set it) and, when present, a same-site Origin.
//   Storage   Netlify Blobs store "studio" (drafts, images, the link library). Off Netlify
//             (npm run dev) the same keys live as files in .studio-data/ (gitignored).
//   GitHub    publish and "edit a live guide" use the GitHub API (env GITHUB_TOKEN,
//             GITHUB_REPO, STUDIO_BRANCH). Without a token, local dev reads and writes the
//             working copy instead.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { allowedOrigin } = require('./beehiiv.js');

const ON_LAMBDA = !!(process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT);
const ROOT = path.resolve(__dirname, '..', '..', '..');
const COOKIE = 'lux_studio';
const SESSION_DAYS = 7;
const REPO = () => process.env.GITHUB_REPO || 'lifeuntox-sudo/lifeuntox-guides';
const BRANCH = () => process.env.STUDIO_BRANCH || 'main';

// ---------- responses ----------
function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extraHeaders }
  });
}
async function readBody(req, max = 5 * 1024 * 1024) {
  let text;
  try { text = await req.text(); } catch (e) { return null; }
  if (!text || text.length > max) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch (e) { return null; }
}

// ---------- errors ----------
// Upstream services (Kie.ai, GitHub, Claude) can echo request details in their error bodies, so their
// messages never reach the browser: the response names only the service and the HTTP status, and the
// log holds only the status. Errors the studio raises on purpose are marked safe to show.
const safeError = (msg, status = 400) => Object.assign(new Error(msg), { expose: true, status });
function failResponse(e, what) {
  const status = (e && !e.expose && e.status) || ((String(e && e.message).match(/HTTP (\d{3})/) || [])[1]) || '';
  if (e && e.expose) return json(e.status || 400, { ok: false, error: e.message });
  console.error(`${what} failed`, status ? `status ${status}` : (e && e.name) || 'error');
  return json(502, { ok: false, error: `${what} failed${status ? ` (status ${status})` : ''}. Try again in a minute.` });
}

// ---------- sign-in ----------
function secret() {
  if (process.env.STUDIO_SECRET) return process.env.STUDIO_SECRET;
  if (!process.env.STUDIO_PASSWORD) return null;
  return crypto.createHash('sha256').update('lux-studio:' + process.env.STUDIO_PASSWORD).digest('hex');
}
function sign(payload) { return crypto.createHmac('sha256', secret()).update(payload).digest('hex'); }
function makeToken() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const payload = `v1.${exp}`;
  return `${payload}.${sign(payload)}`;
}
function cookieValue(req) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? m[1] : null;
}
function validToken(tok) {
  if (!tok || !secret()) return false;
  const m = tok.match(/^(v1\.(\d+))\.([a-f0-9]{64})$/);
  if (!m || Number(m[2]) < Date.now() / 1000) return false;
  const a = Buffer.from(sign(m[1]), 'hex'), b = Buffer.from(m[3], 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function passwordMatches(given) {
  const want = process.env.STUDIO_PASSWORD;
  if (!want || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest(), b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}
function sessionCookie(req, tok, maxAge) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}
const loginCookie = req => sessionCookie(req, makeToken(), SESSION_DAYS * 86400);
const logoutCookie = req => sessionCookie(req, '', 0);

// Returns a Response to send back when the request is not allowed, or null when it is.
function guard(req) {
  if (!secret()) return json(503, { ok: false, error: 'STUDIO_PASSWORD is not set on the server' });
  if (!validToken(cookieValue(req))) return json(401, { ok: false, error: 'signed_out' });
  if (!['GET', 'HEAD'].includes(req.method)) {
    if (req.headers.get('x-studio') !== '1') return json(403, { ok: false, error: 'csrf' });
    if (!allowedOrigin(req)) return json(403, { ok: false, error: 'origin' });
  }
  return null;
}

// ---------- storage ----------
// A fresh client for every call, never kept in a variable: the Blobs token Netlify hands a function belongs to
// the invocation, and a client cached in a warm instance goes on sending it after it has expired, which
// Blobs answers with 502 "Failed to decode token" until the instance is recycled (10 Dec 2026 outage).
const blobs = () => require('@netlify/blobs').getStore({ name: 'studio', consistency: 'strong' });
// Errors worth trying again: Blobs server errors, throttling, and an expired or undecodable token.
const transient = e => !!e && (/decode token/i.test(String(e.message)) ||
  (e.name === 'BlobsInternalError' && (!e.status || e.status >= 500 || [401, 403, 429].includes(e.status))));
// Runs fn(freshStore), trying up to 3 times in all, about a quarter to three quarters of a second apart.
async function withRetry(fn) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(blobs()); }
    catch (e) {
      if (attempt >= 2 || !transient(e)) throw e;
      console.error('blobs retry', attempt + 1, e && e.status ? `status ${e.status}` : (e && e.name) || 'error');
      await new Promise(r => setTimeout(r, 250 * (attempt + 1) + Math.random() * 200));
    }
  }
}
const LOCAL_DIR = path.join(ROOT, '.studio-data');
const localFile = key => path.join(LOCAL_DIR, key.replace(/[^a-zA-Z0-9._-]/g, c => (c === '/' ? '__' : '_')));

const store = {
  async getJSON(key) {
    if (ON_LAMBDA) return (await withRetry(b => b.get(key, { type: 'json' }))) || null;
    try { return JSON.parse(fs.readFileSync(localFile(key), 'utf8')); } catch (e) { return null; }
  },
  async setJSON(key, value) {
    if (ON_LAMBDA) return withRetry(b => b.setJSON(key, value));
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    fs.writeFileSync(localFile(key), JSON.stringify(value));
  },
  // Atomic read-modify-write: fn(current or null) → next value, or undefined to leave it unchanged.
  // On Netlify it uses ETag conditional writes and retries, so parallel requests cannot all read the
  // same counter value. Returns the value written (or the current one when fn returned undefined).
  async update(key, fn) {
    if (!ON_LAMBDA) {
      // Read, change and write with no await in between, so requests in the same process cannot interleave.
      let cur = null;
      try { cur = JSON.parse(fs.readFileSync(localFile(key), 'utf8')); } catch (e) { /* missing */ }
      const next = fn(cur);
      if (next === undefined) return cur;
      fs.mkdirSync(LOCAL_DIR, { recursive: true });
      fs.writeFileSync(localFile(key), JSON.stringify(next));
      return next;
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      // Every attempt re-reads the value and its ETag, so a retried write never uses an old ETag.
      const cur = await withRetry(b => b.getWithMetadata(key, { type: 'json' }));
      const next = fn(cur ? cur.data : null);
      if (next === undefined) return cur ? cur.data : null;
      const res = await withRetry(b => b.setJSON(key, next, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true }));
      if (res && res.modified) return next;
      await new Promise(r => setTimeout(r, 20 + Math.random() * 80));
    }
    throw safeError('The studio is busy. Try again in a moment.', 503);
  },
  async getBin(key) {
    if (ON_LAMBDA) { const ab = await withRetry(b => b.get(key, { type: 'arrayBuffer' })); return ab ? Buffer.from(ab) : null; }
    try { return fs.readFileSync(localFile(key)); } catch (e) { return null; }
  },
  async setBin(key, buf) {
    if (ON_LAMBDA) return withRetry(b => b.set(key, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    fs.writeFileSync(localFile(key), buf);
  },
  async del(key) {
    if (ON_LAMBDA) return withRetry(b => b.delete(key));
    try { fs.unlinkSync(localFile(key)); } catch (e) { /* already gone */ }
  },
  async list(prefix) {
    if (ON_LAMBDA) { const { blobs: items } = await withRetry(b => b.list({ prefix })); return items.map(b => b.key); }
    if (!fs.existsSync(LOCAL_DIR)) return [];
    const p = prefix.replace(/\//g, '__');
    return fs.readdirSync(LOCAL_DIR).filter(f => f.startsWith(p)).map(f => f.replace(/__/g, '/'));
  }
};

// ---------- drafts ----------
const newId = () => crypto.randomBytes(8).toString('hex');
const draftKey = id => `drafts/${id}.json`;
async function getDraft(id) { return /^[a-f0-9]{16}$/.test(String(id)) ? store.getJSON(draftKey(id)) : null; }
async function saveDraft(d) { d.updated = new Date().toISOString(); await store.setJSON(draftKey(d.id), d); return d; }
// Atomic change to a stored draft: fn(current) mutates it (return false to leave it unchanged). Every
// write to an existing draft goes through here, so two requests at once (a Kie poll while an upload
// lands, an autosave while a photo is placed) never overwrite each other's change. fn may run more
// than once on Netlify (ETag retries), so it must only change the draft it is given.
async function updateDraft(id, fn) {
  if (!/^[a-f0-9]{16}$/.test(String(id))) return null;
  let gone = false;
  const out = await store.update(draftKey(id), cur => {
    if (!cur) { gone = true; return undefined; }
    if (fn(cur) === false) return undefined;
    cur.updated = new Date().toISOString();
    return cur;
  });
  return gone ? null : out;
}

// The link library: Blobs copy (newest) seeded from the deployed affiliates.json.
async function getLibrary() {
  const saved = await store.getJSON('library/affiliates.json');
  if (saved) return saved;
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'affiliates.json'), 'utf8')); } catch (e) { return []; }
}
const setLibrary = list => store.setJSON('library/affiliates.json', list);

// Files that exist under site/ in the deployed build (written by scripts/build.js).
let manifest = null;
function siteFileExists(rel) {
  rel = String(rel).replace(/^\/+/, '');
  if (!manifest) {
    try { manifest = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'studio', 'assets.json'), 'utf8'))); }
    catch (e) { manifest = new Set(); }
  }
  // The 'site/' folder name is joined from pieces on purpose. Written as path.join(ROOT, 'site', rel),
  // Netlify's file tracing reads it as a read of the whole site/ folder and bundles site/assets
  // (about 250 MB) into every studio function, which made deploys fail with "exceeds the maximum size of 250 MB".
  return manifest.has(rel) || (!ON_LAMBDA && fs.existsSync(path.join(ROOT, ['site', rel].join('/'))));
}

// ---------- GitHub ----------
const hasGitHub = () => !!process.env.GITHUB_TOKEN;
async function gh(pathname, init = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO()}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'lifeuntox-guide-studio', ...(init.body ? { 'Content-Type': 'application/json' } : {})
    },
    signal: AbortSignal.timeout(20000)
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(`GitHub ${pathname} → ${r.status}: ${body && body.message}`); e.status = r.status; throw e; }
  return body;
}
// Text of a repo file on the studio branch, or null if missing.
async function repoText(rel) {
  if (!hasGitHub()) { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (e) { return null; } }
  try {
    const f = await gh(`/contents/${rel.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(BRANCH())}`);
    return Buffer.from(f.content, 'base64').toString('utf8');
  } catch (e) { if (e.status === 404) return null; throw e; }
}

module.exports = {
  ON_LAMBDA, ROOT, REPO, BRANCH, json, readBody, safeError, failResponse, cookieValue, guard, passwordMatches, loginCookie, logoutCookie,
  store, newId, getDraft, saveDraft, updateDraft, getLibrary, setLibrary, siteFileExists, hasGitHub, gh, repoText
};
