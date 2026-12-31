import { auditLayoutGeometry } from './main-site/seo-media.mjs';

export const VIEWPORT_PRESETS = Object.freeze({
  desktop: Object.freeze({
    id: 'desktop',
    label: '桌面全屏 (1440×900)',
    width: 1440,
    height: 900,
    isMobile: false,
    hasTouch: false,
  }),
  'floating-standard': Object.freeze({
    id: 'floating-standard',
    label: '非全屏浮窗 (1200×760)',
    width: 1200,
    height: 760,
    isMobile: false,
    hasTouch: false,
  }),
  'floating-compact': Object.freeze({
    id: 'floating-compact',
    label: '半屏矮窄窗 (960×680)',
    width: 960,
    height: 680,
    isMobile: false,
    hasTouch: false,
  }),
  'tablet-split': Object.freeze({
    id: 'tablet-split',
    label: '平板分屏 (768×1024)',
    width: 768,
    height: 1024,
    isMobile: false,
    hasTouch: true,
  }),
  'mobile-standard': Object.freeze({
    id: 'mobile-standard',
    label: '移动端标准 (390×844)',
    width: 390,
    height: 844,
    isMobile: true,
    hasTouch: true,
  }),
  'mobile-small': Object.freeze({
    id: 'mobile-small',
    label: '移动端极限窄屏 (320×568)',
    width: 320,
    height: 568,
    isMobile: true,
    hasTouch: true,
  }),
});

export const PROFILE_VIEWPORT_MATRIX = Object.freeze({
  'main-site': Object.freeze([
    'desktop',
    'floating-standard',
    'floating-compact',
    'tablet-split',
    'mobile-standard',
    'mobile-small',
  ]),
  admin: Object.freeze(['desktop', 'floating-standard', 'floating-compact']),
  'auth-platform': Object.freeze(['desktop', 'floating-standard', 'floating-compact', 'mobile-standard']),
  'ai-service': Object.freeze(['desktop', 'floating-standard', 'mobile-standard']),
});

export function getViewportMatrixForProfile(profile = 'main-site') {
  const ids = PROFILE_VIEWPORT_MATRIX[profile] || PROFILE_VIEWPORT_MATRIX['main-site'];
  return ids.map((id) => VIEWPORT_PRESETS[id]);
}

/**
 * Pure deterministic evaluator for non-fullscreen floating windows & mobile viewports.
 * Separates hard blocking errors (horizontal page overflow, occluded buttons, clipped modals,
 * severe text/button overlap) from advisory warnings (tiny mobile touch targets).
 */
export function evaluateViewportSnapshot(
  snapshot,
  {
    overflowTolerancePx = 4,
    overlapTolerancePx = 6,
    minTouchTargetPx = 28,
    checkCrowding = true,
  } = {},
) {
  const vw = Number(snapshot?.viewportWidth || 1440);
  const vh = Number(snapshot?.viewportHeight || 900);
  const expectedVw = Number(snapshot?.expectedViewportWidth || vw);
  const isMobile = Boolean(snapshot?.isMobile);
  const issues = [];

  // 0) Mobile viewport meta missing (mobile browser falls back to ~980px desktop layout viewport)
  if (isMobile && expectedVw > 0 && vw > expectedVw + 20) {
    issues.push({
      severity: 'error',
      type: 'MISSING_MOBILE_VIEWPORT_META',
      message: `移动端缺少或未生效 viewport width=device-width（期望 ${expectedVw}px，浏览器回退为桌面宽度 ${vw}px）`,
    });
  }

  // 1) Page-level horizontal overflow (table-internal horizontal scroll is allowed; document overflow is not)
  const docScrollWidth = Number(snapshot?.docScrollWidth || vw);
  if (docScrollWidth > expectedVw + overflowTolerancePx) {
    const culprit = Array.isArray(snapshot?.overflowCulprits) ? snapshot.overflowCulprits[0] : null;
    const culpritHint = culprit
      ? `｜罪魁元素: ${culprit.selector}${culprit.label ? ` "${culprit.label}"` : ''} (right=${Math.round(culprit.right)}px)`
      : '';
    issues.push({
      severity: 'error',
      type: 'PAGE_HORIZONTAL_OVERFLOW',
      element: culprit ? `${culprit.selector}${culprit.label ? ` "${culprit.label}"` : ''}` : undefined,
      culpritSelector: culprit?.selector || undefined,
      message: `整页横向溢出：scrollWidth=${Math.round(docScrollWidth)}px > viewport=${expectedVw}px (+${Math.round(docScrollWidth - expectedVw)}px)${culpritHint}`,
      overflowPx: Math.round(docScrollWidth - expectedVw),
    });
  }

  // 2) Open modal / drawer clipped off-screen in short/narrow floating windows
  for (const dlg of snapshot?.dialogs || []) {
    const leftOver = -dlg.x;
    const topOver = -dlg.y;
    const rightOver = dlg.x + dlg.width - vw;
    const bottomOver = dlg.y + dlg.height - vh;
    if (leftOver > overflowTolerancePx) {
      issues.push({
        severity: 'error',
        type: 'MODAL_VIEWPORT_CLIP',
        element: dlg.label || 'dialog',
        message: `弹窗/抽屉 "${dlg.label || 'dialog'}" 左侧超出视口 +${Math.round(leftOver)}px`,
      });
    }
    if (topOver > overflowTolerancePx) {
      issues.push({
        severity: 'error',
        type: 'MODAL_VIEWPORT_CLIP',
        element: dlg.label || 'dialog',
        message: `弹窗/抽屉 "${dlg.label || 'dialog'}" 顶部超出视口 +${Math.round(topOver)}px`,
      });
    }
    if (rightOver > overflowTolerancePx) {
      issues.push({
        severity: 'error',
        type: 'MODAL_VIEWPORT_CLIP',
        element: dlg.label || 'dialog',
        message: `弹窗/抽屉 "${dlg.label || 'dialog'}" 右侧超出视口 +${Math.round(rightOver)}px`,
      });
    }
    if (bottomOver > overflowTolerancePx && !dlg.scrollable) {
      issues.push({
        severity: 'error',
        type: 'MODAL_VIEWPORT_CLIP',
        element: dlg.label || 'dialog',
        message: `弹窗/抽屉 "${dlg.label || 'dialog'}" 底部超出视口 +${Math.round(bottomOver)}px 且不可滚动`,
      });
    }
    if (dlg.footerClipped) {
      issues.push({
        severity: 'error',
        type: 'MODAL_FOOTER_CLIP',
        element: dlg.label || 'dialog',
        message: `弹窗/抽屉 "${dlg.label || 'dialog'}" 底部操作按钮（确定/取消）掉出可视高度`,
      });
    }
  }

  // 3) Primary interactive actions occluded by sticky bars / sidebars / overlays
  for (const act of snapshot?.actions || []) {
    if (act.occluded) {
      issues.push({
        severity: 'error',
        type: 'ACTION_OCCLUDED',
        element: act.label || 'action',
        message: `按钮/操作 "${act.label || 'action'}" 中心点被 "${act.occludedBy || '其他元素'}" 遮挡，无法直接点击`,
      });
    }
    if (act.clippedRight) {
      issues.push({
        severity: 'error',
        type: 'ACTION_CLIPPED',
        element: act.label || 'action',
        message: `按钮/操作 "${act.label || 'action'}" 超出视口右边界 (${Math.round(act.right)}px > ${vw}px)`,
      });
    }
    if (isMobile && act.height > 0 && act.width > 0 && (act.height < minTouchTargetPx || act.width < minTouchTargetPx)) {
      issues.push({
        severity: 'warning',
        type: 'TINY_TOUCH_TARGET',
        element: act.label || 'action',
        message: `移动端交互热区偏小 "${act.label || 'action'}" (${Math.round(act.width)}×${Math.round(act.height)}px < ${minTouchTargetPx}px)`,
      });
    }
  }

  // 4) Layout crowding / text overlap
  let crowding = null;
  if (checkCrowding && Array.isArray(snapshot?.boxes) && snapshot.boxes.length > 0) {
    crowding = auditLayoutGeometry({
      viewportWidth: vw,
      boxes: snapshot.boxes,
      fixedOverlays: snapshot.fixedOverlays || [],
      overlapTolerancePx,
    });
    for (const cIssue of crowding.issues) {
      // Treat pairwise overlap, occlusion, crushing & viewport overflow as hard errors; container ellipsis clipping as warning
      const severity = cIssue.code === 'TEXT_OVERFLOW_CLIPPED' ? 'warning' : 'error';
      issues.push({
        severity,
        type: cIssue.code,
        element: cIssue.element || cIssue.elements?.join(' & ') || cIssue.target,
        message: cIssue.message,
      });
    }
  }

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return {
    ok: errors.length === 0,
    viewport: { width: vw, height: vh, isMobile },
    counts: { errors: errors.length, warnings: warnings.length },
    errors,
    warnings,
    issues,
  };
}

/**
 * Verifies dynamic resize recovery (e.g. 1440 -> 960 -> 1440) did not leave main container stuck narrow.
 */
export function checkResizeRecovery(beforeMainWidth, afterMainWidth, { minRatio = 0.92 } = {}) {
  const before = Number(beforeMainWidth || 0);
  const after = Number(afterMainWidth || 0);
  if (before <= 0 || after <= 0) {
    return { ok: true, ratio: null, skipped: true };
  }
  const ratio = Number((after / before).toFixed(3));
  return {
    ok: ratio >= minRatio,
    before,
    after,
    ratio,
    message: ratio >= minRatio ? null : `动态缩窗回弹异常：主内容区未恢复宽度 (${Math.round(after)}px / ${Math.round(before)}px = ${Math.round(ratio * 100)}%)`,
  };
}

/**
 * Playwright helper: collect DOM geometry snapshot on current page and run evaluateViewportSnapshot().
 */
export async function auditPageViewport(page, options = {}) {
  const { isMobile = false, maxButtons = 25, maxTextNodes = 80 } = options;
  const expectedViewportWidth = page.viewportSize()?.width || undefined;
  const snapshot = await page.evaluate(
    ({ isMobileArg, maxButtonsArg, maxTextNodesArg }) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const docScrollWidth = Math.max(
        document.documentElement?.scrollWidth || 0,
        document.body?.scrollWidth || 0,
      );

      const isVisibleEl = (el) => {
        if (!el) return false;
        if (el.closest('[data-lily-qa-hud], .visually-hidden, .sr-only')) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return false;
        const selfSt = getComputedStyle(el);
        if (
          selfSt.clip === 'rect(0px, 0px, 0px, 0px)' ||
          selfSt.clipPath === 'inset(50%)' ||
          (selfSt.position === 'absolute' && selfSt.overflow === 'hidden' && r.width <= 2 && r.height <= 2)
        ) {
          return false;
        }
        let cur = el;
        while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
          const st = getComputedStyle(cur);
          if (
            st.display === 'none' ||
            st.visibility === 'hidden' ||
            Number(st.opacity) === 0 ||
            (cur !== el && st.pointerEvents === 'none' && Number(st.opacity) < 0.05) ||
            (st.overflow === 'hidden' && (cur.getBoundingClientRect().height <= 1 || cur.getBoundingClientRect().width <= 1))
          ) {
            return false;
          }
          cur = cur.parentElement;
        }
        return true;
      };

      const labelOf = (el) =>
        (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.tagName)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40);

      // 1) Open dialogs/modals/drawers
      const dialogs = [];
      for (const el of document.querySelectorAll('.ant-modal-content, .ant-drawer-content, [role="dialog"]')) {
        if (!isVisibleEl(el)) continue;
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        const wrap = el.closest('.ant-modal-wrap, .ant-drawer-wrapper-body');
        const body = el.querySelector('.ant-modal-body, .ant-drawer-body');
        const canScrollSelf = /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2;
        const canScrollWrap = Boolean(wrap && /(auto|scroll)/.test(getComputedStyle(wrap).overflowY));
        const canScrollBody = Boolean(body && /(auto|scroll)/.test(getComputedStyle(body).overflowY));
        const scrollable = canScrollSelf || canScrollWrap || canScrollBody;
        const footer = el.querySelector('.ant-modal-footer, .ant-drawer-footer');
        let footerClipped = false;
        if (footer && isVisibleEl(footer)) {
          const fr = footer.getBoundingClientRect();
          if (fr.bottom > vh + 4) footerClipped = true;
        }
        dialogs.push({
          label: labelOf(el),
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
          scrollable,
          footerClipped,
        });
      }

      // Helper: compute visible clip rect intersected across scrollable/clipping ancestors
      const isCenterInsideAncestorClips = (el, cx, cy) => {
        let cur = el.parentElement;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          const st = getComputedStyle(cur);
          if (/(auto|scroll|hidden|clip)/.test(`${st.overflowX} ${st.overflowY}`)) {
            const cr = cur.getBoundingClientRect();
            if (cx < cr.left || cx > cr.right || cy < cr.top || cy > cr.bottom) {
              return false;
            }
          }
          cur = cur.parentElement;
        }
        return true;
      };

      // 2) Visible primary action buttons in the first screen (occlusion + right-clip + touch size)
      const actions = [];
      const btnCandidates = Array.from(
        document.querySelectorAll('button, a[role="button"], .ant-btn, input[type="submit"]'),
      ).filter((el) => {
        if (!isVisibleEl(el)) return false;
        if (el.disabled) return false;
        const r = el.getBoundingClientRect();
        if (!(r.top >= 0 && r.bottom <= vh && r.left >= -2 && r.width >= 10 && r.height >= 10)) return false;
        return isCenterInsideAncestorClips(el, r.left + r.width / 2, r.top + r.height / 2);
      });

      for (const el of btnCandidates.slice(0, maxButtonsArg)) {
        const r = el.getBoundingClientRect();
        const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
        const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
        const hit = document.elementFromPoint(cx, cy);
        let occluded = false;
        let occludedBy = '';
        if (hit && !hit.closest?.('[data-lily-qa-hud]') && hit !== el && !el.contains(hit) && !hit.contains(el)) {
          // Ignore antd wave/icon spans inside same wrapper or open modal covering background buttons
          const hasOpenDialog = dialogs.length > 0;
          const insideDialog = Boolean(el.closest('.ant-modal-content, .ant-drawer-content, [role="dialog"]'));
          if (!hasOpenDialog || insideDialog) {
            occluded = true;
            const cls = String(hit.getAttribute('class') || '').trim();
            occludedBy = `${hit.tagName.toLowerCase()}${cls ? '.' + cls.split(/\s+/).slice(0, 2).join('.') : ''}`;
          }
        }
        actions.push({
          label: labelOf(el),
          width: r.width,
          height: r.height,
          right: r.right,
          clippedRight: r.right > vw + 4 && !el.closest('.ant-table-content, .ant-table-body, .ant-tabs-nav-wrap'),
          occluded,
          occludedBy,
        });
      }

      // 3) Visible button/heading boxes for crowding/overlap check (excluding table-internal scroll cells & preserving DOM ancestry)
      const boxes = [];
      const rawBoxEls = Array.from(
        document.querySelectorAll('h1, h2, header a, header button, nav a, .ant-page-header-heading-title, .ant-btn'),
      ).filter((el) => {
        if (!isVisibleEl(el)) return false;
        if (el.closest('.ant-table-content, .ant-table-body, .ant-menu-submenu-hidden')) return false;
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= vh + 20 && r.width > 4 && r.height > 4;
      });

      const domPathOf = (el) => {
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && cur !== document.body) {
          let idx = 0;
          let sib = cur.previousElementSibling;
          while (sib) {
            idx += 1;
            sib = sib.previousElementSibling;
          }
          parts.push(`${cur.tagName.toLowerCase()}[${idx}]`);
          cur = cur.parentElement;
        }
        return parts.reverse().join('>');
      };

      for (let i = 0; i < Math.min(rawBoxEls.length, maxTextNodesArg); i++) {
        const el = rawBoxEls[i];
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
        boxes.push({
          id: `el-${i}`,
          path: domPathOf(el),
          label: labelOf(el),
          kind: el.tagName === 'BUTTON' || el.classList.contains('ant-btn') ? 'button' : 'text',
          interactive: el.tagName === 'BUTTON' || el.tagName === 'A' || el.classList.contains('ant-btn'),
          fontSize: parseFloat(st.fontSize) || 14,
          textLength: text.length,
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        });
      }

      // 4) Identify deepest visible elements causing horizontal overflow (for exact bug pinpointing & video highlight)
      const overflowCulprits = [];
      if (docScrollWidth > vw + 4) {
        const allVis = Array.from(document.querySelectorAll('body *')).filter((el) => {
          if (!isVisibleEl(el)) return false;
          if (el.closest('.ant-table-content, .ant-table-body, .ant-tabs-nav-wrap')) return false;
          const r = el.getBoundingClientRect();
          return r.right > vw + 2 && r.width > 4 && r.height > 4;
        });
        const deepest = allVis
          .filter((el) => !allVis.some((other) => other !== el && el.contains(other)))
          .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)
          .slice(0, 3);
        for (const el of deepest) {
          const r = el.getBoundingClientRect();
          const cls = String(el.getAttribute('class') || '')
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .join('.');
          const selector = `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`;
          overflowCulprits.push({
            selector,
            label: labelOf(el),
            right: r.right,
            width: r.width,
            top: r.top,
            scrollY: window.scrollY + r.top,
          });
        }
      }

      const mainEl = document.querySelector('main, .ant-layout-content, #root > div');
      const mainWidth = mainEl ? mainEl.getBoundingClientRect().width : vw;

      return {
        viewportWidth: vw,
        viewportHeight: vh,
        isMobile: isMobileArg,
        docScrollWidth,
        overflowCulprits,
        mainWidth,
        dialogs,
        actions,
        boxes,
      };
    },
    { isMobileArg: isMobile, maxButtonsArg: maxButtons, maxTextNodesArg: maxTextNodes },
  );

  return {
    ...evaluateViewportSnapshot({ ...snapshot, expectedViewportWidth }, options),
    overflowCulprits: snapshot.overflowCulprits || [],
    mainWidth: snapshot.mainWidth,
    docScrollWidth: snapshot.docScrollWidth,
  };
}

/**
 * Scroll through the page (top -> middle -> lower -> bottom -> top) so lazy images load,
 * sticky/fixed header occlusion and mid/footer horizontal overflow get audited, and recorded
 * videos visibly traverse the entire page. Uses deterministic rAF settling (no hard sleeps).
 */
export async function auditPageWithScroll(page, options = {}) {
  const { scrollStops = [0, 0.35, 0.7, 1], returnToTop = false } = options;
  const seenErrKeys = new Set();
  const seenWarnKeys = new Set();
  const errors = [];
  const warnings = [];
  let maxDocScrollWidth = 0;
  let mainWidth = 0;
  let viewport = null;

  for (const pct of scrollStops) {
    await page.evaluate(async (ratio) => {
      const scroller = document.scrollingElement || document.documentElement || document.body;
      const maxY = Math.max(0, (scroller?.scrollHeight || 0) - window.innerHeight);
      const startY = window.scrollY || scroller?.scrollTop || 0;
      const targetY = Math.round(maxY * ratio);
      const delta = targetY - startY;
      if (Math.abs(delta) > 8) {
        const t0 = performance.now();
        const dur = 380;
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
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // Trigger & settle any newly visible lazy images (bounded wait via Promise.race, no arbitrary sleep)
      const visibleImgs = Array.from(document.querySelectorAll('img')).filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.bottom >= -100 && rect.top <= window.innerHeight + 100 && !img.complete;
      });
      if (visibleImgs.length > 0) {
        await Promise.race([
          Promise.all(
            visibleImgs.map(
              (img) =>
                new Promise((resolve) => {
                  img.addEventListener('load', resolve, { once: true });
                  img.addEventListener('error', resolve, { once: true });
                }),
            ),
          ),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
    }, pct);

    const stepRes = await auditPageViewport(page, options);
    viewport = stepRes.viewport;
    if (stepRes.docScrollWidth > maxDocScrollWidth) maxDocScrollWidth = stepRes.docScrollWidth;
    if (!mainWidth && stepRes.mainWidth) mainWidth = stepRes.mainWidth;

    const pctLabel = `${Math.round(pct * 100)}%`;
    for (const err of stepRes.errors || []) {
      const key = `${err.type}|${err.element || ''}|${err.message}`;
      if (!seenErrKeys.has(key)) {
        seenErrKeys.add(key);
        errors.push({ ...err, scrollStop: pctLabel });
      }
    }
    for (const warn of stepRes.warnings || []) {
      const key = `${warn.type}|${warn.element || ''}|${warn.message}`;
      if (!seenWarnKeys.has(key)) {
        seenWarnKeys.add(key);
        warnings.push({ ...warn, scrollStop: pctLabel });
      }
    }
  }

  if (errors.length > 0) {
    // Scroll to the first offending culprit DOM element and draw a red highlight box so MP4 video pinpoints it instantly
    const firstErr = errors[0];
    const culpritSel = firstErr.culpritSelector || '';
    await page
      .evaluate(
        async ({ sel, msg }) => {
          const vw = window.innerWidth;
          let target = null;
          if (sel) {
            const candidates = Array.from(document.querySelectorAll(sel));
            target =
              candidates.find((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && r.right > vw + 2;
              }) || candidates[0] || null;
          }
          if (target) {
            const scroller = document.scrollingElement || document.documentElement || document.body;
            const startY = window.scrollY || scroller?.scrollTop || 0;
            const tr = target.getBoundingClientRect();
            const maxY = Math.max(0, (scroller?.scrollHeight || 0) - window.innerHeight);
            const desiredY = Math.max(0, Math.min(maxY, Math.round(startY + tr.top - window.innerHeight * 0.45)));
            const delta = desiredY - startY;
            if (Math.abs(delta) > 8) {
              const t0 = performance.now();
              const dur = 360;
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
              target.scrollIntoView({ block: 'center', inline: 'end', behavior: 'instant' });
            }
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const r = target.getBoundingClientRect();
            document.querySelectorAll('[data-lily-qa-hud="issue"]').forEach((e) => e.remove());
            const box = document.createElement('div');
            box.setAttribute('data-lily-qa-hud', 'issue');
            box.style.cssText = [
              'position:fixed',
              `left:${Math.max(2, r.left - 4)}px`,
              `top:${Math.max(2, r.top - 4)}px`,
              `width:${Math.min(vw - 4, r.width + 8)}px`,
              `height:${r.height + 8}px`,
              'border:4px solid #ef4444',
              'border-radius:6px',
              'background:rgba(239,68,68,0.16)',
              'box-shadow:0 0 0 6px rgba(239,68,68,0.28)',
              'z-index:2147483646',
              'pointer-events:none',
            ].join(';');
            const badge = document.createElement('div');
            badge.style.cssText = [
              'position:absolute',
              r.left > vw * 0.4 ? 'right:0' : 'left:0',
              r.top > 42 ? 'bottom:calc(100% + 6px)' : 'top:calc(100% + 6px)',
              'background:#dc2626',
              'color:#fff',
              'padding:4px 9px',
              'border-radius:5px',
              'font:700 12px/1.3 -apple-system,BlinkMacSystemFont,sans-serif',
              'max-width:300px',
              'white-space:normal',
              'box-shadow:0 4px 12px rgba(0,0,0,0.35)',
            ].join(';');
            badge.textContent = `⚠️ ${String(msg || '').slice(0, 90)}`;
            box.appendChild(badge);
            document.documentElement.appendChild(box);
            const start = performance.now();
            await new Promise((resolve) => {
              function tick(now) {
                if (now - start >= 1200) resolve();
                else requestAnimationFrame(tick);
              }
              requestAnimationFrame(tick);
            });
          }
        },
        { sel: culpritSel, msg: firstErr.message },
      )
      .catch(() => {});
    try {
      console.log(
        `[QA_STEP] ${JSON.stringify({
          action: 'layout_issue',
          url: page.url(),
          label: firstErr.element || firstErr.type,
          detail: firstErr.message,
        })}`,
      );
    } catch {
      // ignore
    }
  } else if (returnToTop) {
    await page.evaluate(async () => {
      const scroller = document.scrollingElement || document.documentElement || document.body;
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (scroller) scroller.scrollTop = 0;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
  }

  return {
    ok: errors.length === 0,
    viewport,
    counts: { errors: errors.length, warnings: warnings.length },
    errors,
    warnings,
    issues: [...errors, ...warnings],
    mainWidth,
    docScrollWidth: maxDocScrollWidth,
  };
}
