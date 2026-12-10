// Lifeuntox Guide Studio (team only). Plain JS, no build step.
// Talks to netlify/functions/studio-*.mjs and the AI edge function at /studio/api/ai.
'use strict';
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const FN = '/.netlify/functions/';
  const state = { draft: null, preview: null, library: [], taxonomy: null, saveTimer: null, previewTimer: null, dirty: false, busy: false, slotMsg: {} };

  // ---------- helpers ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'on' + (bad ? ' bad' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, bad ? 7000 : 3000);
  }
  async function api(name, body, method) {
    const opts = { method: method || (body ? 'POST' : 'GET'), headers: { 'x-studio': '1' }, credentials: 'same-origin' };
    if (body) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(FN + name, opts);
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (r.status === 401 && j.error === 'signed_out') { show('login'); throw new Error('Signed out'); }
    if (!r.ok || j.ok === false) { const e = new Error(j.error || `HTTP ${r.status}`); e.body = j; throw e; }
    return j;
  }
  // The AI edge function streams JSON lines: pings while it works, then done or error.
  async function ai(body, onTick) {
    const r = await fetch('/studio/api/ai', { method: 'POST', credentials: 'same-origin', headers: { 'x-studio': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) {
      const j = await r.json().catch(() => ({})); if (r.status === 401) show('login');
      // A bare 502 or 504 is the hosting answering for a function that gave no response at all (our own
      // errors carry readable text). Say so plainly; never retry here, a retry could spend quota twice.
      if (!j.error && (r.status === 502 || r.status === 504)) throw new Error(`The AI service did not answer (HTTP ${r.status}). Try again in a minute; if it repeats, tell the team.`);
      throw new Error(j.error || `HTTP ${r.status}`);
    }
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        const m = JSON.parse(line);
        if (m.t === 'ping' && onTick) onTick(m.s);
        if (m.t === 'error') throw new Error(m.error);
        if (m.t === 'done') return m;
      }
      if (done) throw new Error('The AI connection closed before it finished. Try again.');
    }
  }
  const fmt = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  function busy(on, label) {
    state.busy = on;
    $$('#viewEditor button, #newForm button').forEach(b => { b.disabled = on; });
    if (!on) publishInfo();   // Publish stays disabled while any check FAILs
    $('#aiState').textContent = label || '';
  }
  const fileToBase64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]+,/, '')); r.onerror = rej; r.readAsDataURL(f); });
  // Resizes an image in the browser to a PNG (ads 1200×1200 centre crop, covers 1200×1600). Read through a
  // data: URL (the studio CSP allows no blob: images); the server checks the PNG bytes and re-encodes it.
  const MAX_UPLOAD = 4.3 * 1024 * 1024;   // Netlify caps a function request at 6 MB, base64 included
  function resizeImage(file, w, h) {
    return new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onerror = () => rej(new Error('That file could not be read'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const s = Math.max(w / img.width, h / img.height), sw = w / s, sh = h / s;
          c.getContext('2d').drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
          const b64 = c.toDataURL('image/png').replace(/^data:[^,]+,/, '');
          if (b64.length * 0.75 > MAX_UPLOAD) return rej(new Error('That image is too detailed to upload as a PNG (over 4.3 MB at full size). Try a simpler or smaller image.'));
          res(b64);
        };
        img.onerror = () => rej(new Error('That file is not an image the browser can read'));
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }
  // In-article photos and product shots: JPEG or PNG only (checked by their first bytes; WebP, GIF and AVIF too for
  // photos the server fetched), drawn on white and scaled to fit maxW×maxH keeping the shape, then sent as a PNG
  // under `limit` bytes (smaller if needed). The server checks the PNG again and re-encodes it, so only pixels
  // reach the site. `file` is any Blob (a picked File, or the bytes the 'fetch' action returned).
  async function sniffImage(file, fetched) {
    const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v);
    const ascii = (i, n) => String.fromCharCode(...b.slice(i, i + n));
    const webp = ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP', gif = /^GIF8[79]a$/.test(ascii(0, 6));
    // AVIF: an ISO-BMFF ftyp box naming avif or avis (major or compatible brand), as lib/product-image.js checks.
    let avif = false;
    if (fetched && ascii(4, 4) === 'ftyp') {
      const h = new Uint8Array(await file.slice(0, 64).arrayBuffer()), size = Math.min(((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0, h.length);
      for (let i = 8; i + 4 <= size; i += 4) { const brand = String.fromCharCode(...h.slice(i, i + 4)); if (i !== 12 && (brand === 'avif' || brand === 'avis')) avif = true; }
    }
    if (!jpg && !png && !(fetched && (webp || gif || avif))) throw new Error(`${file.name || 'The fetched image'} is not a JPEG or PNG file`);
  }
  function fitImage(file, maxW, maxH, limit, fetched) {
    return sniffImage(file, fetched).then(() => new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onerror = () => rej(new Error('That file could not be read'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          for (const k of [1, 0.85, 0.7, 0.55]) {
            const s = Math.min(1, (maxW * k) / img.width, (maxH * k) / img.height);
            const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
            const b64 = c.toDataURL('image/png').replace(/^data:[^,]+,/, '');
            if (b64.length * 0.75 <= limit) return res(b64);
          }
          rej(new Error('That image is too detailed to upload. Try a smaller or simpler photo.'));
        };
        img.onerror = () => rej(new Error('That file is not an image the browser can read'));
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    }));
  }
  // The preview iframe is fully sandboxed (opaque origin), so it cannot send the studio cookie. Images that
  // are not published yet are fetched here, with the cookie, and inlined as data: URLs before display.
  const pendingCache = new Map();
  const blobToDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); });
  async function inlinePending(html) {
    const urls = [...new Set(html.match(/\/\.netlify\/functions\/studio-image\?id=[a-f0-9]+&(?:amp;)?path=[^"'\s)<>]+/g) || [])];
    for (const u of urls) {
      if (!pendingCache.has(u)) {
        try {
          const r = await fetch(u.replace(/&amp;/g, '&'), { credentials: 'same-origin' });
          const type = r.headers.get('content-type') || '';
          pendingCache.set(u, r.ok && /^image\/(png|jpeg)$/.test(type) ? await blobToDataUrl(await r.blob()) : '');
        } catch (e) { pendingCache.set(u, ''); }
      }
      html = html.split(u).join(pendingCache.get(u) || '#');
    }
    // On localhost (npm run dev) Chrome's Private Network Access rule stops the opaque-origin frame from
    // loading anything from localhost, so the site's own images are inlined too. On Netlify they load
    // normally through <base href="/">.
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      const RX = /(["'\s(,])(assets\/[\w./-]+\.(?:png|jpe?g|gif|webp|svg))(?=["'\s),])/g;
      const paths = [...new Set([...html.matchAll(RX)].map(m => m[2]))];
      await Promise.all(paths.filter(p => !pendingCache.has(p)).map(async p => {
        try {
          const r = await fetch('/' + p);
          pendingCache.set(p, r.ok && /^image\//.test(r.headers.get('content-type') || '') ? await blobToDataUrl(await r.blob()) : '');
        } catch (e) { pendingCache.set(p, ''); }
      }));
      html = html.replace(RX, (m, pre, p) => pre + (pendingCache.get(p) || p));
    }
    return html;
  }
  function frontmatter(md) {
    const m = String(md).match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/); const o = {};
    if (m) for (const l of m[1].split(/\r?\n/)) { const kv = l.match(/^([\w-]+):\s*(.*?)\s*(#.*)?$/); if (kv) o[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1'); }
    return o;
  }

  // ---------- views ----------
  function show(view) {
    for (const v of ['Login', 'Home', 'Editor']) $('#view' + v).hidden = v.toLowerCase() !== view;
    $('#barNav').hidden = view === 'login';
    const le = $('#loadErr'); if (le) le.remove();
  }
  async function route() {
    const id = new URLSearchParams(location.search).get('draft');
    const s = await fetch(FN + 'studio-login', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({}));
    if (!s.signedIn) { show('login'); if (s.configured === false) $('#loginErr').textContent = 'STUDIO_PASSWORD is not set on the server yet.'; return; }
    if (id) return openEditor(id);
    return openHome();
  }
  // A failed route (a draft or the list would not load) is always shown, never swallowed.
  window.addEventListener('popstate', () => route().catch(err => toast(err.message, true)));
  function go(url) { history.pushState(null, '', url); route().catch(err => toast(err.message, true)); }

  // ---------- sign in ----------
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault(); $('#loginErr').textContent = '';
    try { await api('studio-login', { password: e.target.password.value }); e.target.reset(); route(); }
    catch (err) { $('#loginErr').textContent = err.message === 'sign_in_failed' ? 'Sign-in failed. Check the password. After 5 tries, wait 15 minutes.' : err.message; }
  });
  $('#signOut').addEventListener('click', async () => { await api('studio-login', {}, 'DELETE').catch(() => {}); show('login'); });
  $('#navHome').addEventListener('click', e => { e.preventDefault(); go('/studio/'); });

  // ---------- home ----------
  async function openHome() {
    show('home');
    const [d, l] = await Promise.all([api('studio-drafts'), api('studio-links')]);
    state.library = l.library;
    state.taxonomy = { categories: d.categories || [], tags: d.tags || [] };
    $('#draftList').innerHTML = d.drafts.length ? d.drafts.map(x => `<li><a href="/studio/?draft=${esc(x.id)}" data-go>${esc(x.title)}</a>
      <span class="meta">${x.published ? '<span class="pill live">published</span> ' : x.source === 'live' ? '<span class="pill">live guide</span> ' : ''}${esc(x.code)} · ${x.cat ? esc(x.cat) + " · " : ""}${new Date(x.updated).toLocaleString()}</span></li>`).join('')
      : '<li class="muted">No drafts yet.</li>';
    $('#liveSelect').innerHTML = d.live.map(g => `<option value="${esc(g.slug)}">${esc(g.title)} (${esc(g.code)})</option>`).join('');
    renderLibrary();
  }
  // The categories and tags in use, for the AI to pick the guide's own from (loaded with the home page, or here).
  async function taxonomy() {
    if (!state.taxonomy) {
      const d = await api('studio-drafts').catch(() => null);
      if (d) state.taxonomy = { categories: d.categories || [], tags: d.tags || [] };
    }
    return state.taxonomy || { categories: [], tags: [] };
  }
  function renderLibrary() {
    $('#libList').innerHTML = state.library.length ? state.library.map(a => `<li><span><b>${esc(a.brand)}</b> ${esc(a.product)}<br><a href="${esc(a.url)}" rel="noopener noreferrer" target="_blank">${esc(a.url)}</a></span>
      <span class="meta">${esc(a.program || '')} <button type="button" class="btn ghost small" data-unlib="${esc(a.url)}">Remove</button></span></li>`).join('') : '<li class="muted">Empty. Links are added from a draft’s Products tab.</li>';
  }
  document.addEventListener('click', async e => {
    const a = e.target.closest('a[data-go]'); if (a) { e.preventDefault(); go(a.getAttribute('href')); return; }
    const un = e.target.closest('[data-unlib]');
    if (un && confirm('Remove this link from the library? Guides already published keep it until they are republished.')) {
      state.library = (await api('studio-links', { action: 'remove', url: un.dataset.unlib })).library; renderLibrary();
    }
  });
  $('#liveForm').addEventListener('submit', async e => {
    e.preventDefault();
    try { const { draft } = await api('studio-drafts', { action: 'open-live', slug: $('#liveSelect').value }); go('/studio/?draft=' + draft.id); }
    catch (err) { toast(err.message, true); }
  });
  $('#advType').addEventListener('change', () => {
    const t = $('#advType').value; $('#advMore').hidden = t === 'none' || t === 'untox';
    $$('#advMore [data-adv="sponsor"]').forEach(el => { el.hidden = t !== 'sponsor'; });
  });
  function advertiserFrom(f) {
    return { type: f.advType.value, sponsor: f.sponsor.value.trim(), palette: f.palette.value, url1: f.url1.value.trim(), url2: f.url2.value.trim(), offer: f.offer.value.trim() };
  }
  $('#newForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, mode = (e.submitter && e.submitter.value) || 'ai';
    $('#newErr').textContent = '';
    const advertiser = advertiserFrom(f);
    if (advertiser.type === 'sponsor' && !advertiser.sponsor) { $('#newErr').textContent = 'Name the sponsor brand.'; return; }
    const pdfFile = f.pdf.files[0];
    if (pdfFile && pdfFile.size > 10 * 1024 * 1024) { $('#newErr').textContent = 'The PDF is over 10 MB.'; return; }
    const brief = { title: f.title.value.trim(), code: f.code.value.trim(), advertiser, notes: f.notes.value.trim() };
    busy(true);
    try {
      const { draft } = await api('studio-drafts', { action: 'new', ...brief, brief: { ...brief, hasPdf: !!pdfFile } });
      if (mode === 'blank') { f.reset(); go('/studio/?draft=' + draft.id); return; }
      $('#newErr').textContent = 'Writing the guide with research. This takes a few minutes; keep this tab open.';
      const pdf = pdfFile ? await fileToBase64(pdfFile) : null;
      const out = await ai({ task: 'draft', brief, scaffold: draft.md, library: state.library, taxonomy: await taxonomy(), pdf, text: f.text.value }, s => { $('#newErr').textContent = `Writing the guide with research… ${fmt(s)} (keep this tab open)`; });
      await api('studio-drafts', { action: 'save', id: draft.id, md: out.md });
      if (out.photos && out.photos.images && out.photos.images.length) await api('studio-image', { action: 'plan', id: draft.id, plan: out.photos }).catch(() => {});
      f.reset(); $('#newErr').textContent = '';
      history.pushState(null, '', '/studio/?draft=' + draft.id);
      await openEditor(draft.id, { autoFix: true });
    } catch (err) { $('#newErr').textContent = err.message; }
    finally { busy(false); }
  });

  // ---------- editor ----------
  // A draft that would not load: say so, lock the editor and never let an autosave run. Without this the
  // editor showed an empty box and the next keystroke autosaved it over the real draft.
  function loadFailed(id, err) {
    state.draft = null; state.loadFailed = true; state.dirty = false;
    $('#viewEditor').hidden = true;
    const box = document.createElement('div');
    box.id = 'loadErr'; box.setAttribute('role', 'alert');
    box.style.cssText = 'margin:24px auto;max-width:640px;padding:16px 20px;border:2px solid #b3261e;border-radius:8px;background:#fdecea;color:#601410';
    box.innerHTML = `<p><b>This draft could not be loaded.</b> ${esc(err.message)}</p><p>Nothing has been changed or saved. Editing is switched off so the draft cannot be overwritten.</p><p><button type="button" class="btn" id="loadRetry">Try again</button> <a href="/studio/" data-go>Back to drafts</a></p>`;
    $('#viewEditor').parentNode.insertBefore(box, $('#viewEditor'));
    $('#loadRetry').addEventListener('click', () => openEditor(id).catch(e => toast(e.message, true)));
    toast('Could not load this draft. Editing is switched off so nothing is overwritten.', true);
  }
  async function openEditor(id, opts = {}) {
    clearTimeout(state.saveTimer); clearTimeout(state.previewTimer);
    state.draft = null; state.dirty = false; state.loadFailed = false; state.slotMsg = {};
    show('editor'); $('#md').value = ''; $('#md').readOnly = true; $('#saveState').textContent = 'Loading…';
    let draft;
    for (let i = 0; ; i++) {   // up to 3 tries, 0.5 s then 1.5 s apart: a passing storage hiccup is not shown as a failure
      try { ({ draft } = await api('studio-drafts?id=' + encodeURIComponent(id))); break; }
      catch (err) {
        if (err.message === 'Signed out') throw err;
        if (i < 2 && !(err.body && err.body.error === 'not_found')) { await new Promise(r => setTimeout(r, 500 + i * 1000)); continue; }
        loadFailed(id, err); return;
      }
    }
    $('#md').readOnly = false;
    state.draft = draft; state.dirty = false; state.slotMsg = {};
    if (!state.library.length) state.library = (await api('studio-links')).library;
    $('#md').value = draft.md;
    setTitle(); syncAdvertiser();
    $('#saveState').textContent = draft.published ? `Published ${new Date(draft.published.at).toLocaleString()}` : 'Saved';
    renderProducts(); renderSlots(); renderCandidates(); pollCandidates();
    $('#pubInfo').textContent = '';
    await refreshPreview();
    if (opts.autoFix && state.preview && state.preview.fails) await reviseWithAI('', true);
  }
  function setTitle() { const fm = frontmatter($('#md').value); $('#edTitle').textContent = fm.title || 'Draft'; document.title = `${fm.title || 'Draft'} · Guide Studio`; }
  function syncAdvertiser() {
    const fm = frontmatter($('#md').value);
    $('#edAdv').value = fm.placements === 'untox' ? 'untox' : fm.placements === 'none' ? 'none' : fm.sponsor ? 'sponsor' : 'notoxchef';
  }
  $('#md').addEventListener('input', () => {
    if (!state.draft || state.loadFailed) return;
    state.dirty = true; $('#saveState').textContent = 'Editing…';
    clearTimeout(state.saveTimer); state.saveTimer = setTimeout(save, 1200);
    clearTimeout(state.previewTimer); state.previewTimer = setTimeout(refreshPreview, 1500);
  });
  // The editor line the cursor is on: real photos and cards go in after that paragraph.
  function trackCursor() {
    const ta = $('#md'), n = ta.value.slice(0, ta.selectionStart).split('\n').length, line = (ta.value.split('\n')[n - 1] || '').trim();
    state.cursorLine = n;
    $('#cursorHint').textContent = `Now: after line ${n}${line ? ` (“${line.slice(0, 50)}${line.length > 50 ? '…' : ''}”)` : ''}.`;
  }
  for (const ev of ['click', 'keyup', 'select', 'focus']) $('#md').addEventListener(ev, trackCursor);
  window.addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
  // The server refuses a save that would cut a long draft to under half its size. Say so, and offer "Save anyway",
  // which only the user can press: the editor never sends force: true by itself.
  function shrinkRefused(err) {
    state.dirty = true;
    const s = $('#saveState'); s.textContent = err.message + ' ';
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'btn ghost small'; btn.textContent = 'Save anyway';
    btn.addEventListener('click', () => { if (confirm('Save this much shorter text over the stored draft? The stored version cannot be recovered afterwards.')) save(0, true); });
    s.appendChild(btn);
    toast('Save refused: the text is much shorter than the stored draft. The stored draft was not changed.', true);
  }
  async function save(attempt = 0, force = false) {
    if (!state.draft || state.loadFailed) return;
    const md = $('#md').value;
    try { const { draft } = await api('studio-drafts', { action: 'save', id: state.draft.id, md, ...(force === true ? { force: true } : {}) }); state.draft = draft; if ($('#md').value === md) { state.dirty = false; $('#saveState').textContent = 'Saved'; } setTitle(); }
    catch (err) {
      if (err.body && err.body.code === 'shrink_refused') return shrinkRefused(err);   // not a passing error: no retry
      state.dirty = true;   // still unsaved: keep the leave-page warning
      // A failed autosave tries again 3 times, 5 s apart; typing starts a fresh autosave and resets the count.
      if (attempt < 3 && err.message !== 'Signed out') {
        $('#saveState').textContent = 'Not saved: ' + err.message + '. Trying again…';
        clearTimeout(state.saveTimer); state.saveTimer = setTimeout(() => save(attempt + 1), 5000);
      } else $('#saveState').textContent = 'Not saved: ' + err.message + '. Your text is still in the box; do not close this page.';
    }
  }
  async function setMd(md) { $('#md').value = md; state.dirty = true; await save(); syncAdvertiser(); await refreshPreview(); }
  async function refreshPreview() {
    if (!state.draft) return;
    try {
      const p = await api('studio-preview', { id: state.draft.id, md: $('#md').value });
      state.preview = p;
      $('#preview').srcdoc = (p.html && await inlinePending(p.html)) || '<p style="font-family:sans-serif;padding:20px">Nothing to preview yet: the frontmatter needs a slug.</p>';
      $('#readTime').textContent = p.words ? `${p.words} words · ${p.readMin} min read` : '';
      $('#checkCount').textContent = p.fails ? `(${p.fails} FAIL)` : p.warns ? `(${p.warns} WARN)` : '✓';
      $('#checkCount').className = p.fails ? 'bad' : '';
      $('#checkList').innerHTML = p.checks.map(c => `<li class="${esc(c.level)}"><b>${esc(c.level)}</b>${esc(c.m)}${c.l ? ` <button type="button" class="btn ghost small" data-line="${c.l}">line ${c.l}</button>` : ''}</li>`).join('') || '<li class="ok">All checks pass.</li>';
      publishInfo();
    } catch (err) { toast('Preview failed: ' + err.message, true); }
  }
  $('#checkList').addEventListener('click', e => {
    const b = e.target.closest('[data-line]'); if (!b) return;
    // check lines count from the top of the file (frontmatter included)
    const ta = $('#md'), n = Number(b.dataset.line), lines = ta.value.split('\n');
    const pos = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
    ta.focus(); ta.setSelectionRange(pos, pos + (lines[n - 1] || '').length);
    ta.scrollTop = Math.max(0, (n - 5) * 21);
  });
  $('#phoneView').addEventListener('change', e => $('#preview').classList.toggle('phone', e.target.checked));
  $$('.tabs button').forEach(b => b.addEventListener('click', () => {
    $$('.tabs button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    $$('.tab').forEach(t => { t.hidden = t.id !== 'tab-' + b.dataset.tab; });
    if (b.dataset.tab === 'publish') publishInfo();
  }));
  $('#edAdv').addEventListener('change', async () => {
    const type = $('#edAdv').value;
    const a = { type };
    if (type === 'sponsor') { a.sponsor = prompt('Sponsor brand name (shown as the mark in both boxes):', frontmatter($('#md').value).sponsor || ''); if (!a.sponsor) { syncAdvertiser(); return; } a.palette = prompt('Box colours: evergreen, crimson, frost or ice', 'evergreen'); }
    if (type === 'notoxchef' && !confirm('NOTOXCHEF ads go only on guides the team named NOTOXCHEF for. Continue?')) { syncAdvertiser(); return; }
    await save();
    const { draft } = await api('studio-drafts', { action: 'advertiser', id: state.draft.id, advertiser: a });
    state.draft = draft; $('#md').value = draft.md; state.dirty = false; syncAdvertiser(); refreshPreview();
    toast('Advertiser changed. Ask the AI to rewrite the two boxes for it if needed.');
  });
  $('#delDraft').addEventListener('click', async () => {
    if (!confirm('Delete this draft and its unpublished images? A published guide stays live.')) return;
    await api('studio-drafts', { action: 'delete', id: state.draft.id }); state.dirty = false; go('/studio/');
  });

  // Block toolbar: inserts a block at the cursor.
  const SNIPPETS = {
    h2: '\n## Heading\n\nWhy this section matters, in one sentence.\n',
    h3: '\n### Brand or item name\n\n',
    insight: '\n:::insight Title\nA finding that changes how the reader sees the topic.\n:::\n',
    warn: '\n:::warn What to avoid\nThe exact words to look for, then what to do.\n:::\n',
    checks: '\n:::checks Verified A | Verified B | Verified C\n',
    buy: '\n:::buy\nWhere to buy: [Store](https://)\n:::\n',
    table: '\n:::table\n| Store | Brand | Why |\n|---|---|---|\n| | | |\n:::\n',
    protocol: '\n:::protocol\nWhat to do this week.\n\n1. First step.\n2. Second step.\n3. Third step.\n:::\n',
    gate: '\n:::gate Get the rest of this guide, free\n',
    link: '[link text](https://)'
  };
  $('#toolbar').addEventListener('click', e => {
    const b = e.target.closest('[data-ins]'); if (!b) return;
    const ta = $('#md'), s = ta.selectionStart, snip = SNIPPETS[b.dataset.ins];
    ta.setRangeText(snip, s, ta.selectionEnd, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
  });

  // ---------- AI revise ----------
  async function reviseWithAI(instruction, auto) {
    if (state.busy) return;
    await save();
    busy(true, auto ? 'Fixing the FAIL lines…' : 'Revising…');
    try {
      const out = await ai({ task: 'revise', md: $('#md').value, instruction, checks: state.preview ? state.preview.checks : [], library: state.library, taxonomy: await taxonomy() },
        s => { $('#aiState').textContent = `${auto ? 'Fixing the FAIL lines' : 'Revising'}… ${fmt(s)}`; });
      await setMd(out.md);
      toast(state.preview && state.preview.fails ? `Revised. ${state.preview.fails} FAIL line${state.preview.fails === 1 ? '' : 's'} left.` : 'Revised. All checks pass.');
    } catch (err) { toast('AI: ' + err.message, true); }
    finally { busy(false); }
  }
  $('#aiForm').addEventListener('submit', e => { e.preventDefault(); const v = e.target.instruction.value.trim(); if (!v) return; reviseWithAI(v).then(() => { e.target.instruction.value = ''; }); });
  $('#fixFails').addEventListener('click', () => reviseWithAI(''));

  // ---------- products ----------
  const inLibrary = p => state.library.find(a => a.url === p.libraryMatch) || state.library.find(a => p.productUrl && a.productUrl === p.productUrl);
  function renderProducts() {
    const list = (state.draft && state.draft.products) || [];
    $('#productList').innerHTML = list.map((p, i) => {
      const lib = inLibrary(p);
      // Settled: the guide already links it through our library. The server never researches these and
      // never offers a swap; only the product-page case keeps a button, to put the affiliate link in.
      if (p.settled) return `<div class="prod" data-i="${i}">
        <h3>${esc(p.brand)} ${esc(p.name)} <span class="keep">Library link: kept</span></h3>
        ${p.guideLine ? `<div>Linked as: <q>${esc(p.guideLine)}</q></div>` : ''}
        <p>${esc(p.why)}</p>
        ${lib && p.linked === 'page' ? `<p><span class="pill live">In the library</span> ${esc(lib.url)} <button type="button" class="btn ghost small" data-use="${i}">Use in guide</button></p>` : ''}
      </div>`;
      return `<div class="prod" data-i="${i}">
        <h3>${esc(p.brand)} ${esc(p.name)} <span class="${p.verdict === 'swap' ? 'swap' : 'keep'}">${p.verdict === 'swap' ? 'Better pick than the guide’s' : 'Guide’s pick holds'}</span></h3>
        ${p.guideLine ? `<div>Fits: <q>${esc(p.guideLine)}</q>${p.currentPick && p.verdict === 'swap' ? ` (now: ${esc(p.currentPick)})` : ''}</div>` : ''}
        <p>${esc(p.why)}</p>
        ${p.evidence.length ? `<ul>${p.evidence.map(e => `<li><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.label || e.url)}</a></li>`).join('')}</ul>` : ''}
        ${p.productUrl ? `<div>Product page: <a href="${esc(p.productUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.productUrl)}</a></div>` : ''}
        ${p.programs.length ? `<div class="muted">Likely programs: ${esc(p.programs.join(', '))}</div>` : ''}
        ${lib ? `<p><span class="pill live">In the library</span> ${esc(lib.url)} <button type="button" class="btn ghost small" data-use="${i}">Use in guide</button></p>`
          : `<div class="row"><input placeholder="Affiliate link (https://)" data-aff="${i}"><input placeholder="Program" data-prog="${i}" value="${esc(p.programs[0] || '')}"><button type="button" class="btn small" data-addlib="${i}">Save to library</button></div>`}
      </div>`;
    }).join('');
  }
  $('#runProducts').addEventListener('click', async () => {
    await save(); busy(true, 'Researching products…');
    try {
      // The server reads the link library itself and skips every product the guide already links through it.
      const out = await ai({ task: 'products', md: $('#md').value }, s => { $('#aiState').textContent = `Researching products… ${fmt(s)}`; });
      const { draft } = await api('studio-drafts', { action: 'save', id: state.draft.id, products: out.products });
      state.draft = draft; renderProducts();
      const kept = out.products.filter(p => p.settled).length;
      toast(out.allLinked ? out.message : `${out.products.length - kept} recommendations researched${kept ? `, ${kept} library ${kept === 1 ? 'link' : 'links'} kept` : ''}.`);
    } catch (err) { toast('AI: ' + err.message, true); }
    finally { busy(false); }
  });
  // Swaps the guide's link to the product for the affiliate link (site/studio/linkmatch.js).
  // The same product page is swapped at once; another page on the brand's site, or a link
  // that names the brand, is swapped after the user confirms which link it is.
  async function useInGuide(p, url) {
    const md = $('#md').value;
    const r = StudioLinks.matchProductLink(md, p, url);
    if (r.how === 'already') { toast('The guide already uses this affiliate link.'); return; }
    if (r.how === 'page') {
      await setMd(StudioLinks.applyLinks(md, r.matches, url));
      toast(r.matches.length > 1 ? `${r.matches.length} links replaced in the guide.` : 'Link replaced in the guide.');
      return;
    }
    if (r.how) {
      const l = r.matches[0];
      if (confirm(`Replace the guide's link on “${l.text}”\n${l.url}\nwith the affiliate link?`)) {
        await setMd(StudioLinks.applyLinks(md, r.matches, url)); toast('Link replaced in the guide.');
        return;
      }
    }
    await navigator.clipboard.writeText(url).catch(() => {});
    if (r.tied.length > 1) toast(`The guide links ${r.tied.length} places that could be this product (${r.tied.map(l => `“${l.text}”`).join(', ')}). The affiliate link is on your clipboard: paste it over the right one.`);
    else if (r.how) toast('Left the guide as it was. The affiliate link is on your clipboard.');
    else toast('The guide does not link this product yet. The affiliate link is on your clipboard: paste it where the product is named.');
  }
  $('#productList').addEventListener('click', async e => {
    const add = e.target.closest('[data-addlib]'), use = e.target.closest('[data-use]');
    if (add) {
      const i = Number(add.dataset.addlib), p = state.draft.products[i];
      const url = $(`[data-aff="${i}"]`).value.trim();
      if (!/^https:\/\//.test(url)) { toast('Paste the https affiliate link first.', true); return; }
      try {
        state.library = (await api('studio-links', { action: 'add', entry: { brand: p.brand, product: p.name, url, program: $(`[data-prog="${i}"]`).value.trim(), productUrl: p.productUrl } })).library;
        p.libraryMatch = url; renderProducts();
        await api('studio-drafts', { action: 'save', id: state.draft.id, products: state.draft.products });
        if (confirm('Saved to the library. Replace the product link in the guide with it now?')) await useInGuide(p, url);
      } catch (err) { toast(err.message, true); }
    }
    if (use) { const p = state.draft.products[Number(use.dataset.use)]; await useInGuide(p, inLibrary(p).url); }
  });

  // ---------- images ----------
  const slotsOf = () => ((state.draft && state.draft.photoPlan && state.draft.photoPlan.slots) || []);
  function candHtml(d, c) {
    const chosen = c.chosenAs && (d.images || {})[c.chosenAs];
    const needsReview = c.kind === 'card' || c.kind === 'product';
    const review = !needsReview || c.state !== 'ready' ? '' : `<label class="inline review"><input type="checkbox" data-review="${esc(c.cid)}"${chosen ? ' checked' : ''}>
      ${c.kind === 'card' ? 'Both photos show' : 'The photo shows'} the front of the right product (I checked)</label>`;
    return `<div class="cand${chosen ? ' chosen' : ''}">
      ${c.state === 'ready' ? `<img src="${FN}studio-image?id=${esc(d.id)}&cid=${esc(c.cid)}" alt="">` : `<div class="wait">${c.state === 'fail' ? esc(c.error || 'Failed') : 'Generating…'}</div>`}
      ${c.alt && c.kind !== 'photo' ? `<div class="where">${esc(c.alt)}</div>` : ''}${review}
      <div class="row">${c.state === 'ready' ? `<button type="button" class="btn small" data-choose="${esc(c.cid)}"${needsReview && !chosen ? ' disabled' : ''}>${chosen ? 'In the guide' : 'Use this'}</button>` : ''}
      <button type="button" class="btn ghost small" data-discard="${esc(c.cid)}">Remove</button></div>
      ${chosen ? `<div class="where">${esc(c.chosenAs)}</div>` : ''}</div>`;
  }
  function renderCandidates() {
    const d = state.draft; if (!d) return;
    const all = d.candidates || [];
    for (const kind of ['cover', 'promo', 'cta']) $('#cand-' + kind).innerHTML = all.filter(c => c.kind === kind).map(c => candHtml(d, c)).join('');
    $('#cand-card').innerHTML = all.filter(c => (c.kind === 'card' || c.kind === 'product') && !c.sid).map(c => candHtml(d, c)).join('');
    $('#cand-photo').innerHTML = all.filter(c => c.kind === 'photo' && !c.sid).map(c => candHtml(d, c)).join('');
    for (const sl of slotsOf()) {
      const box = $(`#slotc-${sl.sid}`); if (!box) continue;
      const mine = all.filter(c => c.sid === sl.sid);
      box.innerHTML = mine.map(c => candHtml(d, c)).join('');
      const btn = $(`[data-gen="${sl.sid}"]`);
      if (btn) btn.textContent = genLabel(sl, mine.length > 0);
      const msg = $(`#slotmsg-${sl.sid}`), m = state.slotMsg[sl.sid];
      if (msg) { msg.textContent = m ? m.text : ''; msg.className = 'slotmsg small' + (m && m.bad ? ' bad' : ''); }
    }
  }
  const genLabel = (sl, again) => (sl.kind === 'product' || sl.kind === 'card' ? (again ? 'Get again' : 'Get photos') : (again ? 'Generate again' : 'Generate photo'));
  // A newer draft from the server replaces the one held here; an older one (a slow reply overtaken by a
  // later one, as when Generate all runs several slots at once) is ignored.
  function applyDraft(draft) {
    if (state.draft && state.draft.updated && draft.updated && draft.updated < state.draft.updated) return false;
    state.draft = draft; return true;
  }
  // The photo plan: one form per slot. Typing saves the plan (debounced) without redrawing the forms.
  const ASPECTS = ['3:2', '4:3', '16:9', '1:1', '4:5', '2:3'];
  const KIND_LABEL = { photo: 'AI photo', product: 'Product photo', card: 'Comparison card' };
  const itemFields = (key, it, legend) => `<fieldset><legend>${legend}</legend>
      <input data-f="${key}.brand" value="${esc(it.brand)}" maxlength="80" placeholder="Brand" aria-label="${legend} brand">
      <input data-f="${key}.name" value="${esc(it.name)}" maxlength="160" placeholder="Product name" aria-label="${legend} name">
      <input data-f="${key}.page" value="${esc(it.page)}" maxlength="1000" placeholder="https:// product page" aria-label="${legend} product page">
      <input data-f="${key}.alt_pages" value="${esc((it.alt_pages || []).join(' '))}" maxlength="2100" placeholder="https:// other retailer pages (optional, up to 2, space between)" aria-label="${legend} other retailer pages">
      <input data-f="${key}.image" value="${esc(it.image)}" maxlength="1000" placeholder="https:// image link (optional)" aria-label="${legend} image link"></fieldset>`;
  function renderSlots() {
    const plan = (state.draft && state.draft.photoPlan) || { style: '', slots: [] };
    const none = { brand: '', name: '', page: '', alt_pages: [], image: '' };
    $('#photoStyle').value = plan.style || '';
    $('#slots').innerHTML = plan.slots.map(sl => { const k = sl.kind || 'photo'; return `<div class="slot" data-sid="${esc(sl.sid)}" data-kind="${k}">
      <div class="row">
        <label>Kind <select data-f="kind">${Object.keys(KIND_LABEL).map(x => `<option value="${x}"${x === k ? ' selected' : ''}>${KIND_LABEL[x]}</option>`).join('')}</select></label>
        <label>Name <input data-f="name" value="${esc(sl.name)}" maxlength="40"></label>
        <label${k === 'photo' ? '' : ' hidden'}>Shape <select data-f="aspect">${ASPECTS.map(a => `<option${a === sl.aspect ? ' selected' : ''}>${a}</option>`).join('')}</select></label>
        <label class="grow">Goes after (a heading, or the first words of a paragraph) <input data-f="after" value="${esc(sl.after)}" maxlength="200"></label>
      </div>
      <label>Alt text <input data-f="alt" value="${esc(sl.alt)}" maxlength="200"></label>
      <label${k === 'photo' ? '' : ' hidden'}>Photo subject <textarea data-f="prompt" rows="2" maxlength="1500">${esc(sl.prompt)}</textarea></label>
      <div class="pair"${k === 'product' ? '' : ' hidden'}>${itemFields('product', sl.product || none, 'Product')}</div>
      <div class="pair"${k === 'card' ? '' : ' hidden'}>${itemFields('usual', sl.usual || none, 'Usual pick')}${itemFields('swap', sl.swap || none, 'Cleaner swap')}</div>
      <label${k === 'photo' ? ' hidden' : ''}>Caption (optional) <input data-f="caption" value="${esc(sl.caption || '')}" maxlength="120"></label>
      <div class="row"><button type="button" class="btn small" data-gen="${esc(sl.sid)}">${genLabel(sl, (state.draft.candidates || []).some(c => c.sid === sl.sid))}</button>
        <button type="button" class="btn ghost small" data-rmslot="${esc(sl.sid)}">Remove from the plan</button>
        <span class="muted small">${sl.path && (state.draft.images || {})[sl.path] ? 'In the guide: ' + esc(sl.path) : ''}</span></div>
      <div class="slotmsg small" id="slotmsg-${esc(sl.sid)}" role="status"></div>
      <div class="cands${k === 'photo' ? '' : ' wide'}" id="slotc-${esc(sl.sid)}"></div></div>`; }).join('') || '<p class="muted small">No photos planned yet.</p>';
  }
  function planFromForm() {
    return { style: $('#photoStyle').value, images: $$('#slots .slot').map(el => {
      const o = { sid: el.dataset.sid };
      $$('[data-f]', el).forEach(i => { const [a, b] = i.dataset.f.split('.'); if (b) (o[a] = o[a] || {})[b] = i.value; else o[a] = i.value; });
      return o;
    }) };
  }
  let planTimer;
  async function savePlan(plan, redraw) {
    clearTimeout(planTimer);
    const { draft } = await api('studio-image', { action: 'plan', id: state.draft.id, plan: plan || planFromForm() });
    if (!applyDraft(draft)) state.draft.photoPlan = draft.photoPlan;
    if (redraw) { renderSlots(); renderCandidates(); }
  }
  $('#tab-images').addEventListener('input', e => {
    if (!e.target.closest('#slots [data-f], #photoStyle')) return;
    clearTimeout(planTimer); planTimer = setTimeout(() => savePlan().catch(err => toast('Photo plan: ' + err.message, true)), 800);
  });
  $('#tab-images').addEventListener('change', e => {
    if (e.target.closest('#slots [data-f="kind"]')) { savePlan(undefined, true).catch(err => toast('Photo plan: ' + err.message, true)); return; }
    const r = e.target.closest('[data-review]');
    if (r) { const btn = $(`[data-choose="${r.dataset.review}"]`); if (btn) btn.disabled = !r.checked; }
  });
  $('#addSlot').addEventListener('click', () => savePlan({ ...planFromForm(), images: [...planFromForm().images, { name: 'photo', aspect: '3:2', after: '', alt: '', prompt: '' }] }, true).catch(err => toast(err.message, true)));
  $('#planPhotos').addEventListener('click', async () => {
    if (slotsOf().length && !confirm('Replace the current photo plan with a new one from the AI? Photos already in the guide stay.')) return;
    await save(); busy(true, 'Planning the photos…');
    try {
      const products = ((state.draft && state.draft.products) || []).map(p => ({ brand: p.brand, name: p.name, productUrl: p.productUrl }));
      const out = await ai({ task: 'photos', md: $('#md').value, products }, s => { $('#aiState').textContent = `Planning the photos… ${fmt(s)}`; });
      await savePlan(out.photos, true);
      toast(`${out.photos.images.length} images planned. Generate all, or one at a time.`);
    } catch (err) { toast('AI: ' + err.message, true); }
    finally { busy(false); }
  });
  let polling = false;
  async function pollCandidates() {
    if (polling) return; polling = true;
    try {
      while (state.draft && (state.draft.candidates || []).some(c => c.state === 'pending')) {
        await new Promise(r => setTimeout(r, 6000));
        for (const c of state.draft.candidates.filter(x => x.state === 'pending')) {
          const { draft } = await api('studio-image', { action: 'poll', id: state.draft.id, cid: c.cid });
          applyDraft(draft); renderCandidates();
        }
      }
    } catch (err) { toast('Image: ' + err.message, true); }
    finally { polling = false; }
  }
  async function imageAction(body, label) {
    await save();
    try {
      $('#aiState').textContent = label || '';
      const { draft } = await api('studio-image', { id: state.draft.id, ...body });
      if (!applyDraft(draft)) return;
      if (draft.md !== $('#md').value) { $('#md').value = draft.md; state.dirty = false; refreshPreview(); }
      renderCandidates(); pollCandidates();
    } catch (err) { toast('Image: ' + err.message, true); }
    finally { $('#aiState').textContent = ''; }
  }
  $('#genCover').addEventListener('click', () => imageAction({ action: 'cover', count: 3, note: $('#coverNote').value }, 'Starting the covers…'));
  $('#genPromo').addEventListener('click', () => imageAction({ action: 'banner', kind: 'promo', campaign: $('#campPromo').value.trim(), count: 2 }, 'Starting the ads…'));
  $('#genCta').addEventListener('click', () => imageAction({ action: 'banner', kind: 'cta', campaign: $('#campCta').value.trim(), count: 2 }, 'Starting the ads…'));
  for (const [id, kind] of [['#upCover', 'cover'], ['#upPromo', 'promo'], ['#upCta', 'cta']]) {
    $(id).addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        const data = kind === 'cover' ? await resizeImage(f, 1200, 1600) : await resizeImage(f, 1200, 1200);
        await imageAction({ action: 'upload', kind, data }, 'Uploading…');
      } catch (err) { toast(err.message, true); }
    });
  }
  $('#tab-images').addEventListener('click', async e => {
    const ch = e.target.closest('[data-choose]'), di = e.target.closest('[data-discard]'), gen = e.target.closest('[data-gen]'), rm = e.target.closest('[data-rmslot]');
    if (ch) {
      const c = (state.draft.candidates || []).find(x => x.cid === ch.dataset.choose); if (!c) return;
      const body = { action: 'choose', cid: c.cid };
      if (c.kind === 'photo' || c.kind === 'card' || c.kind === 'product') {
        const tick = $(`[data-review="${c.cid}"]`);
        body.reviewed = !!(tick && tick.checked);
        if (!c.sid) { if (!state.cursorLine) { toast('Put the cursor in the editor on the paragraph the image follows, then click Use this.', true); return; } body.line = state.cursorLine; }
        if (c.sid) await savePlan().catch(() => {});
      }
      await imageAction(body, 'Applying…');
      if (c.sid) renderSlots(), renderCandidates();
      if ((state.draft.candidates || []).find(x => x.cid === c.cid && x.chosenAs)) toast('Image placed. It is published with the guide.');
    }
    if (di) imageAction({ action: 'discard', cid: di.dataset.discard });
    if (gen) {
      gen.disabled = true;
      try { await save(); await savePlan(); await runSlot(slotsOf().find(x => x.sid === gen.dataset.gen)); pollCandidates(); }
      catch (err) { toast('Image: ' + err.message, true); }
      finally { gen.disabled = false; }
    }
    if (rm) savePlan({ ...planFromForm(), images: planFromForm().images.filter(i => i.sid !== rm.dataset.rmslot) }, true).catch(err => toast(err.message, true));
  });
  // One slot's next option. AI photos: one Kie.ai task (polled by pollCandidates). Product photos and cards:
  // the server finds and fetches each product's front-of-pack photo ('fetch'), this browser decodes it and makes a
  // PNG (the server has no JPEG or WebP decoder), then the server composes the card ('product' or 'card', with the
  // slot's sid so Use this puts it where the plan says). Product images still need the person's tick.
  const itemName = it => { const b = (it.brand || '').trim(), n = (it.name || '').trim(); return !b ? n : n.toLowerCase().startsWith(b.toLowerCase()) ? n : `${b} ${n}`.trim(); };
  const slotMsg = (sid, text, bad) => { if (text) state.slotMsg[sid] = { text, bad: !!bad }; else delete state.slotMsg[sid]; renderCandidates(); };
  async function fetchProduct(it) {
    const alt = Array.isArray(it.alt_pages) ? it.alt_pages : String(it.alt_pages || '').split(/\s+/).filter(Boolean);
    const r = await api('studio-image', { action: 'fetch', id: state.draft.id, image: it.image || undefined, page: it.page || undefined, alt_pages: alt.length ? alt : undefined, brand: it.brand, name: it.name });
    const bin = atob(r.data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return fitImage(new Blob([bytes], { type: r.mime }), 800, 800, 1.9 * 1024 * 1024, true);
  }
  let fetchQueue = Promise.resolve();
  const oneAtATime = fn => { const p = fetchQueue.then(fn, fn); fetchQueue = p.catch(() => {}); return p; };
  async function runSlot(sl) {
    if (!sl) throw new Error('That slot is no longer in the plan.');
    const sid = sl.sid, kind = sl.kind || 'photo';
    if (kind === 'photo') {
      if (!String(sl.prompt || '').trim()) { slotMsg(sid, 'Describe the photo first (the subject).', true); return false; }
      const { draft } = await api('studio-image', { action: 'photo', id: state.draft.id, sid, count: 1 });
      applyDraft(draft); slotMsg(sid, ''); return true;
    }
    const items = kind === 'card' ? [['usual', 'usual pick'], ['swap', 'cleaner swap']] : [['product', 'product']];
    const missing = items.filter(([k]) => !itemName(sl[k] || {}) && !(sl[k] || {}).page && !((sl[k] || {}).alt_pages || []).length && !(sl[k] || {}).image);
    if (missing.length) { slotMsg(sid, `Name the ${missing.map(m => m[1]).join(' and the ')} first (brand and product, or its page).`, true); return false; }
    slotMsg(sid, 'Finding the product photo' + (items.length > 1 ? 's…' : '…'));
    // One product at a time across the whole page: Open Food Facts answers 503 to searches in parallel.
    const got = await oneAtATime(async () => { const out = []; for (const [k] of items) out.push(await fetchProduct(sl[k]).then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }))); return out; });
    const failed = got.map((g, i) => (g.status === 'rejected' ? `${items[i][1]}: ${g.reason.message}` : '')).filter(Boolean);
    if (failed.length) { slotMsg(sid, failed.join(' '), true); return false; }
    slotMsg(sid, 'Composing…');
    const body = kind === 'card'
      ? { action: 'card', sid, usual: { data: got[0].value, name: itemName(sl.usual) }, swap: { data: got[1].value, name: itemName(sl.swap) }, caption: sl.caption, alt: sl.alt, name: sl.name }
      : { action: 'product', sid, data: got[0].value, name: itemName(sl.product), caption: sl.caption, alt: sl.alt };
    const { draft } = await api('studio-image', { id: state.draft.id, ...body });
    applyDraft(draft);
    slotMsg(sid, `Check that ${kind === 'card' ? 'both photos show' : 'the photo shows'} the front of the right product, tick the box, then Use this.`);
    return true;
  }
  // Generate all: every slot with no image in the guide and no option waiting or ready, three at a time.
  $('#genAll').addEventListener('click', async () => {
    const btn = $('#genAll'), info = $('#genAllState');
    try { await save(); await savePlan(undefined, true); } catch (err) { toast('Photo plan: ' + err.message, true); return; }
    const d = state.draft, cands = d.candidates || [];
    const todo = slotsOf().filter(sl => !(sl.path && (d.images || {})[sl.path]) && !cands.some(c => c.sid === sl.sid && (c.state === 'pending' || c.state === 'ready')));
    if (!todo.length) { toast('Every slot already has an image in the guide or an option to pick.'); return; }
    btn.disabled = true;
    let done = 0, made = 0;
    const queue = todo.slice();
    const worker = async () => {
      for (let sl; (sl = queue.shift());) {
        try { if (await runSlot(sl)) made++; }
        catch (err) { slotMsg(sl.sid, err.message, true); }
        info.textContent = `${++done} of ${todo.length} started…`;
        pollCandidates();
      }
    };
    info.textContent = `0 of ${todo.length} started…`;
    try { await Promise.all([worker(), worker(), worker()]); }
    finally {
      btn.disabled = false; info.textContent = '';
      renderCandidates(); pollCandidates();
      toast(made === todo.length ? `${made} slot${made === 1 ? '' : 's'} started. AI photos take a minute or two.` : `${made} of ${todo.length} slots started. The others say why under the slot.`, made < todo.length);
    }
  });
  $('#upPhoto').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const alt = $('#realAlt').value.trim();
    if (!alt) { toast('Write the alt text first: what the photo shows.', true); return; }
    try {
      const data = await fitImage(f, 1200, 1800, MAX_UPLOAD);
      await imageAction({ action: 'upload', kind: 'photo', data, alt, name: $('#realName').value.trim() || alt }, 'Uploading…');
      $('#realAlt').value = ''; $('#realName').value = '';
      toast('Uploaded. Put the cursor on the paragraph it follows, then click Use this.');
    } catch (err) { toast(err.message, true); }
  });
  $('#makeCard').addEventListener('click', async () => {
    const uf = $('#cardUsualFile').files[0], sf = $('#cardSwapFile').files[0];
    const un = $('#cardUsualName').value.trim(), sn = $('#cardSwapName').value.trim();
    if (!uf || !sf || !un || !sn) { toast('Pick both photos and name both products.', true); return; }
    try {
      const [ud, sd] = await Promise.all([fitImage(uf, 800, 800, 1.9 * 1024 * 1024), fitImage(sf, 800, 800, 1.9 * 1024 * 1024)]);
      await imageAction({ action: 'card', usual: { data: ud, name: un }, swap: { data: sd, name: sn }, caption: $('#cardCaption').value.trim(), alt: $('#cardAlt').value.trim() }, 'Composing the card…');
      for (const id of ['#cardUsualFile', '#cardSwapFile', '#cardUsualName', '#cardSwapName', '#cardCaption', '#cardAlt']) $(id).value = '';
      toast('Card composed. Check both photos, tick the box, then Use this.');
    } catch (err) { toast(err.message, true); }
  });

  // ---------- publish ----------
  function publishInfo() {
    const p = state.preview;
    $('#pubInfo').textContent = !p ? '' : p.fails ? `${p.fails} check${p.fails === 1 ? '' : 's'} fail. Publish is possible once every FAIL line is fixed (the Checks tab lists them).`
      : 'All checks pass. Publish commits the guide, its images and the link library to the site, and it goes live after the site rebuilds (2 to 4 minutes).';
    $('#publish').disabled = !p || !!p.fails;
  }
  const pageText = url => fetch(url, { cache: 'no-store' }).then(r => (r.ok ? r.text() : '')).catch(() => '');
  const log = (msg, cls) => { const li = document.createElement('li'); li.textContent = msg; if (cls) li.className = cls; $('#pubLog').appendChild(li); return li; };
  $('#publish').addEventListener('click', async () => {
    if (!confirm('Publish this guide to guides.lifeuntox.com now?')) return;
    $('#pubLog').innerHTML = ''; busy(true, 'Publishing…');
    try {
      await save();
      const prep = await api('studio-publish', { action: 'prepare', id: state.draft.id });
      log(`Checks pass. Checking ${prep.links.length} links…`);
      const bad = [], unverified = [];
      for (let i = 0; i < prep.links.length; i += 5) {
        const { results } = await api('studio-links', { action: 'check', id: state.draft.id, urls: prep.links.slice(i, i + 5) });
        results.filter(r => !r.ok).forEach(r => bad.push(r));
        results.filter(r => r.ok && r.unverified).forEach(r => unverified.push(r));
      }
      if (bad.length) { bad.forEach(r => log(`Link does not resolve (${r.status}): ${r.url}`, 'bad')); throw new Error('Fix the dead links, then publish again.'); }
      unverified.forEach(r => log(`Could not verify (the site refuses automated checks, ${r.status}). Open it to be sure: ${r.url}`));
      log(unverified.length ? 'Every other link resolves.' : 'Every link resolves.');
      for (const p of prep.images) { log(`Uploading ${p}…`); await api('studio-publish', { action: 'blob', id: state.draft.id, path: p }); }
      const before = await pageText('/guide-' + prep.slug);
      const done = await api('studio-publish', { action: 'commit', id: state.draft.id });
      if (!done.github) { log(`Written to the working copy (no GITHUB_TOKEN): ${done.url}`, 'good'); return; }
      log(`Committed ${done.commit.slice(0, 7)} to ${done.branch}. Waiting for the site to rebuild…`);
      if (done.branch !== 'main') { log(`Published to the ${done.branch} branch; it goes live when that branch deploys.`, 'good'); return; }
      const wait = log('…'), t0 = Date.now();
      // Live when the page answers and differs from what was there before (a new guide: 404 → 200).
      while (Date.now() - t0 < 10 * 60 * 1000) {
        await new Promise(r => setTimeout(r, 15000));
        wait.textContent = `Waiting for the site to rebuild… ${fmt(Math.round((Date.now() - t0) / 1000))}`;
        const now = await pageText(done.url);
        if (now && now !== before) { wait.remove(); const li = log('Live: ', 'good'); const a = document.createElement('a'); a.href = done.url; a.textContent = location.origin + done.url; a.target = '_blank'; li.appendChild(a); return; }
      }
      log('The commit is in. The site is still building; check the Netlify deploy log if it does not appear soon.');
    } catch (err) {
      log(err.message, 'bad');
      if (err.body && err.body.checks) err.body.checks.filter(c => c.level === 'FAIL').forEach(c => log(c.m, 'bad'));
    } finally { busy(false); publishInfo(); }
  });

  route().catch(err => toast(err.message, true));
})();
