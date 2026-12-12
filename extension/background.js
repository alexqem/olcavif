// olcAVIF background service worker (ES module).
// Toolbar icon click toggles ON/OFF. The extension counts saved bytes itself.
import {
  DEFAULT_SERVER, STORAGE_KEYS, MSG, CACHE_NAME, CACHE_TTL_MS,
  MAX_DATA_BYTES, CONCURRENCY, BASE64_CHUNK, BLOCK_RULE, RETRY_DELAY_MS,
  FALLBACK_ORIGINAL,
} from './constants.js';
import { createStats } from './stats.js';

// optional local override of the server address: a plain-text gitignored file,
// fetched as text once and stored (dynamic import() does not work in SWs).
// Top-level await is not allowed in service workers, so init runs in an IIFE.
let enabled = true;
let serverUrl = DEFAULT_SERVER;
let userExclude = []; // domains the user never wants touched
const stats = createStats();

// init runs in an IIFE: top-level await is not allowed in service workers.
// Message handlers wait for `ready`, so no request is answered before the
// server address and stats are loaded (this race used to send images to
// the default 127.0.0.1 right after a reload).
const ready = (async () => {
  const v = await chrome.storage.local.get({
    [STORAGE_KEYS.ENABLED]: true,
    [STORAGE_KEYS.SERVER_URL]: '',
    [STORAGE_KEYS.EXCLUDE]: [],
  });
  enabled = v[STORAGE_KEYS.ENABLED];
  if (v[STORAGE_KEYS.SERVER_URL]) {
    serverUrl = v[STORAGE_KEYS.SERVER_URL];
  } else {
    try {
      const res = await fetch(chrome.runtime.getURL('config.local.js'));
      if (res.ok) {
        const m = (await res.text()).match(/https?:\/\/[^'"`\s]+/);
        if (m) {
          serverUrl = m[0];
          await chrome.storage.local.set({ [STORAGE_KEYS.SERVER_URL]: serverUrl });
        }
      }
    } catch {}
  }
  userExclude = v[STORAGE_KEYS.EXCLUDE] || [];
  await stats.load();
  updateBadge();
  await applyRules(enabled);
})();

chrome.storage.onChanged.addListener(chg => {
  if (chg[STORAGE_KEYS.SERVER_URL]) {
    serverUrl = chg[STORAGE_KEYS.SERVER_URL].newValue || DEFAULT_SERVER;
  }
  if (chg[STORAGE_KEYS.EXCLUDE]) {
    userExclude = chg[STORAGE_KEYS.EXCLUDE].newValue || [];
    applyRules(enabled);
  }
});

// toolbar icon opens the popup (see popup.html); the popup owns the toggle

function updateBadge() {
  chrome.action.setBadgeText({ text: enabled ? 'ON' : 'OFF' });
  chrome.action.setBadgeBackgroundColor({ color: enabled ? '#2e7d32' : '#9e9e9e' });
  chrome.action.setTitle({ title: `olcAVIF: ${enabled ? 'ON' : 'OFF'} (click to toggle)` });
}

async function applyRules(on) {
  // excluded initiator domains: sites whose images must never be touched
  const rule = {
    ...BLOCK_RULE,
    condition: {
      ...BLOCK_RULE.condition,
      excludedInitiatorDomains: [
        ...BLOCK_RULE.condition.excludedInitiatorDomains,
        ...userExclude,
      ],
    },
  };
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [BLOCK_RULE.id],
    addRules: on ? [rule] : [],
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  await ready; // init resolves serverUrl, stats and exclude list
  updateBadge();
  await applyRules(enabled);
  const v = await chrome.storage.local.get({ [STORAGE_KEYS.SERVER_URL]: '' });
  if (!v[STORAGE_KEYS.SERVER_URL]) chrome.runtime.openOptionsPage();
});

// ---- image cache ----
const cache = caches.open(CACHE_NAME);

async function cacheGet(url) {
  const c = await cache;
  const r = await c.match(url);
  if (!r) return null;
  const j = await r.json();
  if (Date.now() - j.t > CACHE_TTL_MS) { c.delete(url); return null; }
  return j; // {t, d: dataUrl, o: origBytes, s: sentBytes}
}

async function cachePut(url, dataUrl, origBytes, sentBytes) {
  const c = await cache;
  await c.put(url, new Response(JSON.stringify({
    t: Date.now(), d: dataUrl, o: origBytes, s: sentBytes,
  })));
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(bin);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchOriginalDirect(url) {
  // last resort: load the original from here, with the user's cookies
  const res = await fetch(url, { credentials: 'include', redirect: 'follow' });
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !ct.startsWith('image/')) return { ok: false };
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_DATA_BYTES) return { ok: false };
  stats.bump(buf.byteLength, buf.byteLength); // a request, zero saving
  const dataUrl = `data:${ct};base64,${toBase64(buf)}`;
  await cachePut(url, dataUrl, buf.byteLength, buf.byteLength);
  return { ok: true, dataUrl };
}

async function fetchOne(url, referer) {
  const cached = await cacheGet(url);
  if (cached) {
    // served from cache: no bytes moved now, but count it, the user browsed for free.
    // legacy entries (pre v1.0.4) carry no sizes: count a request, zero saving.
    if (cached.o) stats.bump(cached.o, cached.s ?? cached.d.length);
    else stats.bump(cached.d.length, cached.d.length);
    return { ok: true, dataUrl: cached.d };
  }

  const attempts = 2; // one retry: transient origin errors happen, dead links cost 4s
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(
        `${serverUrl}/img?u=${encodeURIComponent(url)}&r=${encodeURIComponent(referer || '')}`,
        { redirect: 'follow' }
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.startsWith('image/')) throw new Error(`bad response ${res.status}`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_DATA_BYTES) return { ok: false };

      // server reports the original size, stats count the saving
      const orig = parseInt(res.headers.get('x-olc-orig-bytes') || '0', 10);
      stats.bump(orig || buf.byteLength, buf.byteLength);

      const dataUrl = `data:${ct};base64,${toBase64(buf)}`;
      if (ct === 'image/avif') await cachePut(url, dataUrl, orig || buf.byteLength, buf.byteLength);
      return { ok: true, dataUrl };
    } catch {
      if (i < attempts) await sleep(RETRY_DELAY_MS); // transient origin errors happen
    }
  }
  if (FALLBACK_ORIGINAL) {
    try { return await fetchOriginalDirect(url); } catch {}
  }
  return { ok: false };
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
  (async () => {
    await ready; // never answer before init finished
    if (msg.type === MSG.TOGGLE) {
      enabled = !enabled;
      await chrome.storage.local.set({ [STORAGE_KEYS.ENABLED]: enabled });
      await applyRules(enabled);
      updateBadge();
      sendResponse({ enabled });
    } else if (msg.type === MSG.PING) {
      try {
        const r = await fetch(`${serverUrl}/health`);
        sendResponse({ ok: r.ok, server: serverUrl });
      } catch {
        sendResponse({ ok: false, server: serverUrl });
      }
    } else if (msg.type === MSG.CHECK) {
      let host = DEFAULT_SERVER;
      try { host = new URL(serverUrl).host; } catch {}
      sendResponse({ enabled, proxyHost: host, excluded: userExclude });
    } else if (msg.type === MSG.NEED) {
      sendResponse(await processJobs(msg.jobs));
    } else if (msg.type === MSG.STATS) {
      stats.flush();
      sendResponse(stats.snapshot());
    } else if (msg.type === MSG.RESET) {
      stats.reset();
      sendResponse({ ok: true });
    }
  })();
  return true; // the response arrives asynchronously
});
