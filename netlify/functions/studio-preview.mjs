// Guide Studio preview: the draft rendered by the build's own renderer, plus the check-guide results.
//   POST { id, md? } → { html, checks, fails, warns, words, readMin, slug }
//   md (optional) previews unsaved text; the draft's pending images still apply.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const studio = require('./lib/studio.js');
const { renderDraft } = require('./lib/studio-render.js');

export const config = { path: '/.netlify/functions/studio-preview' };

export default async (req) => {
  const denied = studio.guard(req);
  if (denied) return denied;
  if (req.method !== 'POST') return studio.json(405, { ok: false, error: 'method' });
  const b = await studio.readBody(req);
  if (!b) return studio.json(400, { ok: false, error: 'json' });
  const d = await studio.getDraft(b.id);
  if (!d) return studio.json(404, { ok: false, error: 'not_found' });
  const draft = typeof b.md === 'string' ? { ...d, md: b.md } : d;
  const r = await renderDraft(draft);
  return studio.json(200, { ok: true, html: r.html, checks: r.checks, fails: r.fails, warns: r.warns, words: r.words, readMin: r.readMin, slug: r.slug });
};
