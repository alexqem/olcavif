// olcAVIF content script — collects image locations, swaps in compressed data: URLs
(() => {
  if (window.__olcavif) return;
  window.__olcavif = true;

  // canonical 1x1 transparent GIF (watch the base64, a stray pad breaks the URL)
  const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  // constants (content scripts cannot import modules, keep this file self-contained)
  const MSG_CHECK = 'check';
  const MSG_NEED = 'need';
  const SCAN_DEBOUNCE_MS = 250;
  let proxyHost = null; // set from the background script
  let enabled = null; // unknown until answered
  let seq = 0;
  const pending = new Map(); // url -> {els:[...], ref}

  chrome.runtime.sendMessage({ type: MSG_CHECK }).then(r => {
    enabled = !!(r && r.enabled);
    proxyHost = r && r.proxyHost;
    const excluded = (r && r.excluded) || [];
    const host = location.hostname.replace(/^www\./, '');
    if (excluded.some(d => host === d || host.endsWith('.' + d))) {
      enabled = false; // user asked to leave this site alone
    }
    if (enabled) scan();
  }).catch(() => {});

  function abs(u) {
    try { return new URL(u, location.href).href; } catch { return null; }
  }

  function collect() {
    const urls = [];
    // <img>
    document.querySelectorAll('img').forEach(img => {
      if (img.dataset.avifDone) return;
      const raw = img.getAttribute('src') || img.currentSrc;
      if (!raw || /^(data|blob|about):/i.test(raw)) { img.dataset.avifDone = 1; return; }
      const url = abs(raw);
      if (!url || !/^https?:/i.test(url) || (proxyHost && url.includes(proxyHost))) { img.dataset.avifDone = 1; return; }
      // srcset would win over src — strip it (img + sibling <source>)
      if (img.srcset) img.removeAttribute('srcset');
      if (img.sizes) img.removeAttribute('sizes');
      const pic = img.closest('picture');
      if (pic) pic.querySelectorAll('source[srcset]').forEach(s => s.removeAttribute('srcset'));
      urls.push(url);
      addPending(url, img);
    });
    // <video poster>
    document.querySelectorAll('video[poster]').forEach(v => {
      if (v.dataset.avifDone) return;
      const url = abs(v.getAttribute('poster'));
      if (!url || !/^https?:/i.test(url)) { v.dataset.avifDone = 1; return; }
      urls.push(url);
      addPending(url, v, 'poster');
    });
    // CSS background-image
    const bgRe = /url\((['"]?)(https?:\/\/[^)'"]+)\1\)/i;
    document.querySelectorAll('*').forEach(el => {
      if (el.dataset.avifBg) return;
      const bi = getComputedStyle(el).backgroundImage;
      if (!bi || bi === 'none') return;
      const m = bi.match(bgRe);
      if (!m) return;
      const url = abs(m[2]);
      if (!url || (proxyHost && url.includes(proxyHost))) return;
      el.dataset.avifBg = url;
      urls.push(url);
      addPending(url, el, 'bg');
    });
    return urls;
  }

  function addPending(url, el, mode) {
    let p = pending.get(url);
    if (!p) { p = { els: [], sent: false }; pending.set(url, p); }
    p.els.push(mode === 'poster' ? { el, mode } : mode === 'bg' ? { el, mode } : { el, mode: 'img' });
  }

  async function scan() {
    if (!enabled) return;
    const urls = collect();
    if (!urls.length) return;
    const fresh = urls.filter(u => {
      const p = pending.get(u);
      if (p.sent) return false;
      p.sent = true;
      return true;
    });
    if (!fresh.length) return;
    const jobs = fresh.map(u => ({ id: u, url: u, ref: location.href }));
    try {
      const results = await chrome.runtime.sendMessage({ type: MSG_NEED, jobs });
      if (!results) return;
      for (const [url, res] of Object.entries(results)) {
        const p = pending.get(url);
        if (!p) continue;
        pending.delete(url);
        if (res.ok) {
          for (const { el, mode } of p.els) {
            if (mode === 'img') { el.dataset.avifDone = 1; el.src = res.dataUrl; }
            else if (mode === 'poster') { el.dataset.avifDone = 1; el.setAttribute('poster', res.dataUrl); }
            else { el.style.backgroundImage = `url("${res.dataUrl}")`; }
          }
        } else {
          // leave a neutral placeholder; retrying would loop (request is blocked)
          for (const { el, mode } of p.els) {
            if (mode === 'img') { el.dataset.avifDone = 1; el.dataset.avifFail = 1; el.src = PIXEL; }
            else if (mode === 'poster') { el.dataset.avifDone = 1; }
            else { /* keep original css; request was blocked, bg just stays empty */ }
          }
        }
      }
    } catch (e) { /* extension reloading */ }
  }

  const mo = new MutationObserver(muts => {
    if (!enabled) return;
    let interesting = false;
    for (const m of muts) {
      if (m.type === 'childList' && m.addedNodes.length) { interesting = true; break; }
      if (m.type === 'attributes' && m.target.tagName === 'IMG' && m.attributeName === 'src' && !m.target.dataset.avifDone) { interesting = true; break; }
    }
    if (interesting) schedule();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });

  let tmr = null;
  function schedule() { clearTimeout(tmr); tmr = setTimeout(scan, SCAN_DEBOUNCE_MS); }

  document.addEventListener('DOMContentLoaded', () => enabled && schedule());
  window.addEventListener('load', () => enabled && schedule());
})();
