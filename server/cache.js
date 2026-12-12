// Tiny LRU L1 cache with byte accounting and TTL. Nothing fancy, it just evicts.
module.exports = class LruCache {
  constructor({ maxEntries, maxBytes, ttlMs }) {
    this.map = new Map(); // key -> {value, bytes, meta:{origBytes, type, t}}
    this.bytes = 0;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.ttlMs = ttlMs;
  }

  get(key) {
    const v = this.map.get(key);
    if (!v) return null;
    if (Date.now() - v.meta.t > this.ttlMs) {
      this.bytes -= v.bytes;
      this.map.delete(key);
      return null;
    }
    this.map.delete(key);
    this.map.set(key, v); // touch
    return v;
  }

  put(key, value, bytes, meta = {}) {
    if (this.map.has(key)) {
      this.bytes -= this.map.get(key).bytes;
      this.map.delete(key);
    }
    this.map.set(key, { value, bytes, meta: { t: Date.now(), ...meta } });
    this.bytes += bytes;
    while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.map.keys().next().value;
      this.bytes -= this.map.get(oldest).bytes;
      this.map.delete(oldest);
    }
  }
};
