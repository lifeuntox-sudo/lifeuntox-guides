'use strict';
// The affiliate link library (affiliates.json at the repo root): one entry per product
//   { id, brand, product, productUrl, url, program, added }
// `url` is the affiliate link written into guides. Any link in a guide whose URL is in
// the library renders with rel="sponsored nofollow noopener" and makes the page carry
// the affiliate disclosure under the meta line. The studio adds entries; publishing
// commits the file.
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./config');

const FILE = path.join(ROOT, 'affiliates.json');
let override = null;

function load() {
  if (override) return override;
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return []; }
}
// The studio passes its own (newer) library for previews and checks.
function setLibrary(list) { override = Array.isArray(list) ? list : null; }

const norm = u => String(u || '').trim().replace(/#.*$/, '').replace(/\/+$/, '');
function urlSet() { return new Set(load().map(a => norm(a.url)).filter(Boolean)); }
function isAffiliate(url, set = urlSet()) { return set.has(norm(url)); }

// Links that look like affiliate links (so the lint can insist they are in the library).
const AFFILIATE_PATTERNS = /(amzn\.to\/|amazon\.[a-z.]+\/.*[?&]tag=|shareasale\.com|awin1\.com|anrdoezrs\.net|jdoqocy\.com|tkqlhce\.com|dpbolvw\.net|kqzyfj\.com|go\.skimresources\.com|go\.redirectingat\.com|rstyle\.me|shopmy\.us|linksynergy\.com|click\.linksynergy|pntra\.com|pjtra\.com|sjv\.io|[?&](irclickid|aff_id|affid|affiliate|ref_id|rfsn|sca_ref|utm_medium=affiliate)=|\/ref\/[a-z0-9_-]+\/?$)/i;
const looksAffiliate = url => AFFILIATE_PATTERNS.test(String(url || ''));

module.exports = { FILE, load, setLibrary, urlSet, isAffiliate, looksAffiliate, norm };
