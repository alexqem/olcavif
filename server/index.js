// olcAVIF proxy: bandwidth saver (Bandwidth-Hero style, AVIF edition)
//   GET /img?u=<image url>&r=<page referer>
//     original < THRESHOLD -> 302 to original (not worth compressing)
//     otherwise            -> AVIF (MAX_DIM px, QUALITY)
//   GET /stats  -> cumulative savings, see stats.js
//   GET /health -> ok
// Logs go to stdout; Docker caps them. Stats live in /data and survive rotation.
const http = require('http');
const sharp = require('sharp');

const CONFIG = require('./constants');
const LruCache = require('./cache');
const createStats = require('./stats');

const log = (...a) => console.log(new Date().toISOString(), ...a);
const cache = new LruCache({ maxEntries: CONFIG.CACHE_MAX_ENTRIES, maxBytes: CONFIG.CACHE_MAX_BYTES });
const stats = createStats({ dataDir: CONFIG.DATA_DIR, flushMs: CONFIG.STATS_FLUSH_MS, keepDays: CONFIG.STATS_KEEP_DAYS });

// ---- SSRF guard ----
const BLOCKED_HOSTS = /^(localhost$|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)/;
function safeUrl(u) {
  let url;
  try { url = new URL(u); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (BLOCKED_HOSTS.test(url.hostname)) return null;
  return url;
}

async function fetchOriginal(url, referer) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), CONFIG.MAX_FETCH_MS);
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

// ---- responses ----
function sendImage(res, { bytes, type, origBytes, fromCache }) {
  res.writeHead(200, {
    'content-type': type,
    'content-length': bytes.length,
    'cache-control': 'public, max-age=86400, immutable',
    'x-olc-cache': fromCache ? 'hit' : 'miss',
    'x-olc-orig-bytes': origBytes,
  });
  res.end(bytes);
}

function redirect(res, url) {
  stats.bump(0, 0);
  res.writeHead(302, { location: url, 'cache-control': 'no-store' });
  res.end();
}

async function compress(buf) {
  let out, outType = 'image/avif';
  try {
    out = await sharp(buf, { failOn: 'none', animated: false })
      .rotate()
      .resize({ width: CONFIG.MAX_DIM, height: CONFIG.MAX_DIM, fit: 'inside', withoutEnlargement: true })
      .avif({ quality: CONFIG.QUALITY, effort: 4 })
      .toBuffer({ resolveWithObject: true })
      .then(r => r.data);
  } catch (e) {
    log('avif fail -> passthrough', e.message);
    out = null;
  }
  // no win means passthrough of the original bytes
  if (!out || out.length >= buf.length) { out = buf; outType = null; }
  return out;
}

// ---- handlers ----
async function handleImg(req, res, q) {
  const url = safeUrl(q.searchParams.get('u') || '');
  if (!url) { res.writeHead(400); res.end('bad url'); return; }
  const referer = q.searchParams.get('r') || undefined;

  const hit = cache.get(url.href);
  if (hit) {
    stats.bump(hit.meta.origBytes, hit.bytes.length);
    sendImage(res, { ...hit, fromCache: true });
    return;
  }

  try {
    const upstream = await fetchOriginal(url.href, referer);
    if (!upstream.ok) { log('upstream', upstream.status, url.href); res.writeHead(502); res.end(); return; }
    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) { res.writeHead(404); res.end('not an image'); return; }

    const declared = parseInt(upstream.headers.get('content-length') || '0', 10);
    if (declared && declared <= CONFIG.THRESHOLD) return redirect(res, url.href);

    let buf;
    try { buf = Buffer.from(await upstream.arrayBuffer()); }
    catch { res.writeHead(504); res.end('origin timeout'); return; }
    if (buf.length > CONFIG.MAX_DOWNLOAD) { res.writeHead(413); res.end('too big'); return; }
    if (buf.length <= CONFIG.THRESHOLD) return redirect(res, url.href);

    const out = await compress(buf);
    const outType = out === buf ? ct : 'image/avif';
    cache.put(url.href, out, out.length, { origBytes: buf.length });
    stats.bump(buf.length, out.length);
    log('ok', buf.length, '->', out.length, Math.round(100 - out.length / buf.length * 100) + '%', url.href.slice(0, 90));
    sendImage(res, { bytes: out, type: outType, origBytes: buf.length, fromCache: false });
  } catch (e) {
    log('err', e.name, e.message, url.href.slice(0, 90));
    if (!res.headersSent) { res.writeHead(502); res.end(); }
  }
}

const server = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://x');

  if (req.url === '/health') { res.writeHead(200); res.end('ok'); return; }
  if (req.url === '/stats') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(stats.json()));
    return;
  }
  if (q.pathname === '/img') { handleImg(req, res, q); return; }

  res.writeHead(404);
  res.end();
});

server.listen(CONFIG.PORT, () =>
  log('olcAVIF listening on', CONFIG.PORT, 'threshold', CONFIG.THRESHOLD));
