// Guide Studio sign-in. One shared team password (env STUDIO_PASSWORD).
//   GET    → { ok, signedIn }            is this browser signed in?
//   POST   { password } → sets the cookie   (5 tries per 15 minutes per IP; every failure, including
//          the rate limit, gets the same 401 'sign_in_failed', so the response tells an attacker nothing)
//   DELETE → signs out
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const studio = require('./lib/studio.js');
const { rateLimit } = require('./lib/ratelimit.js');
const { allowedOrigin } = require('./lib/beehiiv.js');

export const config = { path: '/.netlify/functions/studio-login' };

export default async (req) => {
  if (req.method === 'GET') return studio.json(200, { ok: true, signedIn: studio.guard(req) === null, configured: !!process.env.STUDIO_PASSWORD });
  if (req.headers.get('x-studio') !== '1' || !allowedOrigin({ headers: req.headers })) return studio.json(403, { ok: false, error: 'csrf' });
  if (req.method === 'DELETE') return studio.json(200, { ok: true }, { 'set-cookie': studio.logoutCookie(req) });
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  if (!process.env.STUDIO_PASSWORD) return studio.json(503, { ok: false, error: 'STUDIO_PASSWORD is not set on the server' });
  const failed = () => studio.json(401, { ok: false, error: 'sign_in_failed' });
  if (await rateLimit(req, 'studio-login', 5, 900)) return failed();
  const body = await studio.readBody(req, 10000);
  if (!body || !studio.passwordMatches(body.password)) return failed();
  return studio.json(200, { ok: true }, { 'set-cookie': studio.loginCookie(req) });
};
