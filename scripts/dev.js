#!/usr/bin/env node
'use strict';
// Local preview: builds, serves /site, rebuilds when content, templates or
// guides.json change, and runs netlify/functions/*.js at /.netlify/functions/<name>
// so the phone opt-in can be tested end to end without the Netlify CLI. The Guide Studio's
// edge function (netlify/edge-functions/studio-ai.js) runs at /studio/api/ai, its UI at /studio/.
//
//   npm run dev            → http://localhost:8888
//   PORT=3000 npm run dev
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ROOT, SITE_DIR, CONTENT_DIR, TEMPLATES_DIR, loadEnv } = require('./lib/config');
const { build } = require('./build');

loadEnv();
const PORT = Number(process.env.PORT) || 8888;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml'
};

function rebuild() {
  try { build(); } catch (e) { console.error('build failed:', e.message); }
}

async function runFunction(name, req, res, url) {
  const dir = path.join(ROOT, 'netlify', 'functions');
  const v2 = path.join(dir, name + '.mjs'), v1 = path.join(dir, name + '.js');
  let body = ''; for await (const chunk of req) body += chunk;
  try {
    if (fs.existsSync(v2)) {
      // Functions v2: default export (Request) => Response. Cache-bust the import so edits apply.
      const mod = await import(pathToFileURL(v2).href + '?t=' + Date.now());
      const request = new Request(url.href, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
      const out = await mod.default(request, {});
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
      return;
    }
    if (!fs.existsSync(v1)) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('No such function: ' + name); }
    delete require.cache[require.resolve(v1)];
    const out = await require(v1).handler({
      httpMethod: req.method, headers: req.headers, path: url.pathname,
      queryStringParameters: Object.fromEntries(url.searchParams), body
    }, {});
    res.writeHead(out.statusCode || 200, { 'content-type': 'application/json', ...(out.headers || {}) });
    res.end(out.body || '');
  } catch (e) {
    console.error(`function ${name} threw:`, e);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message }));
  }
}

// Edge functions: default export (Request) => Response, with Netlify.env as on Netlify.
// The response body is streamed through (the studio AI sends progress lines while it works).
globalThis.Netlify = globalThis.Netlify || { env: { get: k => process.env[k] } };
async function runEdge(file, req, res, url) {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  try {
    const mod = await import(pathToFileURL(path.join(ROOT, 'netlify', 'edge-functions', file)).href + '?t=' + Date.now());
    const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    const request = new Request(url.href, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const out = await mod.default(request, {});
    res.writeHead(out.status, Object.fromEntries(out.headers));
    if (!out.body) return res.end();
    const reader = out.body.getReader();
    res.on('close', () => reader.cancel().catch(() => {}));
    for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(Buffer.from(value)); }
    res.end();
  } catch (e) {
    console.error(`edge function ${file} threw:`, e);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message }));
  }
}

function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (!path.extname(p) && fs.existsSync(path.join(SITE_DIR, p + '.html'))) p += '.html';   // clean URLs, as Netlify serves them
  const file = path.normalize(path.join(SITE_DIR, p));
  if (!file.startsWith(SITE_DIR)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found: ' + p); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

rebuild();
http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/.netlify/functions/')) return runFunction(url.pathname.split('/').pop().replace(/[^\w-]/g, ''), req, res, url);
  if (url.pathname === '/studio/api/ai') return runEdge('studio-ai.js', req, res, url);
  if (url.pathname === '/studio/mcp') return runFunction('studio-mcp', req, res, url);   // the MCP connector (Grok agent)
  if (url.pathname === '/studio') { res.writeHead(301, { location: '/studio/' }); return res.end(); }
  serveStatic(req, res, url);
}).listen(PORT, '127.0.0.1', () =>   // this machine only: off Netlify there is no sign-in rate limit
 console.log(`\nLifeuntox guides → http://localhost:${PORT}\n(serving site/, functions at /.netlify/functions/*, rebuilding on change)\n`));

let timer;
for (const dir of [CONTENT_DIR, TEMPLATES_DIR]) {
  if (fs.existsSync(dir)) fs.watch(dir, { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(rebuild, 150); });
}
fs.watch(path.join(ROOT, 'guides.json'), () => { clearTimeout(timer); timer = setTimeout(rebuild, 150); });
