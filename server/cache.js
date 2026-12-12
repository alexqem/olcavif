// Tiny LRU cache with byte accounting. Nothing fancy, it just evicts.
module.exports = class LruCache {
  constructor({ maxEntries, maxBytes }) {
    this.map = new Map(); // key -> {value, bytes, meta}
    this.bytes = 0;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  get(key) {
    const v = this.map.get(key);
    if (!v) return null;
    this.map.delete(key);
    this.map.set(key, v); // touch
    return v;
  }

  put(key, value, bytes, meta = {}) {
    if (this.map.has(key)) {
      this.bytes -= this.map.get(key).bytes;
      this.map.delete(key);
    }
    this.map.set(key, { value, bytes, meta });
    this.bytes += bytes;
    while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.map.keys().next().value;
      this.bytes -= this.map.get(oldest).bytes;
      this.map.delete(oldest);
    }
  }
};
