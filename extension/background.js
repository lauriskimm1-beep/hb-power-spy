// HB Power Spy - background service worker.
// Single writer for chrome.storage.local, thumbnail maker and download manager.
//
// Storage layout (chrome.storage.local):
//   "ad:<libraryId>"   -> saved ad
//   "page:<key>"       -> saved page (advertiser); key = page id when known, else normalised name
//   "presets"          -> [{id, name, url, facets, createdAt}]
//   "settings"         -> {autoDownload, folder}
//   "seedVersion"      -> version of the COD page list currently loaded ("cod-YYYY-MM-DD")
//   "updateStatus"     -> result of the last automatic update check

const DEFAULT_SETTINGS = { autoDownload: false, folder: 'HB Power Spy' };

const get = (keys) => chrome.storage.local.get(keys);
const set = (obj) => chrome.storage.local.set(obj);

async function getSettings() {
  const { settings } = await get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

function safeName(s, max = 60) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[^\w\- .]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, max) || 'ad';
}

function extOf(url, type) {
  try {
    const m = new URL(url).pathname.match(/\.(mp4|mov|webm|jpe?g|png|webp|gif)$/i);
    if (m) return m[1].toLowerCase().replace('jpeg', 'jpg');
  } catch (_) { /* ignore */ }
  return type === 'video' ? 'mp4' : 'jpg';
}

function pageKey(page) {
  if (page.pageId) return String(page.pageId);
  return 'n_' + String(page.pageName || page.pageUrl || '').toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '_').slice(0, 80);
}

// Small JPEG thumbnail kept with the ad: Meta's media links expire, the thumbnail does not.
async function makeThumb(url) {
  if (!url) return '';
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return '';
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
    const bytes = new Uint8Array(await out.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return 'data:image/jpeg;base64,' + btoa(bin);
  } catch (e) {
    return '';
  }
}

async function downloadMedia(ad) {
  const settings = await getSettings();
  const media = (ad.media || []).filter((m) => m && m.url && /^https:\/\//.test(m.url));
  const base = `${safeName(settings.folder, 40)}/${safeName(ad.pageName, 40)}_${safeName(ad.id, 24)}`;
  const started = [];
  const failed = [];
  for (let i = 0; i < media.length; i++) {
    const m = media[i];
    const filename = `${base}${media.length > 1 ? '_' + (i + 1) : ''}.${extOf(m.url, m.type)}`;
    try {
      const id = await chrome.downloads.download({ url: m.url, filename, conflictAction: 'uniquify', saveAs: false });
      started.push({ id, filename, type: m.type });
    } catch (e) {
      failed.push({ url: m.url, error: String(e && e.message || e) });
    }
  }
  return { started, failed, total: media.length };
}

async function saveAd(ad) {
  if (!ad || !ad.id) throw new Error('missing ad id');
  const key = 'ad:' + ad.id;
  const prev = (await get(key))[key];
  const now = Date.now();
  const thumbSrc = (ad.media || []).map((m) => m.poster || (m.type === 'image' ? m.url : '')).find(Boolean) || '';
  const thumb = (prev && prev.thumb) || (await makeThumb(thumbSrc));
  const merged = {
    ...(prev || {}),
    ...ad,
    thumb,
    tags: (prev && prev.tags) || ad.tags || [],
    note: (prev && prev.note) || ad.note || '',
    savedAt: (prev && prev.savedAt) || now,
    updatedAt: now,
  };
  await set({ [key]: merged });
  const settings = await getSettings();
  let download = null;
  if (settings.autoDownload && !prev) download = await downloadMedia(merged);
  return { ad: merged, isNew: !prev, download };
}

async function savePage(page) {
  if (!page || !(page.pageName || page.pageId)) throw new Error('missing page');
  const key = 'page:' + pageKey(page);
  const prev = (await get(key))[key];
  const now = Date.now();
  const merged = {
    ...(prev || {}),
    ...page,
    key: pageKey(page),
    note: (prev && prev.note) || page.note || '',
    countries: Array.from(new Set([...(prev && prev.countries || []), ...(page.country ? [page.country] : [])])),
    savedAt: (prev && prev.savedAt) || now,
    // "Mes pages": the pages the user saved to come back to, from the Ad Library cards. A page of the
    // COD or dropshipper list stays in its list and is marked as well.
    starred: true, starredAt: (prev && prev.starred && prev.starredAt) || now,
    updatedAt: now,
  };
  delete merged.country;
  await set({ [key]: merged });
  return { page: merged, isNew: !prev };
}

function facetsFromUrl(url) {
  const out = {};
  try {
    const p = new URL(url).searchParams;
    const pick = (k, label) => { const v = p.get(k); if (v && v !== 'all' && v !== 'ALL') out[label] = v; };
    pick('country', 'Pays');
    pick('q', 'Mot-clé');
    pick('active_status', 'Statut');
    pick('media_type', 'Média');
    pick('ad_type', 'Type');
    pick('search_type', 'Recherche');
    pick('view_all_page_id', 'Page ID');
    pick('start_date[min]', 'Début min');
    pick('start_date[max]', 'Début max');
    if (p.get('country') === 'ALL') out['Pays'] = 'Tous';
  } catch (_) { /* ignore */ }
  return out;
}

async function savePreset({ name, url }) {
  if (!url || !/^https:\/\/www\.facebook\.com\/ads\/library\//.test(url)) throw new Error('not an Ad Library URL');
  const { presets = [] } = await get('presets');
  const preset = {
    id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name || '').trim().slice(0, 80) || 'Filtre sans nom',
    url,
    facets: facetsFromUrl(url),
    createdAt: Date.now(),
  };
  presets.unshift(preset);
  await set({ presets });
  return { preset, presets };
}

// ---- personal logins ---------------------------------------------------------
// role "admin": everything. role "team": look and research only (no change to the lists, the data or the settings).
const ACCESS_PATH = 'data/access.json';
const normUser = (u) => String(u || '').trim().toLowerCase();
const hashLogin = async (user, password) => {
  const text = 'hbps:' + normUser(user) + ':' + String(password || '');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
};
const validAccess = (d) => (Array.isArray(d && d.codes) ? d.codes : [])
  .filter((c) => c && /^[0-9a-f]{64}$/.test(String(c.hash)) && (c.role === 'admin' || c.role === 'team'))
  .map((c) => ({ hash: c.hash, role: c.role }));
// The online list decides; the copy shipped with the extension is only used when the network does not answer.
async function accessList() {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/lauriskimm1-beep/hb-power-spy/main/${ACCESS_PATH}`, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const list = validAccess(await res.json());
    if (!list.length) throw new Error('empty list');
    return { list, online: true };
  } catch (_) {
    try { return { list: validAccess(await (await fetch(chrome.runtime.getURL('access.json'))).json()), online: false }; }
    catch (_e) { return { list: [], online: false }; }
  }
}
async function login(user, password) {
  if (!normUser(user) || !password) return { granted: false };
  const hash = await hashLogin(user, password);
  const { list } = await accessList();
  const hit = list.find((c) => c.hash === hash);
  if (!hit) return { granted: false };
  await set({ access: { hash, role: hit.role, user: normUser(user).slice(0, 60), at: Date.now() } });
  return { granted: true, role: hit.role };
}
// A code that was withdrawn online stops working at the next check. No answer from the network changes nothing.
async function recheckAccess() {
  const { access } = await get('access');
  if (!access) return { role: '' };
  const { list, online } = await accessList();
  if (!online) return { role: access.role };
  const hit = list.find((c) => c.hash === access.hash);
  if (!hit) { await chrome.storage.local.remove('access'); return { role: '' }; }
  if (hit.role !== access.role) await set({ access: { ...access, role: hit.role } });
  return { role: hit.role };
}
const currentRole = async () => { const { access } = await get('access'); return access && access.role ? access.role : ''; };

const fromAList = (p) => !!p && (p.source === 'cod-list' || p.source === 'drop-list');
// A page is in "Mes pages" when the user saved it, or added it before v0.13 (it is in no list).
const isMine = (p) => !!p && (!!p.starred || !fromAList(p));

// Take a page out of "Mes pages": a page of a list goes back to being only in its list, any other is removed.
async function unstarPage(key) {
  const k = 'page:' + key;
  const prev = (await get(k))[k];
  if (!prev) return { removed: false };
  if (fromAList(prev)) { await set({ [k]: { ...prev, starred: false, starredAt: 0, updatedAt: Date.now() } }); return { removed: false, unstarred: true }; }
  await chrome.storage.local.remove(k);
  return { removed: true };
}

async function getState() {
  const all = await get(null);
  const adIds = [];
  const pageKeys = [];
  const savedPageKeys = [];
  for (const k of Object.keys(all)) {
    if (k.startsWith('ad:')) adIds.push(k.slice(3));
    else if (k.startsWith('page:')) { pageKeys.push(k.slice(5)); if (isMine(all[k])) savedPageKeys.push(k.slice(5)); }
  }
  return { adIds, pageKeys, savedPageKeys, presets: all.presets || [], settings: { ...DEFAULT_SETTINGS, ...(all.settings || {}) }, role: (all.access && all.access.role) || '', user: (all.access && all.access.user) || '' };
}

// ---- Page list: bundled copy + automatic updates from the project's GitHub repository ----------
// The list ships with the extension (seed-pages.json). A newer data/pages.json is published in the
// repository after every research run; the extension looks there a few times a day and loads it.
// Notes and pages added by the user are never overwritten.

const REPO = 'lauriskimm1-beep/hb-power-spy';
const RAW = `https://raw.githubusercontent.com/${REPO}/main`;
const PAGES_URL = `${RAW}/data/pages.json`;
const MANIFEST_URL = `${RAW}/extension/manifest.json`;
// Where the team gets a new version: the shared Drive folder (only the invited Google accounts can open it).
const DOWNLOAD_URL = 'https://drive.google.com/drive/folders/1d910qWLzW8i1fM2rRI3mge5CqDOLvpXd';
// A list published a second time on the same day carries a suffix (cod-2026-11-27.2); plain text
// comparison keeps the order: .2 is after the bare date and before the next day.
const VERSION_RE = /^cod-\d{4}-\d{2}-\d{2}(\.[1-9])?$/;

// The file holds two lists: `pages` (cash-on-delivery stores) and, optionally, `dropshippers`
// (card-payment stores). Both end up as page records; `list` says which one a page belongs to.
const LIST_SOURCE = { cod: 'cod-list', drop: 'drop-list' };
function validSeed(seed) {
  if (!seed || !VERSION_RE.test(String(seed.version)) || !Array.isArray(seed.pages) || seed.pages.length > 5000) return null;
  const hasDrop = Array.isArray(seed.dropshippers) && seed.dropshippers.length <= 5000;
  const pages = [];
  const seen = new Set();
  for (const [list, src] of [['cod', seed.pages], ['drop', hasDrop ? seed.dropshippers : []]]) for (const p of src) {
    if (!p || !/^\d{5,20}$/.test(String(p.pageId)) || seen.has(String(p.pageId))) continue;
    seen.add(String(p.pageId));
    const stats = {};
    for (const [k, v] of Object.entries(p.stats || {})) if (/^[A-Z]{2}$/.test(k) && Number.isFinite(v) && v > 0) stats[k] = Math.round(v);
    pages.push({
      pageId: String(p.pageId), pageName: String(p.pageName || '').slice(0, 200),
      countries: (Array.isArray(p.countries) ? p.countries : []).filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 30),
      stats, allAds: Number(p.allAds) || 0, otherAds: Number(p.otherAds) || 0,
      tier: /^[ABC]$/.test(p.tier) ? p.tier : '',
      titles: (Array.isArray(p.titles) ? p.titles : []).map((t) => String(t).slice(0, 120)).slice(0, 3),
      list,
    });
  }
  const checkedAt = String(seed.checkedAt || seed.version.slice(4)).slice(0, 10);
  const seeds = validSeeds(seed);
  return { version: seed.version, checkedAt, pages, hasDrop, dropCheckedAt: hasDrop ? String(seed.dropCheckedAt || checkedAt).slice(0, 10) : '', seeds };
}

// Third, optional list: `seeds`, the seed sellers shown in the "Seeds Spy" tab. Kept apart from the page
// records (one storage key), so it never mixes with the COD and dropshipper lists.
const SEED_KINDS = new Set(['store', 'drop']);
function validSeeds(seed) {
  if (!Array.isArray(seed.seeds) || !seed.seeds.length || seed.seeds.length > 5000) return null;
  const at = String(seed.seedsCheckedAt || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(at)) return null;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
  const txt = (v, n) => String(v || '').slice(0, n);
  const rows = [];
  const seen = new Set();
  for (const p of seed.seeds) {
    if (!p || !/^\d{5,20}$/.test(String(p.pageId)) || seen.has(String(p.pageId))) continue;
    seen.add(String(p.pageId));
    rows.push({
      pageId: String(p.pageId), pageName: txt(p.pageName, 200), list: SEED_KINDS.has(p.list) ? p.list : 'store',
      region: txt(p.region, 120), kind: txt(p.kind, 80),
      // zone: Afrique, Europe, Amériques, Golfe & Moyen-Orient, Asie, Océanie, or Monde for the dropshippers
      // (lists from before v0.13 only had African stores).
      zone: txt(p.zone, 40) || (p.list === 'drop' ? 'Monde' : 'Afrique'),
      addedAt: /^\d{4}-\d{2}-\d{2}$/.test(String(p.addedAt || '')) ? String(p.addedAt) : '',
      africaAds: num(p.africaAds), regionAds: p.regionAds === undefined ? num(p.africaAds) : num(p.regionAds), seedAds: num(p.seedAds), codAds: num(p.codAds), allAds: num(p.allAds),
      ads: (Array.isArray(p.ads) ? p.ads : []).filter((a) => a && /^\d{5,25}$/.test(String(a.id))).slice(0, 3)
        .map((a) => ({ id: String(a.id), title: txt(a.title, 120), kw: txt(a.kw, 60) })),
    });
  }
  return rows.length ? { checkedAt: at, rows } : null;
}

async function applySeed(rawSeed) {
  const seed = validSeed(rawSeed);
  if (!seed) throw new Error('fichier de liste invalide');
  const cur = await get(null);
  const firstLoad = !cur.seedVersion;
  const now = Date.now();
  const put = { seedVersion: seed.version, seedCheckedAt: seed.checkedAt };
  if (seed.hasDrop) put.dropCheckedAt = seed.dropCheckedAt;
  // A file without the seeds list says nothing about it: the one already loaded stays.
  if (seed.seeds) { put.seedsList = seed.seeds; put.seedsCheckedAt = seed.seeds.checkedAt; }
  const fromList = (p) => !!p && (p.source === 'cod-list' || p.source === 'drop-list');
  const ids = new Set();
  let added = 0;
  for (const p of seed.pages) {
    const key = 'page:' + p.pageId;
    const prev = cur[key];
    ids.add(key);
    const isNew = !firstLoad && !prev;
    if (isNew) added++;
    const mine = prev && !fromList(prev) ? (prev.countries || []) : [];
    put[key] = {
      ...(prev || {}),
      key: p.pageId, pageId: p.pageId,
      pageName: p.pageName || (prev && prev.pageName) || '',
      countries: Array.from(new Set([...p.countries, ...mine])),
      stats: p.stats, allAds: p.allAds, otherAds: p.otherAds, tier: p.tier, titles: p.titles,
      checkedAt: p.list === 'drop' ? seed.dropCheckedAt : seed.checkedAt, source: LIST_SOURCE[p.list], dropped: '',
      newIn: isNew ? seed.version : (prev && prev.newIn === seed.version ? prev.newIn : ''),
      firstSeen: (prev && prev.firstSeen) || seed.checkedAt,
      note: (prev && prev.note) || '',
      // a page the user had saved stays in "Mes pages" when it comes into a list
      starred: !!(prev && (prev.starred || !fromList(prev))),
      starredAt: prev && (prev.starred || !fromList(prev)) ? (prev.starredAt || prev.savedAt || now) : 0,
      savedAt: (prev && prev.savedAt) || now, updatedAt: now,
    };
  }
  let dropped = 0;
  for (const [key, prev] of Object.entries(cur)) {
    if (!key.startsWith('page:') || ids.has(key) || !fromList(prev) || prev.dropped) continue;
    // A file without a dropshippers list says nothing about them: leave those pages as they are.
    if (prev.source === 'drop-list' && !seed.hasDrop) continue;
    put[key] = { ...prev, stats: {}, dropped: seed.checkedAt, newIn: '', updatedAt: now };
    dropped++;
  }
  await set(put);
  return { seeded: seed.pages.length, added, dropped, version: seed.version, checkedAt: seed.checkedAt };
}

// Is this file worth loading? Yes when it is newer, and also when it carries a dropshippers list this
// browser does not have yet: an older copy of the extension may have loaded the same file without it.
function seedIsNews(cur, seed) {
  if (!cur.seedVersion || cur.seedVersion < seed.version) return true;
  if (cur.seedVersion !== seed.version) return false;
  const drop = Array.isArray(seed.dropshippers) && seed.dropshippers.length ? String(seed.dropCheckedAt || seed.checkedAt || '') : '';
  const seeds = Array.isArray(seed.seeds) && seed.seeds.length ? String(seed.seedsCheckedAt || '') : '';
  return (!!drop && (cur.dropCheckedAt || '') < drop) || (!!seeds && (cur.seedsCheckedAt || '') < seeds);
}

// Bundled list: used at first install, or when the extension itself ships a newer list.
async function ensureSeed() {
  const seed = await (await fetch(chrome.runtime.getURL('seed-pages.json'))).json();
  const cur = await get(['seedVersion', 'dropCheckedAt', 'seedsCheckedAt']);
  if (!seedIsNews(cur, seed)) return { seeded: 0, version: cur.seedVersion };
  return applySeed(seed);
}

const newerVersion = (a, b) => {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
};

async function checkUpdate() {
  const status = { at: Date.now(), ok: false, message: '', version: '', added: 0, newExtension: '', downloadUrl: DOWNLOAD_URL };
  try {
    const res = await fetch(PAGES_URL, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error(`la liste en ligne ne répond pas (HTTP ${res.status})`);
    let data;
    try { data = await res.json(); } catch (_) { throw new Error('la liste en ligne ne peut pas être lue'); }
    if (!validSeed(data)) throw new Error('la liste en ligne est invalide');
    const cur = await get(['seedVersion', 'dropCheckedAt', 'seedsCheckedAt']);
    if (!seedIsNews(cur, data)) {
      Object.assign(status, { ok: true, version: cur.seedVersion, message: 'liste à jour' });
    } else {
      const r = await applySeed(data);
      Object.assign(status, { ok: true, version: r.version, added: r.added, message: `mise à jour du ${r.checkedAt} chargée : ${r.added} nouvelle(s) page(s), ${r.seeded} au total` });
    }
  } catch (e) {
    status.message = String(e && e.message || e);
  }
  try { // is a newer extension published?
    const m = await (await fetch(MANIFEST_URL, { cache: 'no-store', credentials: 'omit' })).json();
    if (m && /^\d+(\.\d+){1,3}$/.test(String(m.version)) && newerVersion(m.version, chrome.runtime.getManifest().version)) status.newExtension = String(m.version);
  } catch (_) { /* optional */ }
  await set({ updateStatus: status });
  return status;
}

const UPDATE_ALARM = 'hbps-update';
// ---- self-reload ------------------------------------------------------------
// When the extension is loaded from a folder ("unpacked"), a small updater on the computer can
// replace the files in that folder. The browser keeps running the old copy until the extension
// is reloaded, so we compare the version on disk with the running one and reload ourselves.
const RELOAD_ALARM = 'selfReload';
async function reloadIfFilesChanged() {
  try {
    const r = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const disk = await r.json();
    const running = chrome.runtime.getManifest().version;
    if (disk && /^\d+(\.\d+){1,3}$/.test(String(disk.version)) && disk.version !== running) {
      chrome.runtime.reload();
      return true;
    }
  } catch (_) { /* folder being rewritten: try again at the next alarm */ }
  return false;
}

// After a reload the Ad Library tabs that are already open still hold the old, dead script.
// Put the new one in so the buttons keep working without refreshing the page.
async function reinject() {
  try {
    const m = chrome.runtime.getManifest();
    const cs = (m.content_scripts || [])[0];
    if (!cs || !chrome.scripting) return;
    const tabs = await chrome.tabs.query({ url: cs.matches });
    for (const t of tabs) {
      try {
        if (cs.css && cs.css.length) await chrome.scripting.insertCSS({ target: { tabId: t.id }, files: cs.css });
        await chrome.scripting.executeScript({ target: { tabId: t.id }, files: cs.js });
      } catch (_) { /* tab not ready or closed */ }
    }
  } catch (_) { /* ignore */ }
}

function scheduleUpdates() {
  chrome.alarms.get(UPDATE_ALARM, (a) => { if (!a) chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 1, periodInMinutes: 360 }); });
  chrome.alarms.get(RELOAD_ALARM, (a) => { if (!a) chrome.alarms.create(RELOAD_ALARM, { delayInMinutes: 1, periodInMinutes: 2 }); });
}
chrome.runtime.onInstalled.addListener(() => { reinject(); ensureSeed().catch(() => {}).then(scheduleUpdates); });
chrome.runtime.onStartup.addListener(scheduleUpdates);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === UPDATE_ALARM) { checkUpdate(); recheckAccess(); }
  if (a.name === RELOAD_ALARM) reloadIfFilesChanged();
});
scheduleUpdates();
reloadIfFilesChanged();

// Landing link without the tracking parameters added by the ad.
function cleanLanding(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (/(^|\.)(facebook|fb|instagram|whatsapp|messenger)\.com$|(^|\.)(wa|fb)\.me$/i.test(u.hostname)) return '';
    for (const k of Array.from(u.searchParams.keys())) if (/^(fbclid|utm|campaign_id|adset_id|ad_id|ad_name|placement|site_source)/i.test(k)) u.searchParams.delete(k);
    u.hash = '';
    return u.href.slice(0, 600);
  } catch (_) { return ''; }
}

// Called by the Ad Library script when it sees where a page's ad leads. Only pages already followed are updated.
async function learnSite(pageId, rawUrl) {
  const url = cleanLanding(rawUrl);
  if (!/^\d{5,20}$/.test(String(pageId || '')) || !url) return { learned: false };
  const key = 'page:' + pageId;
  const prev = (await get(key))[key];
  if (!prev) return { learned: false };
  if (prev.productUrl === url) return { learned: true, url };
  await set({ [key]: { ...prev, productUrl: url, productDomain: new URL(url).hostname.replace(/^www\./, ''), productSeenAt: Date.now() } });
  return { learned: true, url };
}

// What each role may ask for. Without a code: only what is needed to enter one.
const OPEN_TO_ALL = new Set(['getState', 'login', 'leaveAccess', 'openDashboard']);
const ADMIN_ONLY = new Set(['setSettings', 'applySeedFile']);
async function allowed(msg) {
  if (OPEN_TO_ALL.has(msg.type)) return true;
  const role = await currentRole();
  if (!role) return false;
  if (role === 'admin') return true;
  if (ADMIN_ONLY.has(msg.type)) return false;
  if (msg.type === 'removePage') { // the team keeps the lists as they are; only a page they added themselves can go
    const p = (await get('page:' + msg.key))['page:' + msg.key];
    return !p || (p.source !== 'cod-list' && p.source !== 'drop-list');
  }
  return true;
}

// ---- product page finder ------------------------------------------------------
// The store link is only visible on the ad cards. To open a product page that is not known yet, the page's ads
// are opened in a background tab; the Ad Library script finds the store link there and that tab becomes the
// product page. The user only sees the product page open.
const FINDERS = 'finders';
const finderList = async () => ((await chrome.storage.session.get(FINDERS))[FINDERS] || {});
const saveFinders = (f) => chrome.storage.session.set({ [FINDERS]: f });
async function findProduct(pageId, sender) {
  if (!/^\d{5,20}$/.test(String(pageId || ''))) throw new Error('page inconnue');
  const url = `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&is_targeted_country=false&media_type=all&search_type=page&view_all_page_id=${pageId}`;
  const from = sender && sender.tab;
  const tab = await chrome.tabs.create({ url, active: false, ...(from ? { index: from.index + 1, windowId: from.windowId } : {}) });
  const f = await finderList();
  f[tab.id] = { pageId: String(pageId), at: Date.now() };
  await saveFinders(f);
  return { tabId: tab.id };
}
async function finderDone(sender, url) {
  const tabId = sender && sender.tab && sender.tab.id;
  const f = await finderList();
  const job = f[tabId];
  if (!job) return { done: false };
  delete f[tabId];
  await saveFinders(f);
  if (url) {
    await learnSite(job.pageId, url);
    await chrome.tabs.update(tabId, { url: cleanLanding(url) || url, active: true });
  } else {
    await chrome.tabs.update(tabId, { active: true }); // nothing found: show the ads instead
  }
  return { done: true };
}

const handlers = {
  findProduct: (m, sender) => findProduct(m.pageId, sender),
  finderCheck: async (m, sender) => { const f = await finderList(); const job = sender && sender.tab && f[sender.tab.id]; return { pageId: job ? job.pageId : '' }; },
  productFound: (m, sender) => finderDone(sender, m.url),
  productNotFound: (m, sender) => finderDone(sender, ''),
  login: (m) => login(m.user, m.password),
  leaveAccess: async () => { await chrome.storage.local.remove('access'); return {}; },
  learnSite: (m) => learnSite(m.pageId, m.url),
  getState,
  ensureSeed: () => ensureSeed(),
  checkUpdate: () => checkUpdate(),
  applySeedFile: (m) => applySeed(m.seed),
  saveAd: (m) => saveAd(m.ad),
  removeAd: async (m) => { await chrome.storage.local.remove('ad:' + m.id); return { removed: true }; },
  savePage: (m) => savePage(m.page),
  unstarPage: (m) => unstarPage(String(m.key || '')),
  removePage: async (m) => { await chrome.storage.local.remove('page:' + m.key); return { removed: true }; },
  pageKey: async (m) => ({ key: pageKey(m.page) }),
  savePreset: (m) => savePreset(m),
  deletePreset: async (m) => {
    const { presets = [] } = await get('presets');
    const next = presets.filter((p) => p.id !== m.id);
    await set({ presets: next });
    return { presets: next };
  },
  renamePreset: async (m) => {
    const { presets = [] } = await get('presets');
    const next = presets.map((p) => (p.id === m.id ? { ...p, name: String(m.name || '').trim().slice(0, 80) || p.name } : p));
    await set({ presets: next });
    return { presets: next };
  },
  download: (m) => downloadMedia(m.ad),
  setSettings: async (m) => { const s = { ...(await getSettings()), ...(m.settings || {}) }; await set({ settings: s }); return { settings: s }; },
  openDashboard: async (m) => { await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html' + (m.hash || '')) }); return {}; },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const fn = msg && handlers[msg.type];
  if (!fn) return false;
  Promise.resolve()
    .then(() => allowed(msg))
    .then((yes) => { if (!yes) throw new Error('accès refusé : connectez-vous dans le tableau de bord'); return fn(msg, _sender); })
    .then((data) => sendResponse({ ok: true, ...data }))
    .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true; // async response
});
