// olcAVIF background service worker
// Click on the (pinned) toolbar icon toggles ON/OFF.
// The extension itself counts saved bytes (per day / 7d / 30d / total) in chrome.storage.
let LOCAL = {};
try { importScripts('config.local.js'); LOCAL = self.OLCAVIF_LOCAL || {}; } catch (e) {}

const DEFAULT_SERVER = 'http://127.0.0.1:8807';
const MAX_DATA_BYTES = 8 * 1024 * 1024;
const CONCURRENCY = 6;
const CACHE_TTL = 7 * 24 * 3600 * 1000;

const BLOCK_RULE = {
  id: 9999,
  priority: 1,
  action: { type: 'block' },
  condition: {
    urlFilter: '^https?://',
    resourceTypes: ['image'],
    excludedInitiatorDomains: ['chromewebstore.google.com', 'chrome.google.com'],
  },
};

let enabled = true;
let serverUrl = LOCAL.serverUrl || DEFAULT_SERVER;

chrome.storage.local.get({ enabled: true, serverUrl: '' }).then(v => {
  enabled = v.enabled;
  if (v.serverUrl) serverUrl = v.serverUrl;
  updateBadge();
});
chrome.storage.onChanged.addListener(chg => {
  if (chg.serverUrl) serverUrl = chg.serverUrl.newValue || DEFAULT_SERVER;
});

// ---- toolbar click = toggle ----
chrome.action.onClicked.addListener(async () => {
  enabled = !enabled;
  await chrome.storage.local.set({ enabled });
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
  const v = await chrome.storage.local.get({ enabled: true, serverUrl: '', olcstats: {} });
  enabled = v.enabled;
  if (v.serverUrl) serverUrl = v.serverUrl;
  updateBadge();
  await applyRules(enabled);
  stats.days = v.olcstats.days || {};
  if (!v.serverUrl && !LOCAL.serverUrl) chrome.runtime.openOptionsPage();
});

// ---- extension-level stats (survive SW restarts via chrome.storage) ----
const stats = { days: {} }; // 'YYYY-MM-DD' -> {requests, orig, sent, saved}
chrome.storage.local.get({ olcstats: {} }).then(v => { stats.days = v.olcstats.days || {}; });

let statsTimer = null;
function dayKey(d = new Date()) { return d.toISOString().slice(0, 10); }
function bumpStats(orig, sent) {
  const d = stats.days[dayKey()] || (stats.days[dayKey()] = { requests: 0, orig: 0, sent: 0, saved: 0 });
  d.requests++; d.orig += orig; d.sent += sent; d.saved += Math.max(0, orig - sent);
  clearTimeout(statsTimer);
  statsTimer = setTimeout(flushStats, 5000);
}
function flushStats() {
  chrome.storage.local.set({ olcstats: { days: stats.days, updated: Date.now() } });
}
function sumDays(n) {
  const out = { requests: 0, orig: 0, sent: 0, saved: 0 };
  const from = dayKey(new Date(Date.now() - (n - 1) * 86400000));
  for (const [k, v] of Object.entries(stats.days)) {
    if (k >= from) {
      out.requests += v.requests; out.orig += v.orig;
      out.sent += v.sent; out.saved += v.saved;
    }
  }
  return out;
}

// ---- image cache + fetch ----
const cache = caches.open('olcavif-v1');

async function cacheGet(url) {
  const c = await cache;
  const r = await c.match(url);
  if (!r) return null;
  const { t, d } = await r.json();
  if (Date.now() - t > CACHE_TTL) { c.delete(url); return null; }
  return d;
}
async function cachePut(url, dataUrl) {
  const c = await cache;
  await c.put(url, new Response(JSON.stringify({ t: Date.now(), d: dataUrl })));
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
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

    const orig = parseInt(res.headers.get('x-olc-orig-bytes') || '0', 10);
    bumpStats(orig || buf.byteLength, buf.byteLength); // server-compressed vs as-loaded

    const dataUrl = `data:${ct};base64,${toBase64(buf)}`;
    if (ct === 'image/avif') await cachePut(url, dataUrl);
    return { ok: true, dataUrl };
  } catch (e) {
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
  if (msg.type === 'check') {
    let host = DEFAULT_SERVER;
    try { host = new URL(serverUrl).host; } catch {}
    sendResponse({ enabled, proxyHost: host });
    return false;
  }
  if (msg.type === 'need') {
    processJobs(msg.jobs).then(sendResponse);
    return true;
  }
  if (msg.type === 'stats') {
    flushStats();
    sendResponse({
      today: stats.days[dayKey()] || { requests: 0, orig: 0, sent: 0, saved: 0 },
      last7: sumDays(7),
      last30: sumDays(30),
      total: sumDays(99999),
    });
    return false;
  }
  if (msg.type === 'resetStats') {
    stats.days = {};
    flushStats();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});
