// HB Power Spy - dashboard (saved ads, pages, filter presets, export / import, settings).
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const send = (msg) => chrome.runtime.sendMessage(msg);

const db = { ads: [], pages: [], presets: [], settings: {} };

async function load() {
  const all = await chrome.storage.local.get(null);
  db.ads = []; db.pages = [];
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith('ad:')) db.ads.push(v);
    else if (k.startsWith('page:')) db.pages.push(v);
  }
  db.presets = all.presets || [];
  db.seedCheckedAt = all.seedCheckedAt || '';
  db.dropCheckedAt = all.dropCheckedAt || '';
  db.seeds = (all.seedsList && Array.isArray(all.seedsList.rows)) ? all.seedsList : { checkedAt: '', rows: [] };
  db.seedVersion = all.seedVersion || '';
  db.updateStatus = all.updateStatus || null;
  db.settings = { autoDownload: false, folder: 'HB Power Spy', ...(all.settings || {}) };
  db.role = (all.access && all.access.role) || '';
  db.user = (all.access && all.access.user) || '';
}

// ---- access ---------------------------------------------------------------
// Without a code the dashboard only shows the entry form. A "team" code is read-only: the admin-only
// parts are hidden here and refused again by the background script.
const isAdmin = () => db.role === 'admin';
function renderAccess() {
  document.body.classList.toggle('locked', !db.role);
  document.body.classList.toggle('role-team', db.role === 'team');
  $('#gate').hidden = !!db.role;
  const who = $('#who');
  who.textContent = '';
  if (db.role) {
    who.append(`${db.user || 'connecté'} · ${db.role === 'admin' ? 'administrateur' : 'équipe'} · `);
    const out = document.createElement('button');
    out.type = 'button'; out.className = 'linkish'; out.textContent = 'se déconnecter';
    out.addEventListener('click', () => send({ type: 'leaveAccess' }));
    who.append(out);
  }
}

const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

function fillSelect(sel, values, firstLabel) {
  const cur = sel.value;
  sel.textContent = '';
  sel.append(new Option(firstLabel, ''));
  values.forEach((v) => sel.append(new Option(v, v)));
  if (values.includes(cur)) sel.value = cur;
}

// ---- ads ------------------------------------------------------------------

function renderAds() {
  $('#n-ads').textContent = db.ads.length;
  fillSelect($('#ads-country'), Array.from(new Set(db.ads.map((a) => a.country).filter(Boolean))).sort(), 'Tous les pays');
  fillSelect($('#ads-tag'), Array.from(new Set(db.ads.flatMap((a) => a.tags || []))).sort(), 'Tous les tags');

  const q = $('#ads-q').value.trim().toLowerCase();
  const country = $('#ads-country').value;
  const media = $('#ads-media').value;
  const tag = $('#ads-tag').value;
  const sort = $('#ads-sort').value;

  let list = db.ads.filter((a) => {
    if (country && a.country !== country) return false;
    if (media && a.mediaType !== media) return false;
    if (tag && !(a.tags || []).includes(tag)) return false;
    if (q) {
      const hay = [a.pageName, a.text, a.linkTitle, a.domain, a.cta, a.note, a.id, (a.tags || []).join(' '), a.query].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  list.sort(sort === 'page'
    ? (a, b) => (a.pageName || '').localeCompare(b.pageName || '')
    : sort === 'started'
      ? (a, b) => (b.started || '').localeCompare(a.started || '')
      : (a, b) => (b.savedAt || 0) - (a.savedAt || 0));

  $('#ads-sub').textContent = `${list.length} sur ${db.ads.length} publicité(s)`;
  const grid = $('#ads-grid');
  grid.textContent = '';
  $('#ads-empty').hidden = db.ads.length > 0;
  const tpl = $('#tpl-ad');
  for (const a of list) {
    const node = tpl.content.firstElementChild.cloneNode(true);
    const img = $('img', node);
    if (a.thumb) img.src = a.thumb; else img.hidden = true;
    $('.thumb', node).href = a.adUrl;
    $('.badge', node).textContent = a.mediaType === 'video' ? 'Vidéo' : a.mediaType === 'carousel' ? 'Carrousel' : a.mediaType === 'image' ? 'Image' : 'Sans média';
    $('.ad-page', node).textContent = a.pageName || '(page inconnue)';
    $('.ad-page', node).title = a.pageName || '';
    $('.ad-meta', node).textContent = [a.country, a.status, a.started].filter(Boolean).join(' · ');
    $('.ad-text', node).textContent = a.text || '';
    $('.ad-link', node).textContent = [a.cta, a.domain, a.linkTitle].filter(Boolean).join(' · ');
    $('.ad-link', node).title = a.landingUrl || '';
    $('.ad-open', node).href = a.adUrl;

    const tags = $('.ad-tags', node);
    tags.value = (a.tags || []).join(', ');
    tags.addEventListener('change', async () => {
      a.tags = Array.from(new Set(tags.value.split(',').map((s) => s.trim()).filter(Boolean))).slice(0, 12);
      await chrome.storage.local.set({ ['ad:' + a.id]: a });
    });
    const note = $('.ad-note', node);
    note.value = a.note || '';
    note.addEventListener('change', async () => { a.note = note.value.slice(0, 1000); await chrome.storage.local.set({ ['ad:' + a.id]: a }); });

    const dl = $('.ad-dl', node);
    if (!(a.media || []).length) dl.hidden = true;
    dl.addEventListener('click', async () => {
      dl.textContent = '...';
      const r = await send({ type: 'download', ad: a });
      dl.textContent = r && r.ok && r.started.length ? `Lancé (${r.started.length})` : 'Lien expiré ? Ouvrez dans Meta';
    });
    $('.ad-del', node).addEventListener('click', async () => {
      await send({ type: 'removeAd', id: a.id });
    });
    grid.appendChild(node);
  }
}

// ---- pages ----------------------------------------------------------------

const COUNTRY_NAMES = { US: 'États-Unis', GB: 'Royaume-Uni', CA: 'Canada', AU: 'Australie', ZM: 'Zambie', ZW: 'Zimbabwe', ZA: 'Afrique du Sud', TZ: 'Tanzanie', KE: 'Kenya', UG: 'Ouganda', MA: 'Maroc', CI: "Côte d'Ivoire", SN: 'Sénégal', SS: 'Soudan du Sud', ALL: 'Tous pays' };
const COUNTRY_ORDER = ['ZM', 'ZW', 'ZA', 'TZ', 'KE', 'UG', 'SS'];
const DROP_ORDER = ['US', 'GB', 'CA', 'AU'];
// The Pages screen shows one of three lists: the cash-on-delivery stores (with the pages the user
// added), the dropshippers, who take card payment, or "Mes pages": the pages the user saved from the
// Ad Library cards ("Page" button) to come back and spy on them, whatever list they are in.
let pagesMode = 'cod';
const isDrop = (p) => p.source === 'drop-list';
const fromAList = (p) => p.source === 'cod-list' || isDrop(p);
const isMine = (p) => !!p.starred || !fromAList(p);
const modePages = () => (pagesMode === 'saved' ? db.pages.filter(isMine) : db.pages.filter((p) => isDrop(p) === (pagesMode === 'drop')));
const CARD_TITLE = "Carte : dropshipper. Ses publicités ne parlent pas de paiement à la livraison et tournent surtout dans des pays où l'on paie en ligne. La page produit n'a pas été ouverte pour le confirmer.";
const TIER_LABEL = { A: 'Oui', B: 'En partie', C: 'À vérifier' };
const FLAGS = new Set('dz ao bj bw bf bi cv cm cf td km cd cg ci dj eg gq er sz et ga gm gh gn gw ke ls lr ly mg mw ml mr mu ma mz na ne ng rw st sn sc sl so za ss sd tz tg tn ug zm zw fr us gb de es it ae sa qa kw tr ca au be ch pt nl in pk bd'.split(' '));
function flagEl(cc) {
  const code = String(cc || '').toLowerCase();
  if (!FLAGS.has(code)) { const s = document.createElement('span'); s.className = 'flag-txt'; s.textContent = cc; return s; }
  const img = document.createElement('img');
  img.className = 'flag'; img.src = `flags/${code}.svg`; img.alt = cname(cc); img.width = 20; img.height = 15;
  return img;
}
const TIER_TITLE = {
  A: 'Oui : le paiement à la livraison (COD) est écrit dans la plupart de ses publicités',
  B: 'En partie : le paiement à la livraison est écrit dans une partie seulement de ses publicités',
  C: "À vérifier : boutique locale, mais le paiement à la livraison n'est pas écrit dans ses publicités",
};
const cname = (cc) => COUNTRY_NAMES[cc] || cc;
const libFor = (p, cc) => p.pageId
  ? `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${cc || 'ALL'}&is_targeted_country=false&media_type=all&search_type=page&view_all_page_id=${p.pageId}`
  : `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${cc || 'ALL'}&q=${encodeURIComponent(p.pageName || '')}&search_type=keyword_unordered`;
const pageCountries = (p) => {
  const list = Array.from(new Set([...(p.countries || []), ...Object.keys(p.stats || {})]));
  return list.sort((a, b) => ((p.stats || {})[b] || 0) - ((p.stats || {})[a] || 0) || a.localeCompare(b));
};
const topAds = (p) => Math.max(0, ...Object.values(p.stats || {}));
// Every active ad of the page in the Ad Library, all countries together. One ad can run in several
// countries, so this is not the sum of the per-country numbers.
const totalAds = (p) => (p.dropped ? 0 : Math.max(Number(p.allAds) || 0, topAds(p)));

function filteredPages() {
  const q = $('#pages-q').value.trim().toLowerCase();
  const cc = $('#pages-country').value;
  const src = $('#pages-src').value;
  return modePages()
    .filter((p) => {
      if (cc && !pageCountries(p).includes(cc)) return false;
      if (src === 'new' && !(p.newIn && p.newIn === db.seedVersion)) return false;
      if (src === 'cod-list' && p.source !== 'cod-list') return false;
      if (src === 'mine' && p.source === 'cod-list') return false;
      if (src === 'multi' && pageCountries(p).length < 2) return false;
      if (q && ![p.pageName, p.pageId, p.note, (p.titles || []).join(' ')].join(' ').toLowerCase().includes(q)) return false;
      return true;
    })
    .sort(pagesMode === 'saved' && !cc
      // Mes pages: the last saved first
      ? (a, b) => (b.starredAt || b.savedAt || 0) - (a.starredAt || a.savedAt || 0)
      : (a, b) => (cc
        ? ((b.stats || {})[cc] || 0) - ((a.stats || {})[cc] || 0)
        : totalAds(b) - totalAds(a)) || (b.savedAt || 0) - (a.savedAt || 0));
}

function renderPages() {
  const drop = pagesMode === 'drop', saved = pagesMode === 'saved';
  const all = modePages();
  $('#n-pages').textContent = db.pages.filter((p) => !isDrop(p)).length;
  $('#n-drop').textContent = db.pages.filter(isDrop).length;
  $('#n-saved').textContent = db.pages.filter(isMine).length;
  $('#pages-title').textContent = saved ? 'Mes pages' : drop ? 'Dropshippers' : 'Pages Afrique';
  $('#pages-pay-head').textContent = drop ? 'Paiement' : 'Paiement à la livraison';
  $('#pages-pay-head').title = drop ? CARD_TITLE : 'Paiement à la livraison (cash on delivery)';
  $$('#pages-src option[data-cod]').forEach((o) => { o.hidden = drop || saved; o.disabled = drop || saved; });
  if ((drop || saved) && ['cod-list', 'mine'].includes($('#pages-src').value)) $('#pages-src').value = '';
  $('#pages-empty-txt').textContent = saved
    ? "Dans la Bibliothèque publicitaire, cliquez « Page » au-dessus d'une publicité : sa page arrive ici, pour y revenir et voir ses publicités."
    : "Dans la Bibliothèque publicitaire, cliquez « Page » au-dessus d'une publicité pour enregistrer sa page, ou cliquez « Vérifier la mise à jour ».";
  const order = drop ? DROP_ORDER : COUNTRY_ORDER;
  const present = new Set(all.flatMap(pageCountries));
  const codes = [...order.filter((c) => present.has(c)), ...Array.from(present).filter((c) => !order.includes(c)).sort()];
  const sel = $('#pages-country');
  const cur = sel.value;
  sel.textContent = '';
  sel.append(new Option('Tous les pays', ''));
  codes.forEach((c) => sel.append(new Option(`${cname(c)} (${all.filter((p) => pageCountries(p).includes(c)).length})`, c)));
  if (codes.includes(cur)) sel.value = cur;

  const cc = sel.value;
  const list = filteredPages();
  const counted = drop ? db.dropCheckedAt : db.seedCheckedAt;
  const seedDate = counted ? ` · ${drop ? 'dropshippers (paiement par carte) comptés' : 'liste COD comptée'} le ${counted}` : '';
  $('#pages-sub').textContent = saved
    ? `${list.length} sur ${all.length} page(s) enregistrée(s) avec le bouton « Page » de la Bibliothèque publicitaire, la dernière en premier. Cliquez sur un pays pour ouvrir ses publicités actives dans Meta.`
    : `${list.length} sur ${all.length} page(s)${cc ? ' · ' + cname(cc) + ', triées par publicités actives' : ''}${seedDate}. Cliquez sur un pays pour ouvrir ses publicités actives dans Meta.`;
  const st = db.updateStatus;
  const stEl = $('#pages-status');
  const newCount = all.filter((p) => p.newIn && p.newIn === db.seedVersion).length;
  // Quiet status line: never an alarming message. A failed online check only says the list could not be refreshed yet.
  stEl.className = 'status';
  const when = st ? new Date(st.at).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  stEl.textContent = `Liste du ${db.seedCheckedAt || '?'}${newCount ? ' · ' + newCount + ' nouvelle(s) page(s)' : ''} · mise à jour automatique`
    + (!st ? '' : st.ok ? ` · vérifiée le ${when} : ${st.message}` : ` · pas de nouvelle liste en ligne pour le moment (${when})`);
  stEl.title = st && !st.ok ? st.message : '';
  const body = $('#pages-table tbody');
  body.textContent = '';
  $('#pages-empty').hidden = all.length > 0;
  $('#view-pages .table-wrap').hidden = all.length === 0;
  const td = (child) => { const t = document.createElement('td'); if (typeof child === 'string') t.textContent = child; else if (child) t.appendChild(child); return t; };

  for (const p of list) {
    const tr = document.createElement('tr');
    tr.dataset.key = p.key;

    const nameBox = document.createElement('div');
    const a = document.createElement('a');
    a.className = 'pname'; a.href = libFor(p, cc || pageCountries(p)[0]); a.target = '_blank'; a.rel = 'noopener';
    a.textContent = p.pageName || p.pageId; a.title = 'Voir ses publicités actives dans Meta';
    const id = document.createElement('span'); id.className = 'pid'; id.textContent = p.pageId ? 'ID ' + p.pageId : 'ID inconnu';
    nameBox.append(a, id);

    const chips = document.createElement('div'); chips.className = 'chips';
    for (const c of pageCountries(p)) {
      const chip = document.createElement('a');
      chip.className = 'chip' + (c === cc ? ' cur' : '');
      chip.href = libFor(p, c); chip.target = '_blank'; chip.rel = 'noopener';
      const n = (p.stats || {})[c];
      chip.title = `${cname(c)}${n ? ' : ' + n + ' publicités actives le ' + (p.checkedAt || '') : ''} - cliquer pour les voir dans Meta`;
      chip.append(flagEl(c));
      if (n) { const b = document.createElement('b'); b.textContent = String(n); chip.append(b); }
      chips.appendChild(chip);
    }
    if (p.newIn && p.newIn === db.seedVersion) { const nw = document.createElement('span'); nw.className = 'chip new'; nw.textContent = 'Nouveau'; nw.title = 'Ajoutée par la dernière mise à jour'; chips.prepend(nw); }
    if (p.dropped) { const g = document.createElement('span'); g.className = 'chip gone'; g.textContent = 'sortie de la liste le ' + p.dropped; chips.appendChild(g); }
    if (p.otherAds > 0 && !p.dropped) { const o = document.createElement('span'); o.className = 'chip other'; o.textContent = `🌍 +${p.otherAds}`; o.title = `${p.otherAds} publicités actives dans d'autres pays que ces 6`; chips.appendChild(o); }

    const tot = totalAds(p);
    const total = document.createElement(tot ? 'a' : 'span');
    total.className = 'total';
    total.textContent = tot ? String(tot) : '–';
    if (tot) {
      total.href = libFor(p, 'ALL'); total.target = '_blank'; total.rel = 'noopener';
      total.title = `${tot} publicités actives en tout dans la Bibliothèque publicitaire le ${p.checkedAt || db.seedCheckedAt || ''} - cliquer pour les voir`;
    } else total.title = 'Pas encore compté';

    const cod = document.createElement('span');
    if (isDrop(p)) { cod.className = 'tag-cod D'; cod.textContent = 'Carte'; cod.title = CARD_TITLE; }
    else if (p.tier) { cod.className = 'tag-cod ' + p.tier; cod.textContent = TIER_LABEL[p.tier] || p.tier; cod.title = TIER_TITLE[p.tier] || ''; }
    const openLib = document.createElement('a');
    openLib.className = 'btn primary'; openLib.target = '_blank'; openLib.rel = 'noopener';
    openLib.href = libFor(p, cc || 'ALL');
    openLib.textContent = 'Ouvrir dans Ad Library';
    openLib.title = cc ? `Ses publicités actives en ${cname(cc)}` : 'Toutes ses publicités actives (tous pays)';
    if ((p.titles || []).length) a.title = 'Produits : ' + p.titles.join(' · ');

    // Product page: a direct link once the extension has seen where this page's ads lead; before that,
    // the button opens the page's ads and the Ad Library script jumps to the first product page it finds.
    const prod = document.createElement('div'); prod.className = 'prod';
    const openProd = document.createElement('a');
    openProd.className = 'btn'; openProd.target = '_blank'; openProd.rel = 'noopener';
    openProd.textContent = 'Ouvrir la page produit';
    if (p.productUrl) {
      openProd.href = p.productUrl;
      openProd.title = p.productUrl;
      const dom = document.createElement('span'); dom.className = 'pid'; dom.textContent = p.productDomain || '';
      prod.append(openProd, dom);
    } else if (p.pageId) {
      openProd.href = '#';
      openProd.removeAttribute('target');
      openProd.title = 'Ouvre la page produit de la boutique (le lien est lu dans ses publicités, puis gardé)';
      openProd.addEventListener('click', async (e) => {
        e.preventDefault();
        openProd.textContent = 'Ouverture…';
        const r = await send({ type: 'findProduct', pageId: String(p.pageId) });
        openProd.textContent = r.ok ? 'Ouvrir la page produit' : 'Réessayer';
      });
      prod.append(openProd);
    }

    const note = document.createElement('input');
    note.type = 'text'; note.value = p.note || ''; note.placeholder = 'Note...'; note.maxLength = 300;
    note.addEventListener('change', async () => { p.note = note.value; await chrome.storage.local.set({ ['page:' + p.key]: p }); });
    // The team does not change the lists: it can only take back a page it added itself.
    const ownPage = p.source !== 'cod-list' && !isDrop(p);
    // In "Mes pages", "Retirer" only takes the page out of Mes pages (a page of a list stays in its list).
    const del = saved || isAdmin() || ownPage ? document.createElement('button') : null;
    if (del) {
      del.className = 'btn'; del.textContent = 'Retirer';
      del.title = saved ? 'Retirer de « Mes pages »' : 'Retirer la page';
      del.addEventListener('click', () => send(saved ? { type: 'unstarPage', key: p.key } : { type: 'removePage', key: p.key }));
    }

    tr.append(td(nameBox), td(total), td(chips), td(p.tier || isDrop(p) ? cod : ''), td(prod), td(openLib), ...(isAdmin() ? [td(note)] : []), td(del));
    body.appendChild(tr);
  }
}

// ---- presets --------------------------------------------------------------

function renderPresets() {
  $('#n-presets').textContent = db.presets.length;
  const list = $('#presets-list');
  list.textContent = '';
  $('#presets-empty').hidden = db.presets.length > 0;
  db.presets.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'card';
    const h = document.createElement('h3'); h.textContent = p.name;
    const facets = document.createElement('div'); facets.className = 'facets';
    Object.entries(p.facets || {}).forEach(([k, v]) => { const s = document.createElement('span'); s.className = 'facet'; s.textContent = `${k} : ${v}`; facets.appendChild(s); });
    const row = document.createElement('div'); row.className = 'row';
    const open = document.createElement('a'); open.className = 'btn primary'; open.href = p.url; open.target = '_blank'; open.rel = 'noopener'; open.textContent = 'Ouvrir dans Meta';
    const ren = document.createElement('button'); ren.className = 'btn'; ren.textContent = 'Renommer';
    ren.addEventListener('click', () => {
      const input = document.createElement('input'); input.type = 'text'; input.value = p.name; input.maxLength = 80;
      h.replaceWith(input); input.focus(); input.select();
      const done = () => send({ type: 'renamePreset', id: p.id, name: input.value });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
      input.addEventListener('blur', done, { once: true });
    });
    const del = document.createElement('button'); del.className = 'btn'; del.textContent = 'Supprimer';
    del.addEventListener('click', () => send({ type: 'deletePreset', id: p.id }));
    const date = document.createElement('span'); date.className = 'muted'; date.textContent = fmtDate(p.createdAt);
    row.append(open, ren, del, date);
    card.append(h, facets, row);
    list.appendChild(card);
  });
}

// ---- export / import ------------------------------------------------------

function saveFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
const stamp = () => new Date().toISOString().slice(0, 10);

function exportJson() {
  return JSON.stringify({ app: 'HB Power Spy', version: 1, exportedAt: new Date().toISOString(), ads: db.ads, pages: db.pages, presets: db.presets }, null, 1);
}
function adsCsv() {
  const head = ['Library ID', 'Page', 'Page ID', 'Pays', 'Statut', 'Début de diffusion', 'Média', 'CTA', 'Domaine', 'Lien de destination', 'Titre', 'Texte', 'Tags', 'Note', 'Lien Ad Library', 'Enregistrée le'];
  return toCsv([head, ...db.ads.map((a) => [a.id, a.pageName, a.pageId, a.country, a.status, a.started, a.mediaType, a.cta, a.domain, a.landingUrl, a.linkTitle, a.text, (a.tags || []).join(' | '), a.note, a.adUrl, fmtDate(a.savedAt)])]);
}
function pagesCsv() {
  const head = ['Page', 'Page ID', 'Pays', ...COUNTRY_ORDER.map((c) => 'Pubs actives ' + c), 'Pubs actives tous pays', 'COD', 'Produits', 'Note', 'Source', 'Compté le', 'Lien Ad Library', 'Page produit'];
  return toCsv([head, ...db.pages.map((p) => [p.pageName, p.pageId, pageCountries(p).join(' | '), ...COUNTRY_ORDER.map((c) => (p.stats || {})[c] || ''), p.allAds || '',
    isDrop(p) ? 'Carte' : TIER_LABEL[p.tier] || '', (p.titles || []).join(' | '), p.note, p.source === 'cod-list' ? 'Liste COD' : isDrop(p) ? 'Dropshippers' : 'Ajoutée', p.checkedAt || fmtDate(p.savedAt), libFor(p, pageCountries(p)[0]), p.productUrl || ''])]);
}

async function importJson(text) {
  const data = JSON.parse(text);
  if (!data || !['HB Power Spy', 'ShoppSpy'].includes(data.app)) throw new Error("Ce fichier n'est pas un export HB Power Spy");
  const cur = await chrome.storage.local.get(null);
  const put = {};
  let ads = 0, pages = 0, presets = 0;
  for (const a of data.ads || []) {
    if (!a || !/^\d{6,20}$/.test(String(a.id))) continue;
    if (!cur['ad:' + a.id]) { put['ad:' + a.id] = a; ads++; }
  }
  for (const p of data.pages || []) {
    if (!p || !p.key || typeof p.key !== 'string') continue;
    if (!cur['page:' + p.key]) { put['page:' + p.key] = p; pages++; }
  }
  const have = new Set((cur.presets || []).map((p) => p.url));
  const merged = [...(cur.presets || [])];
  for (const p of data.presets || []) {
    if (!p || typeof p.url !== 'string' || !/^https:\/\/([a-z0-9-]+\.)?facebook\.com\/ads\/library\//.test(p.url)) continue;
    if (!have.has(p.url)) { merged.push(p); have.add(p.url); presets++; }
  }
  put.presets = merged;
  await chrome.storage.local.set(put);
  return { ads, pages, presets };
}

// ---- boot -----------------------------------------------------------------

function renderSettings() {
  $('#set-auto').checked = !!db.settings.autoDownload;
  $('#set-folder').value = db.settings.folder || 'HB Power Spy';
}
function renderBanner() {
  const st = db.updateStatus;
  const el = $('#new-version');
  el.textContent = '';
  el.hidden = !(st && st.newExtension);
  if (el.hidden) return;
  const a = document.createElement('a');
  a.href = st.downloadUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Ouvrir le dossier de téléchargement (version ' + st.newExtension + ')';
  el.append(document.createTextNode(`Une nouvelle version de l'extension est disponible (vous avez la ${chrome.runtime.getManifest().version}). `), a,
    document.createTextNode(' - remplacez le dossier de l\'extension par le nouveau, puis rechargez-la dans la page des extensions.'));
}
// ---- Seeds Spy: seed sellers in every country (stores, by zone) and the worldwide dropshippers who sell seeds ----
const SEED_SORT = new Set(['regionAds', 'africaAds', 'seedAds', 'codAds']);
const SEED_ZONES = ['Afrique', 'Europe', 'Amériques', 'Golfe & Moyen-Orient', 'Asie', 'Océanie', 'Monde'];
const zoneRank = (z) => { const i = SEED_ZONES.indexOf(z); return i < 0 ? SEED_ZONES.length : i; };
// Added by the last update of the list (the daily research keeps adding the seed sellers it finds).
const isNewSeed = (r) => !!r.addedAt && r.addedAt === db.seeds.checkedAt;
function filteredSeeds() {
  const q = $('#seeds-q').value.trim().toLowerCase();
  const zone = $('#seeds-zone').value, region = $('#seeds-region').value, kind = $('#seeds-kind').value, onlyNew = $('#seeds-new').value === 'new';
  const k = SEED_SORT.has($('#seeds-sort').value) ? $('#seeds-sort').value : 'regionAds';
  return db.seeds.rows
    .filter((r) => (!zone || r.zone === zone) && (!region || r.region === region) && (!kind || r.kind === kind) && (!onlyNew || isNewSeed(r))
      && (!q || [r.pageName, r.region, r.zone, r.kind, ...r.ads.map((a) => a.title)].join(' ').toLowerCase().includes(q)))
    // stores first, then the worldwide dropshippers
    .sort((a, b) => ((a.list === 'drop') - (b.list === 'drop')) || (b[k] - a[k]) || a.pageName.localeCompare(b.pageName));
}
function renderSeeds() {
  const rows = db.seeds.rows;
  $('#n-seeds').textContent = rows.length;
  const stores = rows.filter((r) => r.list !== 'drop');
  const zones = Array.from(new Set(rows.map((r) => r.zone).filter(Boolean))).sort((a, b) => zoneRank(a) - zoneRank(b) || a.localeCompare(b));
  const byZone = zones.filter((z) => z !== 'Monde').map((z) => `${z} ${stores.filter((r) => r.zone === z).length}`).join(' · ');
  $('#seeds-sub').textContent = rows.length
    ? `${stores.length} pages qui vendent des graines (${byZone}; ${stores.filter((r) => r.codAds > 0).length} parlent de paiement à la livraison) et ${rows.length - stores.length} dropshippers mondiaux · mise à jour du ${db.seeds.checkedAt}${rows.some(isNewSeed) ? ` : ${rows.filter(isNewSeed).length} nouvelle(s)` : ''}`
    : '';
  fillSelect($('#seeds-zone'), zones, 'Toutes les zones');
  const zone = $('#seeds-zone').value;
  fillSelect($('#seeds-region'), Array.from(new Set(rows.filter((r) => !zone || r.zone === zone).map((r) => r.region).filter(Boolean))).sort(), 'Tous les pays');
  fillSelect($('#seeds-kind'), Array.from(new Set(rows.map((r) => r.kind).filter(Boolean))).sort(), 'Tous les types');
  const list = filteredSeeds();
  const body = $('#seeds-table tbody');
  body.textContent = '';
  $('#seeds-empty').hidden = list.length > 0;
  $('#seeds-table').hidden = list.length === 0;
  const td = (...kids) => { const c = document.createElement('td'); c.append(...kids); return c; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  for (const r of list) {
    const tr = document.createElement('tr');
    const name = el('div', 'pname');
    name.append(el('b', '', r.pageName || r.pageId), document.createElement('br'), el('small', 'muted', [r.zone, r.region].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ')));
    const kind = el('span', 'chip' + (r.list === 'drop' ? ' other' : ''), r.kind || '');
    name.append(document.createElement('br'), kind);
    if (isNewSeed(r)) { const nw = el('span', 'chip new', 'Nouveau'); nw.title = 'Ajoutée le ' + r.addedAt; name.append(' ', nw); }
    const ads = el('div', 'seed-ads');
    r.ads.forEach((a, i) => {
      const link = el('a', 'seed-ad');
      link.href = 'https://www.facebook.com/ads/library/?id=' + encodeURIComponent(a.id);
      link.target = '_blank'; link.rel = 'noopener';
      link.append(el('b', '', r.ads.length > 1 ? `Pub ${i + 1}` : 'Pub trouvée'), el('small', '', ` ${a.title || '(sans titre)'} · « ${a.kw} »`));
      ads.append(link);
    });
    const lib = el('a', 'btn', 'Ouvrir dans Ad Library');
    lib.href = 'https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=page&view_all_page_id=' + encodeURIComponent(r.pageId);
    lib.target = '_blank'; lib.rel = 'noopener';
    tr.append(td(name), td(el('b', 'num', String(r.regionAds)), el('small', 'muted', ` / ${r.allAds} au total`)), td(String(r.africaAds)), td(String(r.seedAds)), td(String(r.codAds)), td(ads), td(lib));
    body.append(tr);
  }
}

function renderAll() { renderAccess(); renderAds(); renderPages(); renderSeeds(); renderPresets(); renderSettings(); renderBanner(); }

function show(view) {
  if (!isAdmin() && (view === 'data' || view === 'settings')) view = 'pages';
  const section = view === 'drop' || view === 'saved' ? 'pages' : view;
  if (section === 'pages') {
    const mode = view === 'drop' ? 'drop' : view === 'saved' ? 'saved' : 'cod';
    if (mode !== pagesMode) { pagesMode = mode; $('#pages-q').value = ''; $('#pages-country').value = ''; $('#pages-src').value = ''; }
    renderPages();
  }
  $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + section; });
  $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
}

document.addEventListener('DOMContentLoaded', async () => {
  $('#ver').textContent = 'v' + chrome.runtime.getManifest().version + ' · données locales';
  $$('#nav button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
  ['#ads-q', '#ads-country', '#ads-media', '#ads-tag', '#ads-sort'].forEach((s) => $(s).addEventListener('input', renderAds));
  ['#pages-q', '#pages-country', '#pages-src'].forEach((s) => $(s).addEventListener('input', renderPages));
  ['#seeds-q', '#seeds-zone', '#seeds-region', '#seeds-kind', '#seeds-new', '#seeds-sort'].forEach((s) => $(s).addEventListener('input', renderSeeds));
  $('#pages-update').addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Vérification...';
    await send({ type: 'checkUpdate' });
    e.target.disabled = false; e.target.textContent = 'Vérifier la mise à jour';
  });
  $('#seed-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    let msg;
    try {
      const r = await send({ type: 'applySeedFile', seed: JSON.parse(await f.text()) });
      msg = r && r.ok ? `Liste du ${r.checkedAt} chargée : ${r.added} nouvelle(s) page(s), ${r.seeded} au total.` : 'Import impossible : ' + (r && r.error);
    } catch (err) { msg = 'Import impossible : ' + err.message; }
    $('#seed-msg').textContent = msg;
    e.target.value = '';
  });
  $('#exp-json').addEventListener('click', () => saveFile(`hb-power-spy-${stamp()}.json`, exportJson(), 'application/json'));
  $('#exp-ads').addEventListener('click', () => saveFile(`hb-power-spy-publicites-${stamp()}.csv`, adsCsv(), 'text/csv'));
  $('#exp-pages').addEventListener('click', () => saveFile(`hb-power-spy-pages-${stamp()}.csv`, pagesCsv(), 'text/csv'));
  $('#imp-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const r = await importJson(await f.text());
      $('#imp-msg').textContent = `Importé : ${r.ads} publicité(s), ${r.pages} page(s), ${r.presets} filtre(s) ajoutés.`;
    } catch (err) {
      $('#imp-msg').textContent = 'Import impossible : ' + err.message;
    }
    e.target.value = '';
  });
  $('#wipe').addEventListener('click', async () => {
    if (!confirm('Effacer toutes les publicités, pages et filtres enregistrés dans ce navigateur ?')) return;
    const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith('ad:') || k.startsWith('page:') || k === 'presets');
    await chrome.storage.local.remove(keys);
  });
  $('#set-auto').addEventListener('change', (e) => send({ type: 'setSettings', settings: { autoDownload: e.target.checked } }));
  $('#set-folder').addEventListener('change', (e) => send({ type: 'setSettings', settings: { folder: e.target.value.trim() || 'HB Power Spy' } }));

  await send({ type: 'ensureSeed' });
  $('#gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#gate-msg');
    msg.textContent = 'Vérification…';
    const r = await send({ type: 'login', user: $('#gate-user').value, password: $('#gate-pass').value });
    if (r.ok && r.granted) { $('#gate-user').value = ''; $('#gate-pass').value = ''; msg.textContent = ''; }
    else msg.textContent = r.ok ? "Nom d'utilisateur ou mot de passe incorrect." : 'Vérification impossible : ' + r.error;
  });
  await load();
  renderAll();
  if (!db.updateStatus || Date.now() - db.updateStatus.at > 6 * 3600 * 1000) send({ type: 'checkUpdate' });
  const first = (location.hash || '').slice(1);
  show(['ads', 'saved', 'pages', 'drop', 'seeds', 'presets', 'data', 'settings'].includes(first) ? first : (db.role === 'team' ? 'pages' : 'ads'));
  chrome.storage.onChanged.addListener(async (_c, area) => {
    if (area !== 'local') return;
    const before = db.role;
    await load();
    renderAll();
    if (db.role !== before) show(db.role === 'team' ? 'pages' : (location.hash || '#ads').slice(1));
  });
});

// used by the automated test
window.__shoppspy = { exportJson, adsCsv, pagesCsv, importJson, db, filteredPages };
