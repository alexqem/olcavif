// olcAVIF background service worker (ES module).
// Toolbar icon click toggles ON/OFF. The extension counts saved bytes itself.
import {
  DEFAULT_SERVER, STORAGE_KEYS, MSG, CACHE_NAME, CACHE_TTL_MS,
  MAX_DATA_BYTES, CONCURRENCY, BASE64_CHUNK, BLOCK_RULE,
} from './constants.js';
import { createStats } from './stats.js';

// optional local override of the server address, gitignored file
// top-level await is not allowed in service workers, so init runs in an IIFE
let LOCAL = {};
let enabled = true;
let serverUrl = DEFAULT_SERVER;
const stats = createStats();

(async () => {
  try { LOCAL = (await import('./config.local.js')).LOCAL || {}; } catch {}
  if (LOCAL.serverUrl) serverUrl = LOCAL.serverUrl;

  const v = await chrome.storage.local.get({
    [STORAGE_KEYS.ENABLED]: true,
    [STORAGE_KEYS.SERVER_URL]: '',
  });
  enabled = v[STORAGE_KEYS.ENABLED];
  if (v[STORAGE_KEYS.SERVER_URL]) serverUrl = v[STORAGE_KEYS.SERVER_URL];
  await stats.load();
  updateBadge();
})();

chrome.storage.onChanged.addListener(chg => {
  if (chg[STORAGE_KEYS.SERVER_URL]) {
    serverUrl = chg[STORAGE_KEYS.SERVER_URL].newValue || DEFAULT_SERVER;
  }
});

// ---- toolbar click = toggle ----
chrome.action.onClicked.addListener(async () => {
  enabled = !enabled;
  await chrome.storage.local.set({ [STORAGE_KEYS.ENABLED]: enabled });
  await applyRules(enabled);
  updateBadge();
});

function updateBadge() {
  chrome.action.setBadgeText({ text: enabled ? 'ON' : 'OFF' });
  chrome.action.setBadgeBackgroundColor({ color: enabled ? '#2e7d32' : '#9e9e9e' });
  chrome.action.setTitle({ title: `olcAVIF: ${enabled ? 'ON' : 'OFF'} (click to toggle)` });
}

async function applyRules(on) {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [BLOCK_RULE.id],
    addRules: on ? [BLOCK_RULE] : [],
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const v = await chrome.storage.local.get({
    [STORAGE_KEYS.ENABLED]: true,
    [STORAGE_KEYS.SERVER_URL]: '',
  });
  enabled = v[STORAGE_KEYS.ENABLED];
  if (v[STORAGE_KEYS.SERVER_URL]) serverUrl = v[STORAGE_KEYS.SERVER_URL];
  await stats.load();
  updateBadge();
  await applyRules(enabled);
  if (!v[STORAGE_KEYS.SERVER_URL] && !LOCAL.serverUrl) chrome.runtime.openOptionsPage();
});

// ---- image cache ----
const cache = caches.open(CACHE_NAME);

async function cacheGet(url) {
  const c = await cache;
  const r = await c.match(url);
  if (!r) return null;
  const { t, d } = await r.json();
  if (Date.now() - t > CACHE_TTL_MS) { c.delete(url); return null; }
  return d;
}

async function cachePut(url, dataUrl) {
  const c = await cache;
  await c.put(url, new Response(JSON.stringify({ t: Date.now(), d: dataUrl })));
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(bin);
}

async function fetchOne(url, referer) {
  const cached = await cacheGet(url);
  if (cached) return { ok: true, dataUrl: cached };

  try {
    const res = await fetch(
      `${serverUrl}/img?u=${encodeURIComponent(url)}&r=${encodeURIComponent(referer || '')}`,
      { redirect: 'follow' }
    );
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.startsWith('image/')) return { ok: false };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_DATA_BYTES) return { ok: false };

    // server reports the original size, stats count the saving
    const orig = parseInt(res.headers.get('x-olc-orig-bytes') || '0', 10);
    stats.bump(orig || buf.byteLength, buf.byteLength);

    const dataUrl = `data:${ct};base64,${toBase64(buf)}`;
    if (ct === 'image/avif') await cachePut(url, dataUrl);
    return { ok: true, dataUrl };
  } catch {
    return { ok: false };
  }
}

async function processJobs(jobs) {
  const results = {};
  let i = 0;
  async function worker() {
    while (i < jobs.length) {
      const j = jobs[i++];
      results[j.id] = await fetchOne(j.url, j.ref);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === MSG.CHECK) {
    let host = DEFAULT_SERVER;
    try { host = new URL(serverUrl).host; } catch {}
    sendResponse({ enabled, proxyHost: host });
    return false;
  }
  if (msg.type === MSG.NEED) {
    processJobs(msg.jobs).then(sendResponse);
    return true;
  }
  if (msg.type === MSG.STATS) {
    stats.flush();
    sendResponse(stats.snapshot());
    return false;
  }
  if (msg.type === MSG.RESET) {
    stats.reset();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});
