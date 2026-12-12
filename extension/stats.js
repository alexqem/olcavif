// Extension-level savings stats: per-day counters in chrome.storage.
// Survives service worker restarts, log rotation and browser reboots.
import { STORAGE_KEYS } from './constants.js';

const DAY_MS = 86400000;
const FLUSH_MS = 5000;

export const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
export const emptyDay = () => ({ requests: 0, orig: 0, sent: 0, saved: 0 });

export function createStats(storage = chrome.storage.local) {
  const state = { days: {} };
  let timer = null;

  function day(k = dayKey()) {
    return state.days[k] || (state.days[k] = emptyDay());
  }

  function bump(orig, sent) {
    const d = day();
    d.requests++; d.orig += orig; d.sent += sent;
    d.saved += Math.max(0, orig - sent);
    clearTimeout(timer);
    timer = setTimeout(flush, FLUSH_MS);
  }

  function sum(nDays) {
    const out = emptyDay();
    const from = dayKey(new Date(Date.now() - (nDays - 1) * DAY_MS));
    for (const [k, v] of Object.entries(state.days)) {
      if (k >= from) {
        out.requests += v.requests; out.orig += v.orig;
        out.sent += v.sent; out.saved += v.saved;
      }
    }
    return out;
  }

  async function load() {
    const v = await storage.get({ [STORAGE_KEYS.STATS]: {} });
    state.days = v[STORAGE_KEYS.STATS].days || {};
  }

  function flush() {
    clearTimeout(timer);
    storage.set({ [STORAGE_KEYS.STATS]: { days: state.days, updated: Date.now() } });
  }

  function reset() {
    state.days = {};
    flush();
  }

  function snapshot() {
    return {
      today: { ...(state.days[dayKey()] || emptyDay()) },
      last7: sum(7),
      last30: sum(30),
      total: sum(99999),
    };
  }

  return { load, bump, flush, reset, snapshot };
}
