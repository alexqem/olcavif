// olcAVIF server configuration. Environment overrides, defaults are sane.
const int = (name, def) => parseInt(process.env[name] || def, 10);
const bool = (name, def) => process.env[name] === undefined ? def : process.env[name] !== 'false';

module.exports = {
  PORT: int('PORT', 8807),
  // images smaller than this are redirected, not compressed
  THRESHOLD: int('THRESHOLD_KB', 30) * 1024,
  MAX_DOWNLOAD: int('MAX_DOWNLOAD_MB', 15) * 1024 * 1024,
  MAX_FETCH_MS: int('MAX_FETCH_MS', 12000),
  MAX_DIM: int('MAX_DIM', 1280),
  QUALITY: int('QUALITY', 40),

  // compressed images are cached for this long, then re-fetched from origin
  CACHE_TTL_MIN: int('CACHE_TTL_MIN', 30),
  // in-memory L1 cache
  CACHE_MAX_ENTRIES: 400,
  CACHE_MAX_BYTES: int('CACHE_MAX_MB', 150) * 1024 * 1024,
  // L2 cache on disk (compressed bytes only, originals are never stored)
  DISK_CACHE_MB: int('DISK_CACHE_MB', 500),

  // keep GIF animation in the AVIF output
  ANIMATED: bool('ANIMATED', true),
  ANIM_MAX_FRAMES: int('ANIM_MAX_FRAMES', 120),

  // stats persistence
  DATA_DIR: process.env.DATA_DIR || '/data',
  STATS_FLUSH_MS: 15000,
  STATS_KEEP_DAYS: 90,
};
