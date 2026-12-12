import { STORAGE_KEYS, MSG } from './constants.js';

function fmt(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

function row(name, d) {
  const pct = d.orig ? Math.round(100 - (d.sent / d.orig) * 100) : 0;
  return `<tr><td>${name}</td><td class="num">${d.requests}</td><td class="num">${fmt(d.orig)}</td>` +
    `<td class="num">${fmt(d.sent)}</td><td class="num" style="color:#2e7d32;font-weight:600">${fmt(d.saved)} (${pct}%)</td></tr>`;
}

async function loadStats() {
  const r = await chrome.runtime.sendMessage({ type: MSG.STATS });
  const tbl = document.getElementById('tbl');
  tbl.innerHTML = '<tr><th>Period</th><th class="num">Images</th><th class="num">Original</th>' +
    '<th class="num">Loaded</th><th class="num">Saved</th></tr>' +
    row('Today', r.today) + row('7 days', r.last7) + row('30 days', r.last30) + row('All time', r.total);
}

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  const check = await chrome.runtime.sendMessage({ type: MSG.CHECK });
  const st = document.getElementById('state');
  st.textContent = check.enabled ? 'ON' : 'OFF';
  st.style.color = check.enabled ? '#2e7d32' : '#c62828';
  document.getElementById('srv').textContent = check.proxyHost;
  const ping = await chrome.runtime.sendMessage({ type: MSG.PING });
  const p = document.getElementById('ping');
  p.textContent = ping.ok ? 'ok ✓' : 'FAIL';
  p.style.color = ping.ok ? '#2e7d32' : '#c62828';

  const v = await chrome.storage.local.get({
    [STORAGE_KEYS.SERVER_URL]: '',
    [STORAGE_KEYS.EXCLUDE]: [],
  });
  if (v[STORAGE_KEYS.SERVER_URL]) document.getElementById('url').value = v[STORAGE_KEYS.SERVER_URL];
  if (v[STORAGE_KEYS.EXCLUDE].length) {
    document.getElementById('excl').value = v[STORAGE_KEYS.EXCLUDE].join('\n');
  }
  loadStats();
});

document.getElementById('save').addEventListener('click', async () => {
  let u = document.getElementById('url').value.trim();
  if (u && !/^https?:\/\//.test(u)) u = 'http://' + u;
  await chrome.storage.local.set({ [STORAGE_KEYS.SERVER_URL]: u.replace(/\/+$/, '') });
  const el = document.getElementById('saved');
  el.textContent = 'saved ✓';
  setTimeout(() => { el.textContent = ''; }, 2000);
});

document.getElementById('saveExcl').addEventListener('click', async () => {
  const list = document.getElementById('excl').value
    .split(/\n|,/)
    .map(s => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''))
    .filter(Boolean);
  await chrome.storage.local.set({ [STORAGE_KEYS.EXCLUDE]: [...new Set(list)] });
  const el = document.getElementById('savedExcl');
  el.textContent = 'saved ✓';
  setTimeout(() => { el.textContent = ''; }, 2000);
});

document.getElementById('reset').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: MSG.RESET });
  loadStats();
});
