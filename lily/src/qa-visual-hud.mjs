/**
 * Zero-LLM visual telemetry HUD for Playwright MP4 bug-reproduction recordings.
 * Renders a non-intrusive address bar + action toast + click target highlight so human reviewers
 * watching headless browser videos immediately see:
 *  1) Current route URL & HTTP status (headless Chromium hides the real address bar)
 *  2) Smooth scrolling & exact element highlighted before clicking
 *  3) Destination URL & HTTP status after navigation (e.g. red 404 badge)
 *
 * All DOM nodes carry data-lily-qa-hud="1" and pointer-events:none so responsive-audit.mjs
 * ignores them and they never interfere with real page layout or clicks.
 */

const HUD_ATTR = 'data-lily-qa-hud';

async function paintFrames(page, durationMs) {
  await page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const start = performance.now();
        function tick(now) {
          if (now - start >= ms) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }),
    durationMs,
  );
}

/**
 * Render/update a sleek centered floating browser URL pill docked at bottom: 74px
 * (safely above native fullscreen <video controls> ~60px bar AND never covering top navbars).
 */
export async function updateQaHud(
  page,
  { url = '', status = null, action = '', tone = 'info' } = {},
) {
  await page
    .evaluate(
      ({ attr, urlArg, statusArg, actionArg, toneArg }) => {
        let bar = document.querySelector(`[${attr}="bar"]`);
        if (!bar) {
          bar = document.createElement('div');
          bar.setAttribute(attr, 'bar');
          bar.style.cssText = [
            'position:fixed',
            'left:50%',
            'bottom:74px',
            'transform:translateX(-50%)',
            'max-width:calc(100vw - 28px)',
            'z-index:2147483647',
            'pointer-events:none',
            'display:inline-flex',
            'align-items:center',
            'gap:8px',
            'padding:5px 12px',
            'border-radius:999px',
            'font:600 12px/1.35 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
            'box-shadow:0 6px 20px rgba(15,23,42,0.26)',
            'backdrop-filter:blur(8px)',
            'border:1px solid rgba(255,255,255,0.22)',
            'color:#f8fafc',
          ].join(';');
          document.documentElement.appendChild(bar);
        }

        const isError = toneArg === 'error' || (typeof statusArg === 'number' && statusArg >= 400);
        const isWarn = toneArg === 'warn';
        bar.style.background = isError
          ? 'rgba(185, 28, 28, 0.88)'
          : isWarn
            ? 'rgba(180, 83, 9, 0.86)'
            : 'rgba(15, 23, 42, 0.78)';

        while (bar.firstChild) bar.removeChild(bar.firstChild);
        if (typeof statusArg === 'number' && statusArg > 0) {
          const badge = document.createElement('span');
          badge.style.cssText = `padding:2px 8px;border-radius:6px;background:${isError ? '#fef2f2' : '#ecfdf5'};color:${isError ? '#991b1b' : '#065f46'};font-weight:800;flex:none;`;
          badge.textContent = `HTTP ${statusArg}`;
          bar.appendChild(badge);
        }
        const urlSpan = document.createElement('span');
        urlSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;';
        urlSpan.textContent = `🔗 ${String(urlArg || window.location.href)}`;
        bar.appendChild(urlSpan);
        if (actionArg) {
          const actSpan = document.createElement('span');
          actSpan.style.cssText = 'padding:2px 10px;border-radius:6px;background:rgba(255,255,255,0.16);white-space:nowrap;flex:none;';
          actSpan.textContent = String(actionArg);
          bar.appendChild(actSpan);
        }
      },
      { attr: HUD_ATTR, urlArg: url, statusArg: status, actionArg: action, toneArg: tone },
    )
    .catch(() => {});
}

export async function clearQaHud(page) {
  await page
    .evaluate((attr) => {
      document.querySelectorAll(`[${attr}]`).forEach((el) => el.remove());
    }, HUD_ATTR)
    .catch(() => {});
}

function logQaStep(step) {
  try {
    console.log(`[QA_STEP] ${JSON.stringify(step)}`);
  } catch {
    // ignore
  }
}

/**
 * Install a persistent human-like virtual mouse pointer + click ripple + action toast
 * via Playwright `page.addInitScript` so every click/move/input across navigations is
 * clearly visible in headless MP4 recordings without affecting layout or event delivery.
 */
export function installVirtualCursor(page) {
  if (page.__lilyQaCursorInstalled) return;
  page.__lilyQaCursorInstalled = true;

  page
    .addInitScript((attr) => {
      if (window.__lilyQaCursorBooted) return;
      window.__lilyQaCursorBooted = true;

      let cursorEl = null;
      let toastEl = null;
      let toastTimer = null;
      let lastRippleAt = 0;
      let sbTrackEl = null;
      let sbThumbEl = null;
      let sbBadgeEl = null;
      let sbActiveTimer = null;

      function ensureNodes() {
        const root = document.documentElement;
        if (!root) return false;
        if (!document.getElementById('lily-qa-cursor-style')) {
          const style = document.createElement('style');
          style.id = 'lily-qa-cursor-style';
          style.setAttribute(attr, 'style');
          style.textContent = `
            @keyframes lilyQaRippleOut {
              0% { transform: translate(-50%, -50%) scale(0.25); opacity: 0.95; }
              70% { opacity: 0.65; }
              100% { transform: translate(-50%, -50%) scale(1.9); opacity: 0; }
            }
            @keyframes lilyQaDotFade {
              0% { transform: translate(-50%, -50%) scale(1); opacity: 0.95; }
              100% { transform: translate(-50%, -50%) scale(0.6); opacity: 0; }
            }
          `;
          root.appendChild(style);
        }
        if (!sbTrackEl || !sbTrackEl.isConnected) {
          sbTrackEl = document.createElement('div');
          sbTrackEl.setAttribute(attr, 'scrollbar');
          sbTrackEl.style.cssText = [
            'position:fixed',
            'right:3px',
            'top:12px',
            'bottom:12px',
            'width:9px',
            'border-radius:999px',
            'background:rgba(15,23,42,0.16)',
            'border:1px solid rgba(255,255,255,0.45)',
            'z-index:2147483645',
            'pointer-events:none',
            'opacity:0',
            'transition:opacity 140ms ease',
          ].join(';');
          sbThumbEl = document.createElement('div');
          sbThumbEl.setAttribute(attr, 'scrollbar-thumb');
          sbThumbEl.style.cssText = [
            'position:absolute',
            'left:1px',
            'right:1px',
            'top:0',
            'height:36px',
            'border-radius:999px',
            'background:rgba(15,41,66,0.72)',
            'box-shadow:0 1px 4px rgba(0,0,0,0.28)',
            'transition:background 140ms ease',
          ].join(';');
          sbBadgeEl = document.createElement('div');
          sbBadgeEl.setAttribute(attr, 'scrollbar-pct');
          sbBadgeEl.style.cssText = [
            'position:absolute',
            'right:14px',
            'top:50%',
            'transform:translateY(-50%)',
            'padding:2px 6px',
            'border-radius:4px',
            'background:rgba(15,41,66,0.88)',
            'color:#ffffff',
            'font:700 10.5px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace',
            'white-space:nowrap',
            'opacity:0',
            'transition:opacity 140ms ease',
          ].join(';');
          sbThumbEl.appendChild(sbBadgeEl);
          sbTrackEl.appendChild(sbThumbEl);
          root.appendChild(sbTrackEl);
        }
        if (!cursorEl || !cursorEl.isConnected) {
          cursorEl = document.createElement('div');
          cursorEl.setAttribute(attr, 'pointer');
          cursorEl.style.cssText = [
            'position:fixed',
            'left:0',
            'top:0',
            'width:28px',
            'height:28px',
            'z-index:2147483647',
            'pointer-events:none',
            'opacity:0',
            'transform:translate3d(-100px,-100px,0)',
            'transition:transform 45ms linear, opacity 120ms ease',
            'filter:drop-shadow(0 2px 4px rgba(0,0,0,0.45))',
          ].join(';');
          const svgNS = 'http://www.w3.org/2000/svg';
          const svg = document.createElementNS(svgNS, 'svg');
          svg.setAttribute('width', '28');
          svg.setAttribute('height', '28');
          svg.setAttribute('viewBox', '0 0 28 28');
          svg.setAttribute('fill', 'none');
          const ptrPath = document.createElementNS(svgNS, 'path');
          ptrPath.setAttribute('d', 'M4 3L11.5 24.5L14.8 16.3L23 13.2L4 3Z');
          ptrPath.setAttribute('fill', '#111827');
          ptrPath.setAttribute('stroke', '#FFFFFF');
          ptrPath.setAttribute('stroke-width', '2.2');
          ptrPath.setAttribute('stroke-linejoin', 'round');
          svg.appendChild(ptrPath);
          cursorEl.appendChild(svg);
          root.appendChild(cursorEl);
        }
        if (!toastEl || !toastEl.isConnected) {
          toastEl = document.createElement('div');
          toastEl.setAttribute(attr, 'click-toast');
          toastEl.style.cssText = [
            'position:fixed',
            'left:0',
            'top:0',
            'z-index:2147483647',
            'pointer-events:none',
            'opacity:0',
            'max-width:240px',
            'overflow:hidden',
            'text-overflow:ellipsis',
            'white-space:nowrap',
            'padding:4px 9px',
            'border-radius:6px',
            'background:rgba(220,38,38,0.92)',
            'color:#ffffff',
            'font:700 12px/1.3 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif',
            'box-shadow:0 4px 14px rgba(0,0,0,0.28)',
            'transition:opacity 160ms ease',
          ].join(';');
          root.appendChild(toastEl);
        }
        return true;
      }

      function movePointer(x, y, pressed = false) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || (x <= 0 && y <= 0)) return;
        if (!ensureNodes()) return;
        const cx = Math.max(0, Math.min(window.innerWidth - 4, x));
        const cy = Math.max(0, Math.min(window.innerHeight - 4, y));
        cursorEl.style.opacity = '1';
        cursorEl.style.transform = `translate3d(${cx}px,${cy}px,0) scale(${pressed ? 0.84 : 1})`;
      }

      function showToast(x, y, text, bg = 'rgba(220,38,38,0.92)') {
        if (!text || !ensureNodes()) return;
        const left = Math.max(8, Math.min(window.innerWidth - 220, x + 16));
        const top = Math.max(52, Math.min(window.innerHeight - 44, y + 18));
        toastEl.style.left = `${left}px`;
        toastEl.style.top = `${top}px`;
        toastEl.style.background = bg;
        toastEl.textContent = text;
        toastEl.style.opacity = '1';
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          if (toastEl) toastEl.style.opacity = '0';
        }, 950);
      }

      function spawnRipple(x, y, color = '#ef4444') {
        if (!ensureNodes()) return;
        const now = performance.now();
        if (now - lastRippleAt < 90) return;
        lastRippleAt = now;

        const cx = Math.max(4, Math.min(window.innerWidth - 4, x));
        const cy = Math.max(4, Math.min(window.innerHeight - 4, y));

        const ring = document.createElement('div');
        ring.setAttribute(attr, 'ripple');
        ring.style.cssText = [
          'position:fixed',
          `left:${cx}px`,
          `top:${cy}px`,
          'width:30px',
          'height:30px',
          'border-radius:50%',
          `border:3.5px solid ${color}`,
          'background:rgba(239,68,68,0.18)',
          'z-index:2147483646',
          'pointer-events:none',
          'animation:lilyQaRippleOut 650ms ease-out forwards',
        ].join(';');
        document.documentElement.appendChild(ring);

        const dot = document.createElement('div');
        dot.setAttribute(attr, 'ripple-dot');
        dot.style.cssText = [
          'position:fixed',
          `left:${cx}px`,
          `top:${cy}px`,
          'width:12px',
          'height:12px',
          'border-radius:50%',
          `background:${color}`,
          'border:2px solid #ffffff',
          'z-index:2147483646',
          'pointer-events:none',
          'animation:lilyQaDotFade 500ms ease-out forwards',
        ].join(';');
        document.documentElement.appendChild(dot);

        setTimeout(() => {
          ring.remove();
          dot.remove();
        }, 700);
      }

      function describeTarget(target) {
        if (!target || target.nodeType !== 1) return '';
        const interactive = target.closest?.('a, button, [role="button"], input, select, textarea') || target;
        const txt = (
          interactive.getAttribute?.('aria-label') ||
          interactive.innerText ||
          interactive.getAttribute?.('placeholder') ||
          interactive.getAttribute?.('title') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 26);
        return txt;
      }

      function updateScrollbar(scrollingNow = false) {
        if (!ensureNodes() || !sbTrackEl || !sbThumbEl) return;
        const scroller = document.scrollingElement || document.documentElement || document.body;
        const docH = Math.max(
          scroller?.scrollHeight || 0,
          document.documentElement?.scrollHeight || 0,
          document.body?.scrollHeight || 0,
        );
        const winH = window.innerHeight || 1;
        const maxScroll = Math.max(0, docH - winH);
        if (maxScroll <= 10) {
          sbTrackEl.style.opacity = '0';
          return;
        }
        sbTrackEl.style.opacity = '1';
        const trackH = sbTrackEl.clientHeight || Math.max(80, winH - 62);
        const thumbH = Math.max(30, Math.min(trackH * 0.8, Math.round((winH / docH) * trackH)));
        const scrollTop = window.scrollY || scroller?.scrollTop || document.documentElement?.scrollTop || document.body?.scrollTop || 0;
        const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll));
        const thumbTop = Math.round(ratio * (trackH - thumbH));
        sbThumbEl.style.height = `${thumbH}px`;
        sbThumbEl.style.top = `${thumbTop}px`;
        if (scrollingNow) {
          sbThumbEl.style.background = '#2563eb';
          if (sbBadgeEl) {
            sbBadgeEl.textContent = `${Math.round(ratio * 100)}%`;
            sbBadgeEl.style.opacity = '1';
          }
          if (sbActiveTimer) clearTimeout(sbActiveTimer);
          sbActiveTimer = setTimeout(() => {
            if (sbThumbEl) sbThumbEl.style.background = 'rgba(15,41,66,0.72)';
            if (sbBadgeEl) sbBadgeEl.style.opacity = '0';
          }, 500);
        }
      }

      window.addEventListener('DOMContentLoaded', () => {
        updateScrollbar(false);
        if (typeof ResizeObserver === 'function' && document.body) {
          const ro = new ResizeObserver(() => updateScrollbar(false));
          ro.observe(document.body);
        }
      }, { passive: true });
      window.addEventListener('load', () => updateScrollbar(false), { passive: true });
      window.addEventListener('resize', () => updateScrollbar(false), { passive: true });
      window.addEventListener('scroll', () => updateScrollbar(true), { capture: true, passive: true });

      document.addEventListener(
        'pointermove',
        (e) => movePointer(e.clientX, e.clientY, false),
        { capture: true, passive: true },
      );
      document.addEventListener(
        'mousemove',
        (e) => movePointer(e.clientX, e.clientY, false),
        { capture: true, passive: true },
      );
      document.addEventListener(
        'pointerdown',
        (e) => {
          movePointer(e.clientX, e.clientY, true);
          spawnRipple(e.clientX, e.clientY);
          const lbl = describeTarget(e.target);
          showToast(e.clientX, e.clientY, lbl ? `🖱️ 点击「${lbl}」` : '🖱️ 点击');
        },
        { capture: true, passive: true },
      );
      document.addEventListener(
        'pointerup',
        (e) => movePointer(e.clientX, e.clientY, false),
        { capture: true, passive: true },
      );
      document.addEventListener(
        'click',
        (e) => {
          let x = e.clientX;
          let y = e.clientY;
          if ((!x && !y) && e.target?.getBoundingClientRect) {
            const r = e.target.getBoundingClientRect();
            x = r.left + r.width / 2;
            y = r.top + r.height / 2;
          }
          movePointer(x, y, false);
          spawnRipple(x, y);
        },
        { capture: true, passive: true },
      );
      document.addEventListener(
        'focusin',
        (e) => {
          const el = e.target;
          if (!el || !el.matches?.('input, textarea, select')) return;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          const x = r.left + Math.min(r.width * 0.5, 80);
          const y = r.top + r.height / 2;
          movePointer(x, y, false);
          spawnRipple(x, y, '#2563eb');
          const lbl = describeTarget(el);
          showToast(x, y, lbl ? `⌨️ 输入「${lbl}」` : '⌨️ 输入', 'rgba(37,99,235,0.92)');
        },
        { capture: true, passive: true },
      );
    }, HUD_ATTR)
    .catch(() => {});
}

/**
 * Attach automatic HUD URL updates & human-like virtual cursor on main-frame navigations
 * so every navigation and click is immediately visible in the recorded MP4 video.
 */
export function attachQaHudListener(page) {
  installVirtualCursor(page);
  let lastNav = { url: '', status: null };
  page.on('response', (res) => {
    if (res.request().isNavigationRequest() && res.request().frame() === page.mainFrame()) {
      const status = res.status();
      const url = res.url();
      lastNav = { url, status };
      logQaStep({ action: 'goto', url, status });
    }
  });
  page.on('domcontentloaded', () => {
    const url = page.url() || lastNav.url;
    if (!url || url === 'about:blank') return;
    const status = lastNav.status;
    const tone = typeof status === 'number' && status >= 400 ? 'error' : 'info';
    updateQaHud(page, {
      url,
      status,
      tone,
      action: typeof status === 'number' && status >= 400 ? `❌ 页面异常 (${status})` : '页面已加载',
    }).catch(() => {});
  });
}

/**
 * Smoothly scroll through key stops with human-like eased glide (never sudden instant jumps)
 * so lazy images trigger AND human reviewers visibly watch the page & scrollbar glide in MP4.
 */
export async function smoothScrollForVideo(page, stops = [0.35, 0.7, 1, 0], { pauseMs = 320, glideMs = 420 } = {}) {
  logQaStep({
    action: 'scroll',
    url: page.url(),
    detail: stops.map((s) => `${Math.round(s * 100)}%`).join(' → '),
  });
  for (const ratio of stops) {
    await updateQaHud(page, { action: `📜 滚屏巡检 ${Math.round(ratio * 100)}%` });
    await page.evaluate(
      async ({ r, dur }) => {
        const scroller = document.scrollingElement || document.documentElement || document.body;
        const maxY = Math.max(0, (scroller?.scrollHeight || 0) - window.innerHeight);
        const startY = window.scrollY || scroller?.scrollTop || 0;
        const targetY = Math.round(maxY * r);
        const delta = targetY - startY;
        if (Math.abs(delta) > 4 && dur > 0) {
          const t0 = performance.now();
          await new Promise((resolve) => {
            function step(now) {
              const p = Math.min(1, (now - t0) / dur);
              const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
              const y = Math.round(startY + delta * eased);
              window.scrollTo({ top: y, left: 0, behavior: 'instant' });
              if (scroller) scroller.scrollTop = y;
              if (p < 1) requestAnimationFrame(step);
              else resolve();
            }
            requestAnimationFrame(step);
          });
        } else {
          window.scrollTo({ top: targetY, left: 0, behavior: 'instant' });
          if (scroller) scroller.scrollTop = targetY;
        }
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const pendingImgs = Array.from(document.querySelectorAll('img')).filter((img) => {
          const rect = img.getBoundingClientRect();
          return rect.bottom >= -150 && rect.top <= window.innerHeight + 150 && !img.complete;
        });
        if (pendingImgs.length > 0) {
          await Promise.race([
            Promise.all(
              pendingImgs.map(
                (img) =>
                  new Promise((done) => {
                    img.addEventListener('load', done, { once: true });
                    img.addEventListener('error', done, { once: true });
                  }),
              ),
            ),
            new Promise((done) => setTimeout(done, 1200)),
          ]);
        }
      },
      { r: ratio, dur: glideMs },
    );
    await paintFrames(page, pauseMs);
  }
}

/**
 * Visibly scroll to a target <a href>, draw a bright red focus box + cursor target + floating
 * callout showing the exact target href, hold long enough (~1.2s) for video capture, click it,
 * and hold on the destination page (~1.2s) with a prominent URL + HTTP status HUD bar.
 */
export async function visualHighlightAndClickLink(
  page,
  hrefOrFullUrl,
  { baseUrl = '', holdBeforeClickMs = 1200, holdAfterNavMs = 1400, labelPrefix = '点击链接' } = {},
) {
  let targetPath = hrefOrFullUrl;
  let fullTarget = hrefOrFullUrl;
  try {
    const parsed = new URL(hrefOrFullUrl, baseUrl || page.url());
    targetPath = parsed.pathname;
    fullTarget = parsed.href;
  } catch {
    // keep raw
  }

  const found = await page.evaluate(
    async ({ attr, pathToMatch, fullTargetArg, prefix }) => {
      // Remove any previous highlight markers
      document.querySelectorAll(`[${attr}="callout"], [${attr}="cursor"]`).forEach((el) => el.remove());

      const anchors = Array.from(document.querySelectorAll('a[href]'));
      for (const a of anchors) {
        const raw = a.getAttribute('href') || '';
        try {
          const u = new URL(raw, window.location.href);
          if (u.pathname !== pathToMatch) continue;
          const st = getComputedStyle(a);
          const rect = a.getBoundingClientRect();
          if (st.display === 'none' || st.visibility === 'hidden' || (rect.width === 0 && rect.height === 0)) {
            continue;
          }
          a.setAttribute('data-qa-click-target', '1');
          // Smooth eased scroll to target element instead of abrupt jump
          const scroller = document.scrollingElement || document.documentElement || document.body;
          const startY = window.scrollY || scroller?.scrollTop || 0;
          const maxY = Math.max(0, (scroller?.scrollHeight || 0) - window.innerHeight);
          const desiredY = Math.max(0, Math.min(maxY, Math.round(startY + rect.top - window.innerHeight * 0.45)));
          const delta = desiredY - startY;
          if (Math.abs(delta) > 8) {
            const t0 = performance.now();
            const dur = 420;
            await new Promise((resolve) => {
              function step(now) {
                const p = Math.min(1, (now - t0) / dur);
                const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
                const y = Math.round(startY + delta * eased);
                window.scrollTo({ top: y, left: 0, behavior: 'instant' });
                if (scroller) scroller.scrollTop = y;
                if (p < 1) requestAnimationFrame(step);
                else resolve();
              }
              requestAnimationFrame(step);
            });
          } else {
            a.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          }

          const afterRect = a.getBoundingClientRect();
          // Draw floating red highlight frame (does not alter layout!)
          const box = document.createElement('div');
          box.setAttribute(attr, 'callout');
          box.style.cssText = [
            'position:fixed',
            `left:${Math.max(4, afterRect.left - 6)}px`,
            `top:${Math.max(4, afterRect.top - 6)}px`,
            `width:${afterRect.width + 12}px`,
            `height:${afterRect.height + 12}px`,
            'border:4px solid #ef4444',
            'border-radius:8px',
            'background:rgba(239, 68, 68, 0.14)',
            'box-shadow:0 0 0 6px rgba(239, 68, 68, 0.25)',
            'z-index:2147483646',
            'pointer-events:none',
          ].join(';');

          const linkText = (a.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 40);

          const alignRight = afterRect.left > window.innerWidth * 0.5;
          const tag = document.createElement('div');
          tag.style.cssText = [
            'position:absolute',
            alignRight ? 'right:0' : 'left:0',
            afterRect.top > 48 ? 'bottom:calc(100% + 8px)' : 'top:calc(100% + 8px)',
            'background:#dc2626',
            'color:#ffffff',
            'padding:5px 10px',
            'border-radius:6px',
            'font:700 13px/1.3 -apple-system,BlinkMacSystemFont,sans-serif',
            'white-space:nowrap',
            'box-shadow:0 6px 18px rgba(0,0,0,0.35)',
          ].join(';');
          tag.textContent = `🖱️ ${prefix}: ${linkText || pathToMatch} → ${u.pathname}`;
          box.appendChild(tag);
          document.documentElement.appendChild(box);

          // Draw visible pointer dot at click center
          const cx = afterRect.left + afterRect.width / 2;
          const cy = afterRect.top + afterRect.height / 2;
          const dot = document.createElement('div');
          dot.setAttribute(attr, 'cursor');
          dot.style.cssText = [
            'position:fixed',
            `left:${cx - 12}px`,
            `top:${cy - 12}px`,
            'width:24px',
            'height:24px',
            'border-radius:50%',
            'border:3px solid #ffffff',
            'background:#ef4444',
            'box-shadow:0 0 0 6px rgba(239,68,68,0.4)',
            'z-index:2147483647',
            'pointer-events:none',
          ].join(';');
          document.documentElement.appendChild(dot);

          return { found: true, text: linkText, cx, cy };
        } catch {
          // ignore invalid href
        }
      }
      return { found: false, text: '', cx: 0, cy: 0 };
    },
    { attr: HUD_ATTR, pathToMatch: targetPath, fullTargetArg: fullTarget, prefix: labelPrefix },
  );

  if (!found.found) {
    await updateQaHud(page, { url: fullTarget, action: `➡️ 直达目标链接 ${targetPath}`, tone: 'warn' });
    await paintFrames(page, 600);
    const res = await page.goto(fullTarget, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const status = res?.status() || 0;
    await updateQaHud(page, {
      url: page.url(),
      status,
      tone: status >= 400 ? 'error' : 'info',
      action: status >= 400 ? `❌ 落地页返回 HTTP ${status}` : `✅ 跳转成功 (${status})`,
    });
    await paintFrames(page, holdAfterNavMs);
    return { clicked: false, status, finalUrl: page.url(), text: '' };
  }

  await updateQaHud(page, {
    url: page.url(),
    action: `🖱️ 准备点击「${found.text || targetPath}」→ ${targetPath}`,
    tone: 'warn',
  });
  // Smoothly glide the real mouse pointer onto the target link so humans see mouse travel + click ripple
  if (found.cx > 0 && found.cy > 0) {
    const vp = page.viewportSize() || { width: 1440, height: 900 };
    await page.mouse.move(Math.round(vp.width * 0.5), Math.round(vp.height * 0.25), { steps: 3 }).catch(() => {});
    await page.mouse.move(Math.round(found.cx), Math.round(found.cy), { steps: 14 }).catch(() => {});
  }
  await paintFrames(page, holdBeforeClickMs);

  const beforeClickUrl = page.url();
  const locator = page.locator('a[data-qa-click-target="1"]').first();
  const [navRes] = await Promise.all([
    page
      .waitForResponse(
        (r) => r.request().isNavigationRequest() && r.request().frame() === page.mainFrame(),
        { timeout: 25_000 },
      )
      .catch(() => null),
    locator.click({ force: true }),
  ]);
  await page.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});

  const status = navRes?.status() || 0;
  logQaStep({
    action: 'click',
    label: found.text || targetPath,
    target: targetPath,
    fromUrl: beforeClickUrl || baseUrl || '',
    toUrl: page.url(),
    status: status || null,
  });
  await updateQaHud(page, {
    url: page.url(),
    status: status || null,
    tone: status >= 400 ? 'error' : 'info',
    action: status >= 400 ? `❌ 点击「${found.text || targetPath}」后返回 HTTP ${status}` : `✅ 已点击跳转`,
  });
  await paintFrames(page, holdAfterNavMs);

  return {
    clicked: true,
    status,
    finalUrl: page.url(),
    text: found.text,
  };
}
