#!/usr/bin/env node
'use strict';
// Link check and product image SSRF guard: 192.0.0.0/16 handling.
// scripts/test-security.js cannot be changed through the Guide Studio connector (its leak-scan
// fixtures look like an API key), so these checks live here.
//
//   node scripts/test-link-guard.js
//
// Uses IP-literal URLs and a stubbed fetch, so no DNS or network is needed.
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://localhost:8888';
const PASSWORD = 'test-only-' + require('crypto').randomBytes(8).toString('hex');
for (const k of ['GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'KIE_API_KEY', 'AWS_LAMBDA_FUNCTION_NAME', 'LAMBDA_TASK_ROOT']) delete process.env[k];
process.env.STUDIO_PASSWORD = PASSWORD;
process.env.STUDIO_SECRET = 'test-only-' + require('crypto').randomBytes(16).toString('hex');

let passed = 0, failed = 0;
const ok = (cond, msg, detail) => { if (cond) { passed++; console.log('  ok    ' + msg); } else { failed++; console.log('  FAIL  ' + msg + (detail ? ' (' + detail + ')' : '')); } };

async function main() {
  const load = rel => import(pathToFileURL(path.join(ROOT, rel)).href).then(m => m.default);
  const login = await load('netlify/functions/studio-login.mjs');
  const links = await load('netlify/functions/studio-links.mjs');
  const lr = await login(new Request(BASE + '/.netlify/functions/studio-login', { method: 'POST', headers: { 'x-studio': '1', origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) }));
  const cookie = (lr.headers.get('set-cookie') || '').split(';')[0];
  ok(lr.status === 200 && cookie, 'signed in to the studio', lr.status);

  const check = async urls => {
    const out = [];
    for (let i = 0; i < urls.length; i += 5) {
      const r = await links(new Request(BASE + '/.netlify/functions/studio-links', { method: 'POST', headers: { cookie, 'x-studio': '1', origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'check', urls: urls.slice(i, i + 5) }) }));
      out.push(...(((await r.json()).results) || []));
    }
    return out;
  };

  console.log('Link checks (192.0.0.0/16)');
  const realFetch = globalThis.fetch;
  let seen = [];
  try {
    globalThis.fetch = async u => { seen.push(String(u)); return new Response(null, { status: 200 }); };
    // redgoldtomatoes.com (WordPress VIP, Automattic 192.0.64.0/18) resolves to 192.0.66.39; redgold.com redirects there.
    const pub = ['https://192.0.66.39/', 'https://192.0.1.1/', 'https://192.0.3.1/', 'https://[::ffff:192.0.66.39]/'];
    const pc = await check(pub);
    ok(pc.length === 4 && pc.every(r => r.ok === true && r.status === 200) && seen.length === 4,
      'public addresses in 192.0.0.0/16 (192.0.66.39, Automattic) pass the link check', JSON.stringify(pc));

    const priv = ['https://192.0.0.1/', 'https://192.0.0.255/', 'https://192.0.2.1/', 'https://192.0.2.254/',
      'https://[::ffff:192.0.2.1]/', 'https://[::ffff:127.0.0.1]/', 'https://[::ffff:7f00:1]/', 'https://[::ffff:a9fe:a9fe]/',
      'https://127.0.0.1/', 'https://169.254.169.254/', 'https://10.0.0.1/', 'https://172.16.0.1/', 'https://192.168.1.1/',
      'https://100.64.0.1/', 'https://198.18.0.1/', 'https://0.0.0.0/', 'https://[::1]/'];
    seen = [];
    const pr = await check(priv);
    ok(pr.length === priv.length && pr.every(r => r.ok === false && r.status === 'not a public https address') && seen.length === 0,
      '192.0.0.0/24, 192.0.2.0/24 and the private, loopback, link-local, CGNAT and benchmark ranges are still refused without a request', JSON.stringify(pr.map(r => r.status)));

    // every redirect hop is checked again, so a hop into reserved 192.0.0.0/24 is still refused
    seen = [];
    globalThis.fetch = async u => { seen.push(String(u)); return String(u) === 'https://93.184.215.14/rg' ? new Response(null, { status: 301, headers: { location: 'https://192.0.0.1/' } }) : new Response(null, { status: 200 }); };
    const rh = await check(['https://93.184.215.14/rg', 'https://93.184.215.14/ok']);
    ok(rh[0] && rh[0].ok === false && rh[0].status === 'not a public https address' && !seen.includes('https://192.0.0.1/') && rh[1] && rh[1].ok === true,
      'a redirect hop to reserved 192.0.0.1 is still refused', JSON.stringify(rh));
  } finally { globalThis.fetch = realFetch; }

  console.log('Product image guard (192.0.0.0/16)');
  const pi = require('../netlify/functions/lib/product-image.js');
  ok(pi.privateAddress('192.0.66.39') === false && pi.privateAddress('192.0.1.1') === false && pi.privateAddress('::ffff:c000:4227') === false,
    'public 192.0.0.0/16 addresses (192.0.66.39, Automattic) are allowed');
  ok(['192.0.0.1', '192.0.2.1', '::ffff:192.0.2.1', '::ffff:c000:0201', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '10.0.0.5', '127.0.0.1', '169.254.169.254', '100.64.3.4', '198.18.0.1', '192.168.1.1']
    .every(ip => pi.privateAddress(ip) === true), '192.0.0.0/24, 192.0.2.0/24 and private or loopback addresses, IPv4-mapped hex included, are still refused');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
