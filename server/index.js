// olcAVIF proxy: bandwidth saver (Bandwidth-Hero style, AVIF edition)
// GET /img?u=<image url>&r=<page referer>
//   original < THRESHOLD      -> 302 to original (not worth compressing)
//   otherwise                 -> AVIF (MAX_DIM px, QUALITY)
//   LRU memory cache + immutable Cache-Control
// GET /stats -> cumulative savings: today, 7d, 30d, all time (persists in /data/stats.json)
// Logs go to stdout; Docker caps them (max-size). Stats live in /data and survive rotation.
const http = require('http');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const PORT = parseInt(process.env.PORT || '8807', 10);
const THRESHOLD = parseInt(process.env.THRESHOLD_KB || '30', 10) * 1024;
const MAX_DOWNLOAD = parseInt(process.env.MAX_DOWNLOAD_MB || '15', 10) * 1024 * 1024;
const MAX_FETCH_MS = parseInt(process.env.MAX_FETCH_MS || '12000', 10);
const MAX_DIM = parseInt(process.env.MAX_DIM || '1280', 10);
const QUALITY = parseInt(process.env.QUALITY || '40', 10);
const CACHE_MAX_MB = parseInt(process.env.CACHE_MAX_MB || '150', 10);

const DATA_DIR = process.env.DATA_DIR || '/data';
const STATS_FILE = path.join(DATA_DIR, 'stats.json');

// ---- tiny LRU ----
const cache = new Map();
const CACHE_MAX_ENTRIES = 400;
const CACHE_MAX_BYTES = CACHE_MAX_MB * 1024 * 1024;
let cacheBytes = 0;

function cacheGet(k) {
  const v = cache.get(k);
  if (!v) return null;
  cache.delete(k); cache.set(k, v);
  return v;
}
function cachePut(k, v) {
  if (cache.has(k)) { cacheBytes -= cache.get(k).bytes; cache.delete(k); }
  cache.set(k, v); cacheBytes += v.bytes;
  while (cache.size > CACHE_MAX_ENTRIES || cacheBytes > CACHE_MAX_BYTES) {
    const oldest = cache.keys().next().value;
    cacheBytes -= cache.get(oldest).bytes;
    cache.delete(oldest);
  }
}

// ---- stats (survive restarts and log rotation) ----
function dayKey(d = new Date()) { return d.toISOString().slice(0, 10); }
function emptyDay() { return { requests: 0, orig_bytes: 0, sent_bytes: 0, saved_bytes: 0 }; }

let stats = { total: emptyDay(), days: {} };
try {
  stats = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
  if (!stats.total) stats.total = emptyDay();
  if (!stats.days) stats.days = {};
} catch {}

let statsDirty = false;
function bump(orig, sent) {
  const k = dayKey();
  if (!stats.days[k]) stats.days[k] = emptyDay();
  const d = stats.days[k];
  d.requests++; d.orig_bytes += orig; d.sent_bytes += sent; d.saved_bytes += Math.max(0, orig - sent);
  stats.total.requests++; stats.total.orig_bytes += orig; stats.total.sent_bytes += sent;
  stats.total.saved_bytes += Math.max(0, orig - sent);
  statsDirty = true;
}
function flushStats() {
  if (!statsDirty) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    // keep last 90 days
    const keys = Object.keys(stats.days).sort();
    while (keys.length > 90) delete stats.days[keys.shift()];
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats));
    statsDirty = false;
  } catch (e) { console.error('stats flush failed:', e.message); }
}
setInterval(flushStats, 15000);
process.on('SIGTERM', () => { flushStats(); process.exit(0); });
process.on('SIGINT', () => { flushStats(); process.exit(0); });

function sumDays(nDays) {
  const out = emptyDay();
  const from = new Date(Date.now() - (nDays - 1) * 86400000).toISOString().slice(0, 10);
  for (const [k, v] of Object.entries(stats.days)) {
    if (k >= from) {
      out.requests += v.requests; out.orig_bytes += v.orig_bytes;
      out.sent_bytes += v.sent_bytes; out.saved_bytes += v.saved_bytes;
    }
  }
  return out;
}

// ---- SSRF guard ----
const BLOCKED_HOSTS = /^(localhost$|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)/;
function safeUrl(u) {
  let url;
  try { url = new URL(u); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (BLOCKED_HOSTS.test(url.hostname)) return null;
  return url;
}

function log(...a) { console.log(new Date().toISOString(), ...a); }

async function fetchOriginal(url, referer) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), MAX_FETCH_MS);
  try {
    return await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        ...(referer ? { referer } : {}),
      },
    });
  } finally { clearTimeout(t); }
}

function redirect(res, url) {
  res.writeHead(302, { location: url, 'cache-control': 'no-store' });
  res.end();
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') { res.writeHead(200); res.end('ok'); return; }

  if (req.url === '/stats') {
    flushStats();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({
      today: stats.days[dayKey()] || emptyDay(),
      last7: sumDays(7),
      last30: sumDays(30),
      total: stats.total,
      days: Object.fromEntries(Object.entries(stats.days).sort().slice(-30)),
    }));
    return;
  }

  const q = new URL(req.url, 'http://x');
  if (q.pathname !== '/img') { res.writeHead(404); res.end(); return; }
  const raw = q.searchParams.get('u');
  const url = safeUrl(raw || '');
  if (!url) { res.writeHead(400); res.end('bad url'); return; }
  const referer = q.searchParams.get('r') || undefined;

  const hit = cacheGet(url.href);
  if (hit) {
    bump(hit.origBytes, hit.bytes.length);
    res.writeHead(200, {
      'content-type': hit.type,
      'content-length': hit.bytes.length,
      'cache-control': 'public, max-age=86400, immutable',
      'x-olc-cache': 'hit',
      'x-olc-orig-bytes': hit.origBytes,
    });
    res.end(hit.bytes);
    return;
  }

  try {
    const upstream = await fetchOriginal(url.href, referer);
    if (!upstream.ok) { log('upstream', upstream.status, url.href); res.writeHead(502); res.end(); return; }
    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) { res.writeHead(404); res.end('not an image'); return; }

    const declared = parseInt(upstream.headers.get('content-length') || '0', 10);
    if (declared && declared <= THRESHOLD) { bump(0, 0); return redirect(res, url.href); }

    let buf;
    try {
      buf = Buffer.from(await upstream.arrayBuffer());
    } catch (e) { res.writeHead(504); res.end('origin timeout'); return; }
    if (buf.length > MAX_DOWNLOAD) { res.writeHead(413); res.end('too big'); return; }
    if (buf.length <= THRESHOLD) { bump(0, 0); return redirect(res, url.href); }

    let out, outType;
    try {
      out = await sharp(buf, { failOn: 'none', animated: false })
        .rotate()
        .resize({ width: MAX_DIM, height: MAX_DIM, fit: 'inside', withoutEnlargement: true })
        .avif({ quality: QUALITY, effort: 4 })
        .toBuffer({ resolveWithObject: true })
        .then(r => r.data);
      outType = 'image/avif';
    } catch (e) {
      log('avif fail -> passthrough', e.message, url.href);
      out = buf; outType = ct;
    }
    if (out.length >= buf.length) { out = buf; outType = ct; }

    cachePut(url.href, { bytes: out, type: outType, origBytes: buf.length });
    bump(buf.length, out.length);
    log('ok', buf.length, '->', out.length, Math.round(100 - out.length / buf.length * 100) + '%', url.href.slice(0, 90));
    res.writeHead(200, {
      'content-type': outType,
      'content-length': out.length,
      'cache-control': 'public, max-age=86400, immutable',
      'x-olc-cache': 'miss',
      'x-olc-orig-bytes': buf.length,
    });
    res.end(out);
  } catch (e) {
    log('err', e.name, e.message, url.href.slice(0, 90));
    if (!res.headersSent) { res.writeHead(502); res.end(); }
  }
});

server.listen(PORT, () => log('olcAVIF listening on', PORT, 'threshold', THRESHOLD, 'stats at', STATS_FILE));
