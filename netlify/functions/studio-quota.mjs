// Guide Studio AI quota. The AI edge function (/studio/api/ai) calls this before every Claude request,
// passing the caller's own cookie, so a leaked or misused session cannot run up the Anthropic bill.
//   POST {} → 200 { ok, session, team }  or 429 { ok:false, error }
// Two counters in the studio Blobs store, both updated atomically (ETag conditional writes, see
// studio.store.update), so parallel requests cannot slip past them:
//   - per sign-in session (keyed by a hash of the cookie, never the cookie itself): 30 an hour, 100 a day
//   - for the whole team, whatever the sessions: 60 an hour, 200 a day (signing in again does not reset it)
// Netlify's two code-based rate-limit rules are already used (subscribe, phone-save), so these are counters.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const crypto = require('crypto');
const studio = require('./lib/studio.js');

export const config = { path: '/.netlify/functions/studio-quota' };

export const LIMITS = { session: { hour: 30, day: 100 }, team: { hour: 60, day: 200 } };

// Adds one call to the counter at `key` unless that would pass a limit. Returns the reason when refused.
async function take(key, limits, who) {
  const now = Date.now();
  const hour = Math.floor(now / 3600000), day = Math.floor(now / 86400000);
  let refused = null;
  await studio.store.update(key, q => {
    q = q || {};
    const h = q.hour === hour ? q.h : 0, d = q.day === day ? q.d : 0;
    if (h >= limits.hour) { refused = `AI limit reached: ${limits.hour} requests an hour ${who}. Try again next hour.`; return undefined; }
    if (d >= limits.day) { refused = `AI limit reached: ${limits.day} requests a day ${who}. Try again tomorrow.`; return undefined; }
    refused = null;
    return { hour, h: h + 1, day, d: d + 1 };
  });
  return refused;
}

export default async (req) => {
  const denied = studio.guard(req);
  if (denied) return denied;
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  const session = crypto.createHash('sha256').update(String(studio.cookieValue(req))).digest('hex').slice(0, 32);
  try {
    const team = await take('quota/team.json', LIMITS.team, 'for the team');
    if (team) return studio.json(429, { ok: false, error: team });
    const mine = await take(`quota/${session}.json`, LIMITS.session, 'per sign-in');
    if (mine) return studio.json(429, { ok: false, error: mine });
    return studio.json(200, { ok: true });
  } catch (e) {
    if (e && e.expose) return studio.json(e.status || 503, { ok: false, error: e.message });   // "The studio is busy…"
    // Name only a status code or the error's class (BlobsInternalError, TimeoutError…), never its message text.
    const code = (String(e && e.message).match(/\b([45]\d\d)\b/) || [])[1];
    const why = code ? `status ${code}` : String((e && e.name) || 'error').replace(/[^A-Za-z]/g, '').slice(0, 40);
    console.error('The AI quota check failed', why);
    return studio.json(502, { ok: false, error: `the usage counters could not be saved (${why})` });
  }
};
