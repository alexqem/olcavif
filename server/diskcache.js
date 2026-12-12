// L2 cache on disk: compressed bytes only, never originals.
// <sha256>.avif holds the bytes, <sha256>.json holds {type, origBytes, bytes, t}.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function createDiskCache({ dir, ttlMs, maxBytes }) {
  // a missing or unwritable directory must not kill the server:
  // disk cache is optional, RAM cache and origin fetch still work
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {
    console.error('disk cache dir unavailable:', e.message);
  }
  const index = new Map(); // hash -> meta
  let totalBytes = 0;

  // boot scan: pick up what a previous life left behind
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      index.set(f.slice(0, -5), meta);
      totalBytes += meta.bytes || 0;
    } catch {}
  }

  const hash = url => crypto.createHash('sha256').update(url).digest('hex');
  const paths = h => ({ bin: path.join(dir, h + '.avif'), json: path.join(dir, h + '.json') });

  function del(h) {
    const { bin, json } = paths(h);
    for (const f of [bin, json]) { try { fs.unlinkSync(f); } catch {} }
    index.delete(h);
  }

  function sweep() {
    while (totalBytes > maxBytes && index.size) {
      let oldest = null;
      for (const [h, m] of index) {
        if (!oldest || m.t < oldest[1].t) oldest = [h, m];
      }
      if (!oldest) break;
      totalBytes -= oldest[1].bytes || 0;
      del(oldest[0]);
    }
  }

  function get(url) {
    const h = hash(url);
    const meta = index.get(h);
    if (!meta) return null;
    if (Date.now() - meta.t > ttlMs) { del(h); return null; }
    try {
      const buf = fs.readFileSync(paths(h).bin);
      meta.t = Date.now(); // touch, so hot entries outlive cold ones
      return { buf, meta };
    } catch {
      index.delete(h);
      return null;
    }
  }

  function put(url, buf, type, origBytes) {
    const h = hash(url);
    const meta = { type, origBytes, bytes: buf.length, t: Date.now() };
    try {
      fs.mkdirSync(dir, { recursive: true }); // retry: the dir may have appeared
      const { bin, json } = paths(h);
      fs.writeFileSync(bin, buf);
      fs.writeFileSync(json, JSON.stringify(meta));
      index.set(h, meta);
      totalBytes += buf.length;
      sweep();
    } catch (e) {
      console.error('disk cache put failed:', e.message);
    }
  }

  return { get, put };
};
