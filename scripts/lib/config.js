'use strict';
// Shared paths and environment loading for every script in /scripts.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(ROOT, 'site');
const CONTENT_DIR = path.join(ROOT, 'content');
const TEMPLATES_DIR = path.join(ROOT, 'templates');
const COVERS_DIR = path.join(SITE_DIR, 'assets', 'covers');
const DEFAULT_SITE_URL = 'https://guides.lifeuntox.com';

// Sponsor placements. true = every built page carries the NOTOXCHEF header
// lockup, the :::promo card and the :::cta block (with their banner images).
// false = all of them are left out; guides keep their :::promo and :::cta
// blocks in Markdown so they are ready to switch back on with one rebuild.
const PARTNER_PLACEMENTS = false;

// Seasonal look for the NOTOXCHEF boxes (:::promo and :::cta). 'christmas' = evergreen
// and gold: velvet green card, gold foil frame and button, three gold-strung baubles on
// the top edge (option 10 of mockup/christmas-ad-options.html, chosen 2026-12-08).
// '' = the everyday look. Layout and copy are the same either way. Set it back to ''
// after the holidays.
const PARTNER_THEME = 'christmas';

// Email gate. true = everything after :::gate is blurred until the reader subscribes.
// false = every guide renders fully unlocked. Switched off 2026-11-27, back on 2026-12-07,
// both at the user's request. Guides keep their :::gate lines either way.
const EMAIL_GATE = true;

// What the gate covers. true = the whole guide sits behind the gate: no readable preview,
// the email form comes straight after the header and every guide uses one gate heading.
// false = the reader gets everything before the :::gate line first (the old preview), and
// the gate heading is the guide's own (":::gate Get the other 8 brands, free").
// Set to true 2026-12-13 at the user's request. Guides keep their :::gate lines either way.
const GATE_COVERS_ALL = true;

// Untox app boxes (guides with `placements: untox`). false = the build leaves out both
// boxes (:::promo and :::cta) on every Untox guide; the blocks stay in the Markdown.
// Switched off 2026-12-07 at the user's request, until they say otherwise.
const UNTOX_PLACEMENTS = false;

// Untox app placements (guides with `placements: untox`). One place for every guide:
//   calendar: the date tile in the first box (:::promo): month, day and a short note.
//             Left out automatically once the day after `date` has passed, or set it to null.
//   promoFlag / ctaFlag: the pill labels on the top edge of each box.
//   spotsLeft: replaces {{UNTOX_SPOTS}} anywhere in a guide's Markdown. Read it from
//             untox.app/founding and update it before every rebuild during the launch.
//   url: the default button link. note: the fine print under the second box's button.
const UNTOX = {
  calendar: { date: '2026-12-01', note: 'Closes 7 am PST' },
  promoFlag: "You're invited",
  ctaFlag: 'Private Founding Beta',
  spotsLeft: '486',
  url: 'https://untox.app/founding',
  note: 'Untox is built by the Lifeuntox team. The private beta is iPhone only.'
};

// Reads .env (if present) into process.env without overriding values already set.
function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  if (typeof process.loadEnvFile === 'function') { process.loadEnvFile(file); return; }
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

// Absolute site origin, no trailing slash. Netlify exposes URL (production) and
// DEPLOY_PRIME_URL (deploy previews); SITE_URL overrides both.
function siteUrl() {
  const u = process.env.SITE_URL || process.env.DEPLOY_PRIME_URL || process.env.URL || DEFAULT_SITE_URL;
  return u.replace(/\/+$/, '');
}

module.exports = { ROOT, SITE_DIR, CONTENT_DIR, TEMPLATES_DIR, COVERS_DIR, DEFAULT_SITE_URL, PARTNER_PLACEMENTS, PARTNER_THEME, EMAIL_GATE, GATE_COVERS_ALL, UNTOX_PLACEMENTS, UNTOX, loadEnv, siteUrl };
