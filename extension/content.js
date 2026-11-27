// HB Power Spy - content script for the Meta Ad Library (facebook.com/ads/library).
// Adds a small toolbar on every ad card (save ad, download media, save page, copy link)
// and a floating panel to save / re-open search filters.
//
// Meta's markup uses generated class names, so nothing here depends on classes:
// a card is found from its "Library ID: 123..." line, and the card root is the
// highest ancestor that still contains exactly one such line.
(() => {
  if (window.__shoppspyLoaded) return;
  window.__shoppspyLoaded = true;

  const ID_LABELS = [
    'Library ID', 'ID dans la bibliothèque', 'Identifiant dans la bibliothèque', 'ID de la biblioteca',
    'Identificador de la biblioteca', 'Bibliotheks-ID', 'ID libreria', 'ID da biblioteca',
    'معرف المكتبة', 'رقم تعريف المكتبة', 'معرّف المكتبة', 'Kütüphane Kimliği',
  ];
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ID_SRC = '(?:' + ID_LABELS.map(esc).join('|') + ')\\s*[:：]\\s*(\\d{6,20})';
  const ID_RE = new RegExp(ID_SRC);
  const ID_RE_G = new RegExp(ID_SRC, 'g');
  const START_RE = /(Started running on|Début de diffusion le|Diffusion commencée le|Se empezó a publicar el|En circulación desde|بدأ العرض في|Gestartet am)\s*(.+)/i;
  const STATUS_RE = /^(Active|Actif|Activo|Aktiv|نشط|Inactive|Inactif|Inactivo|غير نشط)$/i;
  const SPONSORED_RE = /^(Sponsored|Sponsorisé|Sponsorisée|Publicidad|Gesponsert|ممول|مُموَّل)$/i;

  const state = { adIds: new Set(), pageKeys: new Set(), presets: [], settings: {} };

  const send = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
        else resolve(res || { ok: false, error: 'no response' });
      });
    } catch (e) {
      resolve({ ok: false, error: String(e && e.message || e) });
    }
  });

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function toast(text, kind) {
    let host = document.querySelector('.ssx-toasts');
    if (!host) { host = el('div', 'ssx-toasts'); document.body.appendChild(host); }
    const t = el('div', 'ssx-toast' + (kind ? ' ssx-' + kind : ''), text);
    host.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  // ---- card detection -----------------------------------------------------

  function cardRoot(node) {
    let cur = node.nodeType === 1 ? node : node.parentElement;
    let best = cur;
    const maxW = Math.max(760, window.innerWidth * 0.72);
    while (cur && cur.parentElement && cur.parentElement !== document.body) {
      const p = cur.parentElement;
      if (p.classList && p.classList.contains('ssx-panel')) break;
      const n = (p.textContent.match(ID_RE_G) || []).length;
      if (n > 1) break;
      if (p.offsetWidth > maxW) break;
      best = p;
      cur = p;
    }
    return best;
  }

  function findCards() {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => (ID_RE.test(t.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    let t;
    while ((t = walker.nextNode())) {
      const host = t.parentElement;
      if (!host || host.closest('.ssx-bar, .ssx-panel, .ssx-toasts')) continue;
      const id = (t.nodeValue.match(ID_RE) || [])[1];
      if (!id) continue;
      const root = cardRoot(host);
      if (root && root.offsetHeight > 120) out.push({ id, root });
    }
    return out;
  }

  // ---- data extraction ----------------------------------------------------

  const visibleLines = (root) => (root.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);

  function decodeLanding(href) {
    try {
      const u = new URL(href, location.href);
      if (/(^|\.)l\.facebook\.com$/.test(u.hostname) && u.searchParams.get('u')) return u.searchParams.get('u');
      if (!/(^|\.)facebook\.com$/.test(u.hostname) && !/(^|\.)fb\.com$/.test(u.hostname)) return u.href;
    } catch (_) { /* ignore */ }
    return '';
  }

  function extract(root, id) {
    const lines = visibleLines(root).filter((l) => !l.startsWith('HB Power Spy'));
    const ad = { id, adUrl: 'https://www.facebook.com/ads/library/?id=' + id };

    ad.status = (lines.find((l) => STATUS_RE.test(l)) || '').trim();
    const start = lines.map((l) => l.match(START_RE)).find(Boolean);
    ad.started = start ? start[2].trim() : '';

    // advertiser page: first facebook.com link that is not the library itself
    let pageA = null;
    for (const a of root.querySelectorAll('a[href]')) {
      let u;
      try { u = new URL(a.href, location.href); } catch (_) { continue; }
      if (!/(^|\.)facebook\.com$/.test(u.hostname) || /^l\./.test(u.hostname)) continue;
      if (u.pathname.startsWith('/ads/')) {
        const pid = u.searchParams.get('view_all_page_id');
        if (pid && !ad.pageId) ad.pageId = pid;
        continue;
      }
      if (!a.textContent.trim() && !a.querySelector('img[alt]')) continue;
      pageA = a;
      break;
    }
    if (pageA) {
      const u = new URL(pageA.href, location.href);
      ad.pageUrl = u.origin + u.pathname;
      ad.pageName = (pageA.textContent.trim() || (pageA.querySelector('img[alt]') || {}).alt || '').trim();
      const m = u.pathname.match(/^\/(\d{6,})\/?$/) || u.pathname.match(/-(\d{8,})\/?$/);
      if (m && !ad.pageId) ad.pageId = m[1];
      if (u.searchParams.get('id') && !ad.pageId) ad.pageId = u.searchParams.get('id');
    }
    if (!ad.pageName) {
      const i = lines.findIndex((l) => SPONSORED_RE.test(l));
      if (i > 0) ad.pageName = lines[i - 1];
    }
    ad.pageName = ad.pageName || '';

    // body text: what follows "Sponsored"
    const si = lines.findIndex((l) => SPONSORED_RE.test(l));
    const linkLines = new Set();
    root.querySelectorAll('a[href], [role="button"], button').forEach((n) => {
      if (n.closest('.ssx-bar')) return;
      (n.innerText || '').split('\n').map((x) => x.trim()).filter(Boolean).forEach((x) => linkLines.add(x));
    });
    ad.text = si >= 0 ? lines.slice(si + 1).filter((l) => !linkLines.has(l)).slice(0, 8).join('\n').slice(0, 900) : '';

    // landing link, title and call to action
    for (const a of root.querySelectorAll('a[href]')) {
      const landing = decodeLanding(a.getAttribute('href'));
      if (!landing) continue;
      ad.landingUrl = landing;
      try { ad.domain = new URL(landing).hostname.replace(/^www\./, ''); } catch (_) { ad.domain = ''; }
      const al = (a.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      if (al.length) {
        ad.cta = al[al.length - 1].length <= 30 ? al[al.length - 1] : '';
        ad.linkTitle = al.filter((l) => l !== ad.cta && !/^[\w.-]+\.[a-z]{2,}$/i.test(l)).slice(0, 2).join(' - ').slice(0, 200);
      }
      break;
    }

    // media
    const media = [];
    const seen = new Set();
    root.querySelectorAll('video').forEach((v) => {
      const src = v.currentSrc || v.src || (v.querySelector('source[src]') || {}).src || '';
      if (!src || src.startsWith('blob:') || seen.has(src)) return;
      seen.add(src);
      media.push({ type: 'video', url: src, poster: v.poster || '' });
    });
    root.querySelectorAll('img[src]').forEach((img) => {
      const src = img.currentSrc || img.src;
      if (!src || !/^https:\/\//.test(src) || seen.has(src) || img.closest('.ssx-bar')) return;
      const w = img.naturalWidth || img.width || img.getBoundingClientRect().width;
      const h = img.naturalHeight || img.height || img.getBoundingClientRect().height;
      if (Math.min(w, h) < 120) return; // avatars and icons
      if (media.some((m) => m.poster === src)) return;
      seen.add(src);
      media.push({ type: 'image', url: src });
    });
    ad.media = media;
    ad.mediaType = media.some((m) => m.type === 'video') ? 'video' : media.length > 1 ? 'carousel' : media.length === 1 ? 'image' : 'none';

    // research context
    const p = new URLSearchParams(location.search);
    ad.country = p.get('country') || '';
    ad.query = p.get('q') || '';
    ad.sourceUrl = location.href;
    return ad;
  }

  const pageOf = (ad) => ({ pageName: ad.pageName, pageUrl: ad.pageUrl || '', pageId: ad.pageId || '', country: ad.country || '' });

  // ---- toolbar ------------------------------------------------------------

  function button(label, title, onClick) {
    const b = el('button', 'ssx-btn', label);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(b); });
    return b;
  }

  async function pageKeyOf(ad) {
    const r = await send({ type: 'pageKey', page: pageOf(ad) });
    return r.ok ? r.key : '';
  }

  function decorate({ id, root }) {
    if (root.dataset.ssxId === id && root.querySelector(':scope > .ssx-bar')) return;
    const old = root.querySelector(':scope > .ssx-bar');
    if (old) old.remove();
    root.dataset.ssxId = id;

    const bar = el('div', 'ssx-bar');
    bar.appendChild(el('span', 'ssx-brand', 'HB Power Spy'));

    const saveBtn = button('', 'Enregistrer cette publicité', async (b) => {
      if (state.adIds.has(id)) {
        const r = await send({ type: 'removeAd', id });
        if (r.ok) { state.adIds.delete(id); toast('Publicité retirée'); }
      } else {
        b.disabled = true;
        const ad = extract(root, id);
        const r = await send({ type: 'saveAd', ad });
        b.disabled = false;
        if (r.ok) {
          state.adIds.add(id);
          const dl = r.download && r.download.started ? ` · ${r.download.started.length} téléchargement(s)` : '';
          toast('Publicité enregistrée' + dl, 'ok');
        } else toast('Erreur : ' + r.error, 'err');
      }
      paint();
    });

    const dlBtn = button('⬇ Télécharger', 'Télécharger la vidéo / les images de cette publicité', async (b) => {
      const ad = extract(root, id);
      if (!ad.media.length) { toast('Aucun média trouvé. Lancez la vidéo puis réessayez.', 'err'); return; }
      b.disabled = true;
      const r = await send({ type: 'download', ad });
      b.disabled = false;
      if (r.ok && r.started.length) toast(`${r.started.length} fichier(s) en téléchargement`, 'ok');
      else toast('Téléchargement impossible' + (r.error ? ' : ' + r.error : ''), 'err');
    });

    const pageBtn = button('', 'Enregistrer cette page (annonceur)', async () => {
      const ad = extract(root, id);
      if (!ad.pageName && !ad.pageId) { toast('Page introuvable sur cette carte', 'err'); return; }
      const key = await pageKeyOf(ad);
      root.__ssxKey = key;
      if (key && state.pageKeys.has(key)) {
        const r = await send({ type: 'removePage', key });
        if (r.ok) { state.pageKeys.delete(key); toast('Page retirée'); }
      } else {
        const r = await send({ type: 'savePage', page: pageOf(ad) });
        if (r.ok) { state.pageKeys.add(r.page.key); toast('Page enregistrée : ' + (ad.pageName || ad.pageId), 'ok'); }
        else toast('Erreur : ' + r.error, 'err');
      }
      paintAll();
    });

    const linkBtn = button('🔗', 'Copier le lien de la publicité', async () => {
      const url = 'https://www.facebook.com/ads/library/?id=' + id;
      try { await navigator.clipboard.writeText(url); toast('Lien copié', 'ok'); }
      catch (_) { toast(url); }
    });

    function paint() {
      const saved = state.adIds.has(id);
      saveBtn.textContent = saved ? '★ Enregistrée' : '☆ Enregistrer';
      saveBtn.classList.toggle('ssx-on', saved);
      const pSaved = !!root.__ssxKey && state.pageKeys.has(root.__ssxKey);
      pageBtn.textContent = pSaved ? '👤 Page ✓' : '👤 Page';
      pageBtn.classList.toggle('ssx-on', pSaved);
    }
    root.__ssxPaint = paint;
    pageKeyOf(pageOf(extract(root, id))).then((k) => { root.__ssxKey = k; paint(); });

    bar.append(saveBtn, dlBtn, pageBtn, linkBtn);
    root.prepend(bar);
    paint();
  }

  function paintAll() {
    document.querySelectorAll('[data-ssx-id]').forEach((r) => r.__ssxPaint && r.__ssxPaint());
    paintPanel();
  }

  // ---- floating panel: filter presets ------------------------------------

  let panel;
  function buildPanel() {
    panel = el('div', 'ssx-panel');
    const head = el('div', 'ssx-panel-head');
    head.appendChild(el('strong', null, 'HB Power Spy'));
    const counts = el('span', 'ssx-counts');
    head.appendChild(counts);
    const toggle = el('button', 'ssx-mini', '▾');
    toggle.type = 'button';
    toggle.title = 'Réduire / ouvrir';
    head.appendChild(toggle);
    panel.appendChild(head);

    const body = el('div', 'ssx-panel-body');
    const row = el('div', 'ssx-row');
    const input = el('input', 'ssx-input');
    input.placeholder = 'Nom du filtre (ex : Zambie COD)';
    input.maxLength = 80;
    const saveF = el('button', 'ssx-btn ssx-primary', 'Enregistrer ce filtre');
    saveF.type = 'button';
    const doSave = async () => {
      const r = await send({ type: 'savePreset', name: input.value, url: location.href });
      if (r.ok) { state.presets = r.presets; input.value = ''; toast('Filtre enregistré', 'ok'); paintPanel(); }
      else toast('Erreur : ' + r.error, 'err');
    };
    saveF.addEventListener('click', doSave);
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') doSave(); });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('keypress', (e) => e.stopPropagation());
    row.append(input, saveF);
    body.appendChild(row);

    const list = el('div', 'ssx-presets');
    body.appendChild(list);

    const foot = el('div', 'ssx-row');
    const dash = el('button', 'ssx-btn', 'Ouvrir le dashboard');
    dash.type = 'button';
    dash.addEventListener('click', () => send({ type: 'openDashboard' }));
    foot.appendChild(dash);
    body.appendChild(foot);
    panel.appendChild(body);

    toggle.addEventListener('click', () => {
      const closed = panel.classList.toggle('ssx-closed');
      toggle.textContent = closed ? '▸' : '▾';
      try { localStorage.setItem('ssxPanelOpen', closed ? '' : '1'); } catch (_) { /* ignore */ }
    });
    let open = false;
    try { open = !!localStorage.getItem('ssxPanelOpen'); } catch (_) { /* ignore */ }
    if (!open) { panel.classList.add('ssx-closed'); toggle.textContent = '▸'; }
    head.addEventListener('click', (e) => { if (e.target !== toggle && panel.classList.contains('ssx-closed')) toggle.click(); });

    panel.__counts = counts;
    panel.__list = list;
    document.body.appendChild(panel);
  }

  function paintPanel() {
    if (!panel) return;
    panel.__counts.textContent = `${state.adIds.size} pubs · ${state.pageKeys.size} pages · ${state.presets.length} filtres`;
    const list = panel.__list;
    list.textContent = '';
    if (!state.presets.length) {
      list.appendChild(el('div', 'ssx-empty', 'Aucun filtre enregistré. Réglez pays, mot-clé et filtres Meta, puis enregistrez.'));
      return;
    }
    state.presets.slice(0, 12).forEach((p) => {
      const item = el('div', 'ssx-preset');
      const open = el('button', 'ssx-link', p.name);
      open.type = 'button';
      open.title = Object.entries(p.facets || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || p.url;
      open.addEventListener('click', () => { location.href = p.url; });
      const del = el('button', 'ssx-mini', '✕');
      del.type = 'button';
      del.title = 'Supprimer ce filtre';
      del.addEventListener('click', async () => {
        const r = await send({ type: 'deletePreset', id: p.id });
        if (r.ok) { state.presets = r.presets; paintPanel(); }
      });
      item.append(open, del);
      list.appendChild(item);
    });
  }

  // ---- boot ---------------------------------------------------------------

  let scanTimer = null;
  function scan() {
    scanTimer = null;
    try { findCards().forEach(decorate); } catch (e) { /* never break the page */ }
  }
  const schedule = () => { if (!scanTimer) scanTimer = setTimeout(scan, 400); };

  async function refreshState() {
    const r = await send({ type: 'getState' });
    if (!r.ok) return;
    state.adIds = new Set(r.adIds);
    state.pageKeys = new Set(r.pageKeys);
    state.presets = r.presets || [];
    state.settings = r.settings || {};
    paintAll();
  }

  buildPanel();
  refreshState().then(scan);
  new MutationObserver((muts) => {
    if (muts.every((m) => m.target.closest && m.target.closest('.ssx-bar, .ssx-panel, .ssx-toasts'))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener((_c, area) => { if (area === 'local') refreshState(); });
})();
