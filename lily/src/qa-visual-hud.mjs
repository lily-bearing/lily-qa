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
 * Render/update a crisp bottom-docked browser URL bar + action badge inside the viewport.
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
            'left:12px',
            'right:12px',
            'bottom:12px',
            'z-index:2147483647',
            'pointer-events:none',
            'display:flex',
            'align-items:center',
            'gap:10px',
            'padding:8px 14px',
            'border-radius:10px',
            'font:600 13px/1.35 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
            'box-shadow:0 8px 28px rgba(15,23,42,0.32)',
            'backdrop-filter:blur(8px)',
            'border:1.5px solid rgba(255,255,255,0.18)',
            'color:#f8fafc',
          ].join(';');
          document.documentElement.appendChild(bar);
        }

        const isError = toneArg === 'error' || (typeof statusArg === 'number' && statusArg >= 400);
        const isWarn = toneArg === 'warn';
        bar.style.background = isError
          ? 'rgba(185, 28, 28, 0.94)'
          : isWarn
            ? 'rgba(180, 83, 9, 0.94)'
            : 'rgba(15, 23, 42, 0.90)';

        const statusBadge =
          typeof statusArg === 'number' && statusArg > 0
            ? `<span style="padding:2px 8px;border-radius:6px;background:${isError ? '#fef2f2;color:#991b1b' : '#ecfdf5;color:#065f46'};font-weight:800;flex:none;">HTTP ${statusArg}</span>`
            : '';

        const safeUrl = String(urlArg || window.location.href)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        const safeAction = String(actionArg || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');

        bar.innerHTML =
          statusBadge +
          `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;">🔗 ${safeUrl}</span>` +
          (safeAction
            ? `<span style="padding:2px 10px;border-radius:6px;background:rgba(255,255,255,0.16);white-space:nowrap;flex:none;">${safeAction}</span>`
            : '');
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
 * Attach automatic HUD URL updates on main-frame document responses so every navigation
 * immediately displays the real URL + HTTP status inside the recorded MP4 video.
 */
export function attachQaHudListener(page) {
  page.on('response', (res) => {
    if (res.request().isNavigationRequest() && res.request().frame() === page.mainFrame()) {
      const status = res.status();
      const url = res.url();
      logQaStep({ action: 'goto', url, status });
      const tone = status >= 400 ? 'error' : 'info';
      page
        .waitForLoadState('domcontentloaded', { timeout: 5000 })
        .then(() => updateQaHud(page, { url, status, tone, action: status >= 400 ? `❌ 页面异常 (${status})` : '页面已加载' }))
        .catch(() => {});
    }
  });
}

/**
 * Smoothly scroll through key stops so lazy images trigger AND human reviewers
 * visibly see the page scroll in the MP4 replay.
 */
export async function smoothScrollForVideo(page, stops = [0.35, 0.7, 1, 0], { pauseMs = 350 } = {}) {
  logQaStep({
    action: 'scroll',
    url: page.url(),
    detail: stops.map((s) => `${Math.round(s * 100)}%`).join(' → '),
  });
  for (const ratio of stops) {
    await page.evaluate(async (r) => {
      const scroller = document.scrollingElement || document.documentElement || document.body;
      const maxY = Math.max(0, (scroller?.scrollHeight || 0) - window.innerHeight);
      const targetY = Math.round(maxY * r);
      window.scrollTo({ top: targetY, left: 0, behavior: 'instant' });
      if (scroller) scroller.scrollTop = targetY;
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
    }, ratio);
    await updateQaHud(page, { action: `📜 滚屏巡检 ${Math.round(ratio * 100)}%` });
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
    ({ attr, pathToMatch, fullTargetArg, prefix }) => {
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
          a.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });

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
