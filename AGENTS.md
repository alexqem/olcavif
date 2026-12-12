# AGENTS.md

Notes for AI agents (and humans with amnesia) working in this repository.

## What this repo is

olcAVIF: a Chrome MV3 extension plus a small Node server. Together they save
bandwidth by blocking page image requests, recompressing them to AVIF on the
user's own server, and stitching the results back into the DOM as data URLs.

- `extension/` : the Chrome extension (ES modules)
  - `constants.js` : the one place for storage keys, message names, the block
    rule, cache limits. Nothing is hardcoded elsewhere.
  - `background.js` : service worker. Owns the dynamic block rule (id from
    `RULE_ID`), fetches images from the server, keeps the Cache API cache
    (`CACHE_NAME`), wires stats, answers messages `check`, `need`, `stats`,
    `resetStats` (names live in `MSG`).
  - `stats.js` : `createStats(storage)` factory, per-day counters persisted
    under `STORAGE_KEYS.STATS` in `chrome.storage.local`.
  - `content.js` : runs at document_start in all frames. Self-contained on
    purpose (content scripts cannot import modules). Collects `img`,
    `video[poster]` and CSS background-image URLs, asks the worker, swaps in
    data URLs. Never retry a failed image, the request is blocked and a retry
    would loop; it leaves a 1px placeholder instead.
  - `options.html/js` : server address setting plus the savings table
    (today / 7 days / 30 days / all time), reset button.
  - `config.local.js` : optional local override of the server address
    (`export const LOCAL = { serverUrl }`). Gitignored on purpose, it may
    contain a real server address. The worker imports it dynamically, the file
    may be absent.
- `server/` : Node http server using `sharp`, assembled in `index.js`.
  - `constants.js` : env config in one place.
  - `cache.js` : `LruCache` class with byte accounting.
  - `stats.js` : `createStats({dataDir, flushMs, keepDays})`, persisted in
    `DATA_DIR/stats.json` (docker volume, flushed every 15s and on SIGTERM).
  - `index.js` : handlers. `GET /img?u=<url>&r=<referer>` returns AVIF, or a
    302 when the original is smaller than `THRESHOLD`. Header
    `x-olc-orig-bytes` carries the original size, the extension uses it for
    stats. `GET /stats` : JSON, today / last7 / last30 / total.
    `GET /health` : `ok`.
  - Logs go to stdout only, Docker json-file caps at 1 MB in compose.
    Stats live in `/data` and must survive restarts and rotation.

## Build and run

```sh
cd server && docker compose up -d --build
curl http://localhost:8807/health
```

Load the extension: `chrome://extensions`, Developer mode, Load unpacked,
pick `extension/`. Syntax check any file with `node --check file.js`.

For a guided, step-by-step deployment (asking the user what they have, then
server, then extension), hand `SKILL.md` to the agent or follow it yourself.

## Extensions-platform landmines (all of these bit us once)

- No top-level await in the service worker: registration fails with status 3.
  Initialization lives in an async IIFE; message handlers `await ready` before
  answering.
- Dynamic `import()` does not work in service workers either. The optional
  `config.local.js` is fetched as plain text and regex-parsed instead.
- Clicking the toolbar icon opens the popup; the popup owns the toggle.
  Never bring back an onClick toggle, people turn it off by accident.

## Version bump checklist

1. Bump `version` in `extension/manifest.json`.
2. Update both README sections if behavior changed (Russian and English).
3. Commit, tag `vX.Y.Z`, build the release zip with
   `git archive --format=zip -o dist/olcavif-vX.Y.Z.zip vX.Y.Z`.

## Hard rules

- Never commit: `config.local.js`, `_metadata/`, real server addresses, API
  keys, meeting links, personal paths. `.gitignore` covers the first two, use
  `git status` before committing for the rest.
- Never add phone-home, analytics or external endpoints. The extension talks
  only to the configured server.
- No top-level await in the service worker: Chrome forbids it, initialization
  runs inside an async IIFE.
- Keep both README languages in sync; the switcher at the top is sacred.
- New knobs go to `constants.js` (extension) or `server/constants.js`, not to
  magic numbers scattered around.
- Block rule and message protocol are relied upon by both halves; change them
  together or not at all.
