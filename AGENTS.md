# AGENTS.md

Notes for AI agents (and humans with amnesia) working in this repository.

## What this repo is

olcAVIF: a Chrome MV3 extension plus a small Node server. Together they save
bandwidth by blocking page image requests, recompressing them to AVIF on the
user's own server, and stitching the results back into the DOM as data URLs.

- `extension/` : the Chrome extension
  - `background.js` : service worker. Owns the declarativeNetRequest block rule
    (dynamic rule id 9999), fetches images from the server, keeps the Cache API
    cache (`olcavif-v1`), counts saved bytes per day in `chrome.storage.local`
    under key `olcstats`, answers messages `check`, `need`, `stats`, `resetStats`.
  - `content.js` : runs at document_start in all frames. Collects `img`,
    `video[poster]` and CSS background-image URLs, asks the worker, swaps in
    data URLs. Never retry a failed image, the request is blocked and a retry
    would loop; it leaves a 1px placeholder instead.
  - `options.html/js` : server address setting plus the savings table
    (today / 7 days / 30 days / all time), reset button.
  - `config.local.js` : optional local override of the server address.
    Gitignored on purpose, it may contain a real server address.
- `server/` : single-file Node http server using `sharp`.
  - `GET /img?u=<url>&r=<referer>` : returns AVIF, or a 302 when the original
    is smaller than `THRESHOLD_KB`. Response header `x-olc-orig-bytes` carries
    the original size, the extension uses it for its stats.
  - `GET /stats` : JSON, today / last7 / last30 / total, backed by
    `/data/stats.json` (docker volume, flushed every 15s and on SIGTERM).
  - `GET /health` : returns `ok`.
  - Logs go to stdout only, Docker json-file caps at 1 MB in compose.
    Stats live in `/data` and must survive restarts and rotation.

## Build and run

```sh
cd server && docker compose up -d --build
curl http://localhost:8807/health
```

Load the extension: `chrome://extensions`, Developer mode, Load unpacked,
pick `extension/`. Syntax check any file with `bun build file.js --outdir /tmp`.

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
- Keep both README languages in sync; the switcher at the top is sacred.
- Block rule and message protocol are relied upon by both halves; change them
  together or not at all.
