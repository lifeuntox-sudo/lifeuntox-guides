'use strict';
// Kie.ai (Nano Banana Pro) client shared by make-cover, make-banner and the studio.
//
// API (docs.kie.ai, read 2026-09-11):
//   POST https://api.kie.ai/api/v1/jobs/createTask   { model:"nano-banana-pro", input:{ prompt, image_input[], aspect_ratio, resolution, output_format } }
//   GET  https://api.kie.ai/api/v1/jobs/recordInfo?taskId=…   data.state ∈ waiting|queuing|generating|success|fail; data.resultJson → {"resultUrls":[…]}
//   POST https://api.kie.ai/api/file-base64-upload   { base64Data, uploadPath, fileName } → data.fileUrl (temporary, ~24h)
// Env: KIE_API_KEY
const API = 'https://api.kie.ai/api/v1';
// Documented host first; the older host is kept as a fallback because the docs list both.
const UPLOAD_APIS = ['https://api.kie.ai/api/file-base64-upload', 'https://kieai.redpandaai.co/api/file-base64-upload'];
const MODEL = 'nano-banana-pro';
const POLL_MS = 5000;
const TIMEOUT_MS = 8 * 60 * 1000;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(pathname, init = {}) {
  const r = await fetch(`${API}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.KIE_API_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(60000)
  });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body || body.code !== 200) throw new Error(`Kie.ai ${pathname} → HTTP ${r.status}: ${body ? (body.msg || JSON.stringify(body)) : 'no body'}`);
  return body.data;
}

// Uploads an image buffer as a temporary reference; returns its URL.
async function uploadImage(buf, fileName, mime = 'image/png') {
  const b64 = buf.toString('base64');
  let lastErr = '';
  for (const endpoint of UPLOAD_APIS) {
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.KIE_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Data: `data:${mime};base64,${b64}`, uploadPath: 'lifeuntox', fileName }),
        signal: AbortSignal.timeout(60000)
      });
      const body = await r.json().catch(() => null);
      const url = body && body.data && (body.data.downloadUrl || body.data.fileUrl);
      if (r.ok && url) return url;
      lastErr = `HTTP ${r.status} ${body ? JSON.stringify(body).slice(0, 200) : ''} at ${endpoint}`;
    } catch (e) { lastErr = `${e.message} at ${endpoint}`; }
  }
  throw new Error(`upload of ${fileName} failed: ${lastErr}`);
}

// input: { prompt, aspect_ratio, resolution, output_format, image_input? }. Returns the taskId.
async function createTask(input) {
  const data = await api('/jobs/createTask', { method: 'POST', body: JSON.stringify({ model: MODEL, input }) });
  if (!data || !data.taskId) throw new Error('createTask returned no taskId');
  return data.taskId;
}

// One status read: { state, url?, credits?, ms?, error? }.
async function getTask(taskId) {
  const d = await api(`/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`);
  const state = d.state || '';
  if (state === 'success') {
    let urls = [];
    try { urls = JSON.parse(d.resultJson || '{}').resultUrls || []; } catch (e) { /* fallthrough */ }
    if (!urls.length) return { state: 'fail', error: `success but no resultUrls (${d.resultJson})` };
    return { state, url: urls[0], credits: d.creditsConsumed, ms: d.costTime, progress: d.progress };
  }
  if (state === 'fail') return { state, error: `generation failed ${d.failCode || ''} ${d.failMsg || ''}`.trim() };
  return { state, progress: d.progress };
}

// Polls until success or fail. onState(state, progress) is called when the state changes.
async function waitForTask(taskId, label, onState) {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < TIMEOUT_MS) {
    const t = await getTask(taskId);
    if (t.state !== last) { if (onState) onState(t.state, t.progress); last = t.state; }
    if (t.state === 'success') return { url: t.url, credits: t.credits, ms: t.ms };
    if (t.state === 'fail') throw new Error(`${label}: ${t.error}`);
    await sleep(POLL_MS);
  }
  throw new Error(`${label}: timed out after ${TIMEOUT_MS / 60000} minutes (taskId ${taskId})`);
}

async function download(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download failed HTTP ${r.status} for ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

module.exports = { API, MODEL, api, uploadImage, createTask, getTask, waitForTask, download, sleep };
