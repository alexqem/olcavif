// olcAVIF shared constants. One place to change, nothing hardcoded elsewhere.
export const DEFAULT_SERVER = 'http://127.0.0.1:8807';

export const STORAGE_KEYS = {
  ENABLED: 'enabled',
  SERVER_URL: 'serverUrl',
  STATS: 'olcstats',
  EXCLUDE: 'excludeDomains',
};

export const MSG = {
  CHECK: 'check',
  NEED: 'need',
  STATS: 'stats',
  RESET: 'resetStats',
  TOGGLE: 'toggle',
  PING: 'ping',
};

// image cache in the service worker
export const CACHE_NAME = 'olcavif-v1';
// compressed images are cached in the worker for this long
export const CACHE_TTL_MS = 30 * 60 * 1000;

// when the server cannot compress an image (auth-bound, expired link), fetch
// the original from here instead: the page stays whole, saving is just zero
export const FALLBACK_ORIGINAL = true;

// refuse to build data: URLs bigger than this
export const MAX_DATA_BYTES = 8 * 1024 * 1024;

// parallel server fetches
export const CONCURRENCY = 6;
export const BASE64_CHUNK = 0x8000;

// one retry after a short wait, transient origin errors happen
export const RETRY_DELAY_MS = 4000;

// the single dynamic blocking rule
export const RULE_ID = 9999;
export const BLOCK_RULE = {
  id: RULE_ID,
  priority: 1,
  action: { type: 'block' },
  condition: {
    urlFilter: '^https?://',
    resourceTypes: ['image'],
    excludedInitiatorDomains: ['chromewebstore.google.com', 'chrome.google.com'],
  },
};
