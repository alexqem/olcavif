import { MSG } from './constants.js';

function fmt(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

function render(enabled, saved) {
  const st = document.getElementById('state');
  st.textContent = enabled ? 'ON' : 'OFF';
  st.className = 'state ' + (enabled ? 'on' : 'off');
  const btn = document.getElementById('toggle');
  btn.textContent = enabled ? 'Turn OFF' : 'Turn ON';
  btn.className = enabled ? 'on' : 'off';
  document.getElementById('saved').textContent = fmt(saved);
}

document.getElementById('ver').textContent = 'v' + chrome.runtime.getManifest().version;

async function refresh() {
  const [check, stats] = await Promise.all([
    chrome.runtime.sendMessage({ type: MSG.CHECK }),
    chrome.runtime.sendMessage({ type: MSG.STATS }),
  ]);
  render(check.enabled, stats.today.saved);
}

document.getElementById('toggle').addEventListener('click', async () => {
  const r = await chrome.runtime.sendMessage({ type: MSG.TOGGLE });
  const stats = await chrome.runtime.sendMessage({ type: MSG.STATS });
  render(r.enabled, stats.today.saved);
});

document.getElementById('opts').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

refresh();
