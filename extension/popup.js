chrome.runtime.sendMessage({ type: 'getState' }, (r) => {
  if (!r || !r.ok) return;
  if (!r.role) { // no access code yet: the only useful thing is to open the dashboard and enter it
    document.querySelector('.stats').hidden = true;
    document.getElementById('lib').hidden = true;
    document.getElementById('dash').textContent = "Entrer mon code d'accès";
    return;
  }
  document.getElementById('ads').textContent = r.adIds.length;
  document.getElementById('pages').textContent = r.pageKeys.length;
  document.getElementById('presets').textContent = r.presets.length;
});
document.getElementById('dash').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));
document.getElementById('lib').addEventListener('click', () => chrome.tabs.create({ url: 'https://www.facebook.com/ads/library/' }));
