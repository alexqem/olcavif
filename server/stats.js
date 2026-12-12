// Cumulative savings stats. Live in DATA_DIR/stats.json, survive restarts,
// rebuilds and log rotation. Logs rotate; stats accumulate.
const fs = require('fs');
const path = require('path');

module.exports = function createStats({ dataDir, flushMs, keepDays }) {
  const file = path.join(dataDir, 'stats.json');
  const emptyDay = () => ({ requests: 0, orig_bytes: 0, sent_bytes: 0, saved_bytes: 0 });
  const state = { total: emptyDay(), days: {} };
  let dirty = false;

  try {
    const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (loaded.total) state.total = loaded.total;
    if (loaded.days) state.days = loaded.days;
  } catch {}

  const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

  function bump(orig, sent) {
    const d = state.days[dayKey()] || (state.days[dayKey()] = emptyDay());
    d.requests++; d.orig_bytes += orig; d.sent_bytes += sent;
    d.saved_bytes += Math.max(0, orig - sent);
    state.total.requests++; state.total.orig_bytes += orig;
    state.total.sent_bytes += sent; state.total.saved_bytes += Math.max(0, orig - sent);
    dirty = true;
  }

  function flush() {
    if (!dirty) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const keys = Object.keys(state.days).sort();
      while (keys.length > keepDays) delete state.days[keys.shift()];
      fs.writeFileSync(file, JSON.stringify(state));
      dirty = false;
    } catch (e) {
      console.error('stats flush failed:', e.message);
    }
  }

  function sum(nDays) {
    const out = emptyDay();
    const from = dayKey(new Date(Date.now() - (nDays - 1) * 86400000));
    for (const [k, v] of Object.entries(state.days)) {
      if (k >= from) {
        out.requests += v.requests; out.orig_bytes += v.orig_bytes;
        out.sent_bytes += v.sent_bytes; out.saved_bytes += v.saved_bytes;
      }
    }
    return out;
  }

  function json() {
    flush();
    const last = n => Object.fromEntries(Object.entries(state.days).sort().slice(-n));
    return {
      today: state.days[dayKey()] || emptyDay(),
      last7: sum(7),
      last30: sum(30),
      total: state.total,
      days: last(30),
    };
  }

  const ticker = setInterval(flush, flushMs);
  const onExit = () => { flush(); process.exit(0); };
  process.on('SIGTERM', onExit);
  process.on('SIGINT', onExit);
  ticker.unref();

  return { bump, flush, json };
};
