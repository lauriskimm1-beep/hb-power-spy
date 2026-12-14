// HB Power Spy - content script for the Meta Ad Library (facebook.com/ads/library).
// Adds a small row on every ad card (status, save, download, and an Options menu)
// and a floating panel to save / re-open search filters.
//
// Meta's markup uses generated class names, so nothing here depends on classes:
// a card is found from its "Library ID: 123..." line, and the card root is the
// highest ancestor that still contains exactly one such line.
(() => {
  if (window.__shoppspyLoaded) return;
  window.__shoppspyLoaded = true;

  // Left over from a previous copy of this script (the extension was reloaded while the page was open).
  document.querySelectorAll('.ssx-bar, .ssx-panel, .ssx-toasts').forEach((n) => n.remove());
  document.querySelectorAll('[data-ssx-id]').forEach((n) => n.removeAttribute('data-ssx-id'));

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

  const state = { adIds: new Set(), pageKeys: new Set(), savedKeys: new Set(), presets: [], settings: {}, role: '' };
  // On "all the ads of one page", the address carries that page's id.
  const VIEW_PAGE_ID = (() => { const v = new URLSearchParams(location.search).get('view_all_page_id') || ''; return /^\d{5,20}$/.test(v) ? v : ''; })();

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

  // ---- running time ---------------------------------------------------------
  // "Started running on 3 Dec 2026" -> a day. Only dates that cannot be misread are accepted
  // (month written as a word, or dd.mm.yyyy); anything else gives no date rather than a wrong one.
  const MONTHS = [
    ['jan', 'ene', 'gen', 'يناير'], ['feb', 'fév', 'fev', 'فبراير'], ['mar', 'mär', 'مارس'],
    ['apr', 'avr', 'abr', 'أبريل', 'ابريل'], ['may', 'mai', 'mag', 'مايو'], ['jun', 'juin', 'giu', 'يونيو'],
    ['jul', 'juil', 'lug', 'يوليو'], ['aug', 'aoû', 'aou', 'ago', 'أغسطس', 'اغسطس'], ['sep', 'set', 'سبتمبر'],
    ['oct', 'okt', 'out', 'ott', 'أكتوبر', 'اكتوبر'], ['nov', 'نوفمبر'], ['dec', 'déc', 'dic', 'dez', 'ديسمبر'],
  ];
  const monthOf = (word) => {
    const w = String(word || '').toLowerCase();
    return MONTHS.findIndex((names) => names.some((n) => w.startsWith(n))) + 1;
  };
  const dayStamp = (y, m, d) => {
    if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.getTime() : null;
  };
  const DATE_RE = /(\d{1,2})\.(\d{1,2})\.(\d{4})|(\d{1,2})\s+(?:de\s+)?([^\d\s,.·–—-]+)\.?,?\s+(?:de\s+)?(\d{4})|([^\d\s,.·–—-]+)\.?\s+(\d{1,2}),?\s+(\d{4})/g;
  function datesIn(text) {
    const t = String(text || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c));
    const out = [];
    for (const m of t.matchAll(DATE_RE)) {
      const stamp = m[1] ? dayStamp(+m[3], +m[2], +m[1])
        : m[4] ? dayStamp(+m[6], monthOf(m[5]), +m[4])
        : dayStamp(+m[9], monthOf(m[7]), +m[8]);
      if (stamp !== null) out.push(stamp);
    }
    return out;
  }
  const DAY_MS = 86400000;
  const today = () => { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); };
  const fmtDay = (stamp) => { const d = new Date(stamp); const p2 = (n) => String(n).padStart(2, '0'); return `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`; };
  // { from, to, days }: "to" is null while the ad is still running. Null when the card shows no readable date.
  function runInfo(lines) {
    const start = lines.map((l) => l.match(START_RE)).find(Boolean);
    if (start) {
      const from = datesIn(start[2])[0];
      const days = from === undefined ? -1 : Math.round((today() - from) / DAY_MS);
      return days >= 0 ? { from, to: null, days } : null;
    }
    for (const l of lines) {
      if (l.length > 60 || !/[-–—]/.test(l)) continue;
      const ds = datesIn(l);
      if (ds.length === 2 && ds[1] >= ds[0]) return { from: ds[0], to: ds[1], days: Math.round((ds[1] - ds[0]) / DAY_MS) + 1 };
    }
    return null;
  }

  function decodeLanding(href) {
    try {
      const u = new URL(href, location.href);
      if (/(^|\.)l\.facebook\.com$/.test(u.hostname) && u.searchParams.get('u')) return u.searchParams.get('u');
      if (!/(^|\.)facebook\.com$/.test(u.hostname) && !/(^|\.)fb\.com$/.test(u.hostname)) return u.href;
    } catch (_) { /* ignore */ }
    return '';
  }

  function extract(root, id) {
    const lines = visibleLines(root);
    const ad = { id, adUrl: 'https://www.facebook.com/ads/library/?id=' + id };

    ad.status = (lines.find((l) => STATUS_RE.test(l)) || '').trim();
    const start = lines.map((l) => l.match(START_RE)).find(Boolean);
    ad.started = start ? start[2].trim() : '';
    const run = runInfo(lines);
    if (run) { ad.startedOn = new Date(run.from).toISOString().slice(0, 10); if (run.to) ad.endedOn = new Date(run.to).toISOString().slice(0, 10); }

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
    if (!ad.pageId && VIEW_PAGE_ID) ad.pageId = VIEW_PAGE_ID;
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
  // One quiet row per ad: status on the left; save, download and an "Options" menu on the right.

  const SVG = 'http://www.w3.org/2000/svg';
  const ICONS = {
    bookmark: 'M7 3.5h10a1 1 0 0 1 1 1V20.5l-6-3.8-6 3.8V4.5a1 1 0 0 1 1-1z',
    download: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14',
    caret: 'M7 10l5 5 5-5',
    store: 'M4 9.5l1.6-5h12.8L20 9.5M4 9.5h16M5 9.5v10h14v-10M9.5 19.5v-5h5v5',
    check: 'M5 12.5l4.5 4.5L19 7.5',
  };
  function icon(name, size) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', size || 16);
    s.setAttribute('height', size || 16);
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'ssx-ic ssx-ic-' + name);
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', ICONS[name]);
    s.appendChild(p);
    return s;
  }

  function button(cls, title, onClick, ...children) {
    const b = el('button', 'ssx-btn ' + cls);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.append(...children);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(b); });
    return b;
  }

  // Dropdown menus: only one open at a time; closed by a click elsewhere or Escape.
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.menu.remove();
    openMenu.trigger.setAttribute('aria-expanded', 'false');
    openMenu = null;
  }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.menu.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openMenu) { const t = openMenu.trigger; closeMenu(); t.focus(); } }, true);

  // items: [{ label, hint, disabled, run }]
  function toggleMenu(trigger, host, items) {
    const wasOpen = openMenu && openMenu.trigger === trigger;
    closeMenu();
    if (wasOpen) return;
    const menu = el('div', 'ssx-menu');
    menu.setAttribute('role', 'menu');
    items.forEach((it) => {
      const b = el('button', 'ssx-item', it.label);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      if (it.hint) b.title = it.hint;
      if (it.disabled) b.disabled = true;
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); closeMenu(); it.run(); });
      menu.appendChild(b);
    });
    host.appendChild(menu);
    trigger.setAttribute('aria-expanded', 'true');
    openMenu = { menu, trigger };
  }

  async function pageKeyOf(ad) {
    const r = await send({ type: 'pageKey', page: pageOf(ad) });
    return r.ok ? r.key : '';
  }

  const copy = async (text, done) => {
    try { await navigator.clipboard.writeText(text); toast(done, 'ok'); }
    catch (_) { toast(text.slice(0, 200)); }
  };

  function pageAdsUrl(ad) {
    const u = new URL('https://www.facebook.com/ads/library/');
    u.searchParams.set('active_status', 'active');
    u.searchParams.set('ad_type', 'all');
    u.searchParams.set('country', ad.country || 'ALL');
    if (ad.pageId) u.searchParams.set('view_all_page_id', ad.pageId);
    else { u.searchParams.set('q', ad.pageName); u.searchParams.set('search_type', 'keyword_exact_phrase'); }
    return u.href;
  }

  function decorate({ id, root }) {
    if (root.dataset.ssxId === id && root.querySelector(':scope > .ssx-bar')) return;
    const old = root.querySelector(':scope > .ssx-bar');
    if (old) old.remove();
    root.dataset.ssxId = id;

    // Read the status before our own row exists; its label is drawn by CSS so it never
    // comes back as card text when the ad is read again.
    const statusLine = visibleLines(root).find((l) => STATUS_RE.test(l)) || '';
    const bar = el('div', 'ssx-bar');
    if (statusLine) {
      const active = /^(Active|Actif|Activo|Aktiv|نشط)$/i.test(statusLine);
      const pill = el('span', 'ssx-status' + (active ? ' ssx-active' : ''));
      pill.dataset.label = active ? 'Active' : 'Inactive';
      pill.setAttribute('role', 'img');
      pill.setAttribute('aria-label', active ? 'Publicité active' : 'Publicité inactive');
      bar.appendChild(pill);
    }
    // How long the ad has been running, from the dates Meta prints on the card.
    const run = runInfo(visibleLines(root));
    let runLine = null;
    if (run) {
      const n = run.days;
      const days = el('span', 'ssx-days');
      // A line of its own under the buttons: the cards are too narrow for one more pill beside them.
      const plural = n > 1 ? 's' : '';
      const full = run.to
        ? `A tourné ${n} jour${plural} · du ${fmtDay(run.from)} au ${fmtDay(run.to)}`
        : (n === 0 ? `Lancée aujourd'hui · ${fmtDay(run.from)}` : `${n} jour${plural} actif${plural} · depuis le ${fmtDay(run.from)}`);
      days.dataset.label = full;
      days.setAttribute('aria-label', full);
      days.title = 'Dates affichées par Meta sur cette publicité';
      runLine = days;
    }
    bar.appendChild(el('span', 'ssx-grow'));

    // Two clear buttons side by side: "Pub" saves this ad (tab Publicités), "Page" saves its page (tab Mes pages).
    const adLabel = el('span', null, 'Pub');
    const saveBtn = button('ssx-save', 'Enregistrer cette publicité', async (b) => {
      if (state.adIds.has(id)) {
        const r = await send({ type: 'removeAd', id });
        if (r.ok) { state.adIds.delete(id); toast('Publicité retirée de « Publicités »'); }
      } else {
        b.disabled = true;
        const ad = extract(root, id);
        const r = await send({ type: 'saveAd', ad });
        b.disabled = false;
        if (r.ok) {
          state.adIds.add(id);
          const dl = r.download && r.download.started ? ` · ${r.download.started.length} téléchargement(s)` : '';
          toast('Publicité enregistrée dans « Publicités »' + dl, 'ok');
        } else toast('Erreur : ' + r.error, 'err');
      }
      paint();
    }, icon('bookmark'), adLabel);

    // kind: 'all' | 'video' | 'image'
    async function download(kind) {
      const ad = extract(root, id);
      const media = ad.media.filter((m) => kind === 'all' || m.type === kind);
      if (!media.length) {
        toast(kind === 'image' ? 'Aucune image sur cette publicité.' : 'Aucune vidéo trouvée. Lancez la vidéo puis réessayez.', 'err');
        return;
      }
      dlBtn.disabled = true;
      const r = await send({ type: 'download', ad: { ...ad, media } });
      dlBtn.disabled = false;
      if (r.ok && r.started.length) toast(`${r.started.length} fichier(s) en téléchargement`, 'ok');
      else toast('Téléchargement impossible' + (r.error ? ' : ' + r.error : ''), 'err');
    }

    const dlWrap = el('span', 'ssx-dd ssx-split');
    const dlBtn = button('ssx-dl', 'Télécharger la vidéo / les images de cette publicité', () => download('all'), icon('download'));
    const dlMore = button('ssx-dl-more', 'Choisir quoi télécharger', (b) => {
      const media = extract(root, id).media;
      const v = media.filter((m) => m.type === 'video').length;
      const i = media.filter((m) => m.type === 'image').length;
      toggleMenu(b, dlWrap, [
        { label: v > 1 ? `Vidéos (${v})` : 'Vidéo', disabled: !v, hint: v ? '' : 'Lancez la vidéo puis réessayez', run: () => download('video') },
        { label: i > 1 ? `Images (${i})` : 'Image', disabled: !i, run: () => download('image') },
        { label: 'Tout télécharger', disabled: !media.length, run: () => download('all') },
      ]);
    }, icon('caret', 14));
    dlMore.setAttribute('aria-haspopup', 'menu');
    dlWrap.append(dlBtn, dlMore);

    async function togglePage() {
      const ad = extract(root, id);
      if (!ad.pageName && !ad.pageId) { toast('Page introuvable sur cette carte', 'err'); return; }
      const key = await pageKeyOf(ad);
      root.__ssxKey = key;
      if (key && state.savedKeys.has(key)) {
        const r = await send({ type: 'unstarPage', key });
        if (r.ok) { state.savedKeys.delete(key); if (r.removed) state.pageKeys.delete(key); toast('Page retirée de « Mes pages »'); }
      } else {
        const r = await send({ type: 'savePage', page: pageOf(ad) });
        if (r.ok) {
          state.pageKeys.add(r.page.key);
          state.savedKeys.add(r.page.key);
          toast('Page enregistrée dans « Mes pages » : ' + (ad.pageName || ad.pageId), 'ok');
          if (ad.pageId && ad.landingUrl) send({ type: 'learnSite', pageId: ad.pageId, url: ad.landingUrl });
        }
        else toast('Erreur : ' + r.error, 'err');
      }
      paintAll();
    }

    const optWrap = el('span', 'ssx-dd');
    const optBtn = button('ssx-options', 'Options de cette publicité', (b) => {
      const ad = extract(root, id);
      const hasPage = !!(ad.pageName || ad.pageId);
      const pSaved = !!root.__ssxKey && state.savedKeys.has(root.__ssxKey);
      const go = (url) => () => window.open(url, '_blank', 'noopener');
      toggleMenu(b, optWrap, [
        { label: pSaved ? 'Retirer la page de « Mes pages » ✓' : 'Enregistrer la page', disabled: !hasPage, run: togglePage },
        { label: 'Voir toutes les pubs de la page', disabled: !hasPage, run: go(pageAdsUrl(ad)) },
        { label: 'Ouvrir la page Facebook', disabled: !ad.pageUrl, run: go(ad.pageUrl) },
        { label: 'Ouvrir le site de la boutique', disabled: !ad.landingUrl, hint: ad.domain || '', run: go(ad.landingUrl) },
        { label: 'Copier le lien de la publicité', run: () => copy(ad.adUrl, 'Lien copié') },
        { label: 'Copier le texte', disabled: !ad.text, run: () => copy(ad.text, 'Texte copié') },
        { label: 'Ouvrir le dashboard', run: () => send({ type: 'openDashboard' }) },
      ]);
    }, el('span', null, 'Options'), icon('caret', 14));
    optBtn.setAttribute('aria-haspopup', 'menu');
    optWrap.appendChild(optBtn);

    // Save the advertiser's page in one click while scrolling, to come back and spy on it ("Mes pages").
    const pageLabel = el('span', null, 'Page');
    const pageBtn = button('ssx-page', 'Enregistrer la page', async (b) => {
      b.disabled = true;
      try { await togglePage(); } finally { b.disabled = false; paint(); }
    }, icon('store'), pageLabel);

    function paint() {
      const saved = state.adIds.has(id);
      saveBtn.classList.toggle('ssx-on', saved);
      saveBtn.setAttribute('aria-pressed', String(saved));
      saveBtn.replaceChildren(icon(saved ? 'check' : 'bookmark'), adLabel);
      saveBtn.title = saved ? 'Publicité enregistrée dans « Publicités » — cliquer pour la retirer' : 'Enregistrer cette publicité (onglet « Publicités » du dashboard)';
      saveBtn.setAttribute('aria-label', saveBtn.title);
      const pSaved = !!root.__ssxKey && state.savedKeys.has(root.__ssxKey);
      pageBtn.classList.toggle('ssx-on', pSaved);
      pageBtn.setAttribute('aria-pressed', String(pSaved));
      pageBtn.replaceChildren(icon(pSaved ? 'check' : 'store'), pageLabel);
      pageBtn.title = pSaved ? 'Page enregistrée dans « Mes pages » — cliquer pour la retirer' : 'Enregistrer la page (pour y revenir dans « Mes pages »)';
      pageBtn.setAttribute('aria-label', pageBtn.title);
    }
    root.__ssxPaint = paint;
    const first = extract(root, id);
    pageBtn.hidden = !(first.pageName || first.pageId);
    pageKeyOf(pageOf(first)).then((k) => { root.__ssxKey = k; paint(); });
    noteLanding(first);

    bar.append(saveBtn, pageBtn, dlWrap, optWrap);
    if (runLine) bar.appendChild(runLine);
    root.prepend(bar);
    paint();
  }

  // ---- product page ------------------------------------------------------
  // The Ad Library tool does not give the store's link, the ad card does. Remember it for the page
  // (the dashboard then links straight to it) and, when the dashboard asked for it, go there.

  const told = new Set();
  const pending = null; // kept for the scan loop below; the jump is now done by the finder tab
  function noteLanding(ad) {
    if (!ad.pageId || !ad.landingUrl) return;
    if (!told.has(ad.pageId)) { told.add(ad.pageId); send({ type: 'learnSite', pageId: ad.pageId, url: ad.landingUrl }); }
  }

  // Store links on the page: the ads' "l.facebook.com" redirect links first, then any link that leaves Meta.
  const META_HOST = /(^|\.)(facebook|fb|instagram|whatsapp|messenger|meta|threads)\.(com|me|net)$|(^|\.)fbcdn\.net$|(^|\.)(wa|fb|m)\.me$/i;
  function storeLinks() {
    const redirect = [];
    const direct = [];
    for (const a of document.querySelectorAll('a[href]')) {
      if (a.closest('.ssx-bar, .ssx-panel, .ssx-toasts')) continue;
      let u;
      try { u = new URL(a.getAttribute('href'), location.href); } catch (_) { continue; }
      if (/(^|\.)l\.facebook\.com$|^lm\.facebook\.com$/i.test(u.hostname) && u.searchParams.get('u')) {
        try { const t = new URL(u.searchParams.get('u')); if (/^https?:$/.test(t.protocol) && !META_HOST.test(t.hostname)) redirect.push(t.href); } catch (_) { /* ignore */ }
      } else if (/^https?:$/.test(u.protocol) && !META_HOST.test(u.hostname) && a.closest('[data-ssx-id]')) {
        direct.push(u.href);
      }
    }
    const list = redirect.length ? redirect : direct;
    if (!list.length) return '';
    const n = {};
    for (const x of list) { const h = new URL(x).hostname; n[h] = (n[h] || 0) + 1; }
    const best = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
    return list.find((x) => new URL(x).hostname === best);
  }

  // This tab was opened by "Ouvrir la page produit": find the store link, then the tab becomes the product page.
  async function runFinder() {
    if (!VIEW_PAGE_ID) return;
    const r = await send({ type: 'finderCheck' });
    if (!r.ok || r.pageId !== VIEW_PAGE_ID) return;
    const until = Date.now() + 30000;
    const tick = async () => {
      const url = storeLinks();
      if (url) { await send({ type: 'productFound', url }); return; }
      if (Date.now() > until) { await send({ type: 'productNotFound' }); toast('Aucun lien de boutique trouvé dans ces publicités.', 'err'); return; }
      window.scrollBy(0, 600); // more ads load as the page scrolls
      setTimeout(tick, 900);
    };
    tick();
  }
  async function checkPending() { /* replaced by runFinder */ }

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
    panel.__counts.textContent = state.role ? `${state.adIds.size} pubs · ${state.savedKeys.size} pages · ${state.presets.length} filtres` : 'connexion requise';
    const list = panel.__list;
    list.textContent = '';
    if (!state.role) {
      list.appendChild(el('div', 'ssx-empty', 'Ouvrez le dashboard et connectez-vous (nom d\'utilisateur et mot de passe) pour utiliser HB Power Spy.'));
      return;
    }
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
    if (!state.role) return;
    try {
      const cards = findCards();
      cards.forEach(decorate);
      if (pending) for (const c of cards) { if (!pending) break; noteLanding(extract(c.root, c.id)); }
    } catch (e) { /* never break the page */ }
  }
  const schedule = () => { if (!scanTimer) scanTimer = setTimeout(scan, 400); };

  async function refreshState() {
    const r = await send({ type: 'getState' });
    if (!r.ok) return;
    state.adIds = new Set(r.adIds);
    state.pageKeys = new Set(r.pageKeys);
    state.savedKeys = new Set(r.savedPageKeys || []);
    state.presets = r.presets || [];
    state.settings = r.settings || {};
    const had = state.role;
    state.role = r.role || '';
    if (!state.role) { // no access code: nothing is added to the page
      document.querySelectorAll('.ssx-bar').forEach((n) => n.remove());
      document.querySelectorAll('[data-ssx-id]').forEach((n) => n.removeAttribute('data-ssx-id'));
    } else if (!had) schedule();
    paintAll();
  }

  buildPanel();
  refreshState().then(() => { scan(); if (state.role) runFinder(); });
  new MutationObserver((muts) => {
    if (muts.every((m) => m.target.closest && m.target.closest('.ssx-bar, .ssx-panel, .ssx-toasts'))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener((_c, area) => { if (area === 'local') refreshState(); });
})();
