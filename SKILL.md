---
name: olcavif-deploy
description: >
  Guided, step-by-step deployment of olcAVIF: the image-compression server
  on a VPS with Docker, then the Chrome extension into the user's browser.
  Hand this file to any AI agent, or follow it yourself. The agent asks what
  the user has, then walks one phase at a time and verifies each step before
  moving to the next.
---

# Deploying olcAVIF, one step at a time

Two moving parts:

1. `server/` - a small Node service that turns heavy images into AVIF.
2. `extension/` - the Chrome extension that redirects page images through it.

The user needs: any VPS or home box with Docker, one open TCP port
(default 8807), and Chrome. No domains, no TLS, no databases.

## Rules for the agent

- One phase at a time. Run it, verify the expected output, then move on.
- Never run anything against a server before Phase 0 is answered.
- If a verification fails, stop and fix before continuing. Do not skip ahead.
- Never ask for secrets in plain chat if it can be avoided; prefer the user
  running sensitive commands themselves.
- Answer in the user's language.

## Phase 0: ask the user

Ask these questions and wait for the answers:

1. Is there a server (VPS, home box) with Docker installed? If not, the
   one-liner is `curl -fsSL https://get.docker.com | sh` (root on a fresh
   Debian/Ubuntu VPS is fine).
2. Who types the commands?
   - **The user runs everything themselves**: hand them each phase's commands
     and ask them to paste the output back.
   - **The agent drives over SSH**: ask for host and user. Ask the user to
     install their SSH key or confirm password use themselves; never request
     a password be pasted into chat.
3. Port to listen on, if not the default 8807?

Record the answers as `SERVER_IP` and `PORT` for everything below.

## Phase 1: server up

```sh
git clone https://github.com/alexqem/olcavif.git
cd olcavif/server
docker compose up -d --build
```

First build takes a minute or two (sharp compiles its binaries).

Verify on the server itself:

```sh
curl -s http://127.0.0.1:8807/health
```

Expected output: `ok`. Anything else: `docker logs olcavif | tail -20`.

## Phase 2: port open from the outside

From the user's own machine (not the server):

```sh
curl -s http://SERVER_IP:8807/health
```

Expected: `ok`. If it hangs or refuses:

- `sudo ufw allow 8807/tcp` on the server, or the equivalent firewalld rule;
- check the cloud provider's security group / firewall panel - Docker does
  not open those for you;
- re-check with the same curl.

## Phase 3: compression actually compresses

```sh
curl -s -o /tmp/t.avif "http://SERVER_IP:8807/img?u=https%3A%2F%2Fupload.wikimedia.org%2Fwikipedia%2Fcommons%2F3%2F3f%2FFronalpstock_big.jpg"
file /tmp/t.avif
```

Expected: `AVIF image data`, and the file is many times smaller than the
original (the original is about 14 MB, expect a few dozen KB). If `file`
says JPEG: the server passed the image through, check `docker logs olcavif`.

## Phase 4: extension into the browser

Walk the user through (or do it yourself if driving their machine):

1. Open `chrome://extensions`.
2. Toggle **Developer mode** (top right).
3. **Load unpacked**, pick the `extension/` folder of this repo.
4. Pin the olcAVIF icon to the toolbar.
5. Right-click the icon -> **Options** (or open the popup -> settings).
6. Server address: `http://SERVER_IP:8807`, press **Save**.
7. The Status row must read: `State: ON, server: SERVER_IP:8807,
   connectivity: ok`.

If Status shows an error: the address is wrong, the port is closed again,
or the server was restarted with a different port. Fix before continuing.

## Phase 5: savings are real

Send the user to an image-heavy page (a news site, Wikimedia Commons).
Then:

- click the toolbar icon: *saved today* should be growing;
- open Options: the table shows Original vs Loaded vs Saved, typically
  50-70% on photo-heavy pages.

If numbers stay at zero while Status is ok: the page's images are all
under the 30 KB threshold (they are redirected, not compressed), or the
site is in the exclusion list. Both are fine.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| health ok locally, refused remotely | firewall / security group | Phase 2, open the port |
| options Status: error | wrong address, or https against a plain-http server | the server speaks plain `http://` |
| images vanish on a site | site checks Referer/Cookies | add the domain to exclusions; fallback should cover most cases |
| stats stuck at zero | server address mismatch | check the diagnostics row in Options |
| `docker logs olcavif` full of `upstream 429` | the origin rate-limits your server's IP | nothing to fix server-side; wait or use another origin to test |

## Honest warnings (tell the user, always)

- The server has **no authentication**: anyone who discovers the port can
  compress images through it, on your bandwidth and your bill. Keep the
  URL quiet, close the port in the firewall when unused, or restrict it to
  known IPs.
- Extension-to-server traffic is plain HTTP: the image URLs you browse are
  visible on that leg. Same trust level as the rest of the non-HTTPS web.
- A cache of compressed images lives on the server for 30 minutes.
  Originals are never stored.
