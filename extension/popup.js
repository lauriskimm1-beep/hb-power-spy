chrome.runtime.sendMessage({ type: 'getState' }, (r) => {
  if (!r || !r.ok) return;
  document.getElementById('ads').textContent = r.adIds.length;
  document.getElementById('pages').textContent = r.pageKeys.length;
  document.getElementById('presets').textContent = r.presets.length;
});
document.getElementById('dash').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));
document.getElementById('lib').addEventListener('click', () => chrome.tabs.create({ url: 'https://www.facebook.com/ads/library/' }));
