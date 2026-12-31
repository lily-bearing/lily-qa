import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VIEWPORT_PRESETS,
  checkResizeRecovery,
  evaluateViewportSnapshot,
  getViewportMatrixForProfile,
} from '../src/responsive-audit.mjs';

test('AC-09: multi-viewport matrix & deterministic non-fullscreen / mobile layout auditor', () => {
  const mainMatrix = getViewportMatrixForProfile('main-site');
  assert.equal(mainMatrix.some((v) => v.id === 'floating-standard'), true);
  assert.equal(mainMatrix.some((v) => v.id === 'floating-compact'), true);
  assert.equal(mainMatrix.some((v) => v.id === 'mobile-standard' && v.isMobile && v.hasTouch), true);
  assert.equal(mainMatrix.some((v) => v.id === 'mobile-small' && v.width === 320), true);

  const adminMatrix = getViewportMatrixForProfile('admin');
  assert.deepEqual(
    adminMatrix.map((v) => v.id),
    ['desktop', 'floating-standard', 'floating-compact'],
  );

  // Clean non-fullscreen snapshot passes
  const clean = evaluateViewportSnapshot({
    viewportWidth: 1200,
    viewportHeight: 760,
    isMobile: false,
    docScrollWidth: 1200,
    dialogs: [{ label: '编辑产品', x: 300, y: 80, width: 600, height: 520, scrollable: true, footerClipped: false }],
    actions: [{ label: '保存', width: 80, height: 32, right: 860, clippedRight: false, occluded: false }],
    boxes: [
      { id: 'h1', label: '产品管理', kind: 'text', x: 240, y: 20, width: 120, height: 32, scrollWidth: 120, clientWidth: 120 },
      { id: 'b1', label: '新建', kind: 'button', x: 1080, y: 20, width: 80, height: 32, scrollWidth: 80, clientWidth: 80 },
    ],
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.counts.errors, 0);

  // Compact floating window (960x680) catches horizontal overflow, modal footer clip, occluded button, and text overlap
  const broken = evaluateViewportSnapshot({
    viewportWidth: VIEWPORT_PRESETS['floating-compact'].width,
    viewportHeight: VIEWPORT_PRESETS['floating-compact'].height,
    isMobile: false,
    docScrollWidth: 1040,
    dialogs: [{ label: '编辑弹窗', x: 100, y: 40, width: 900, height: 720, scrollable: false, footerClipped: true }],
    actions: [{ label: '提交', width: 72, height: 32, right: 990, clippedRight: true, occluded: true, occludedBy: 'div.sticky-bar' }],
    boxes: [
      { id: 't1', label: '标题A', kind: 'text', x: 20, y: 20, width: 120, height: 30, scrollWidth: 120, clientWidth: 120 },
      { id: 't2', label: '按钮B', kind: 'button', x: 80, y: 20, width: 100, height: 30, scrollWidth: 100, clientWidth: 100 },
    ],
  });
  assert.equal(broken.ok, false);
  const types = new Set(broken.errors.map((e) => e.type));
  assert.equal(types.has('PAGE_HORIZONTAL_OVERFLOW'), true);
  assert.equal(types.has('MODAL_VIEWPORT_CLIP'), true);
  assert.equal(types.has('MODAL_FOOTER_CLIP'), true);
  assert.equal(types.has('ACTION_OCCLUDED'), true);
  assert.equal(types.has('ACTION_CLIPPED'), true);
  assert.equal(types.has('TEXT_OVERLAP'), true);

  // Mobile snapshot reports tiny touch targets as warning without blocking clean layout
  const mobileWarn = evaluateViewportSnapshot({
    viewportWidth: 390,
    viewportHeight: 844,
    isMobile: true,
    docScrollWidth: 390,
    dialogs: [],
    actions: [{ label: 'x', width: 18, height: 18, right: 370, clippedRight: false, occluded: false }],
    boxes: [],
  });
  assert.equal(mobileWarn.ok, true);
  assert.equal(mobileWarn.warnings.some((w) => w.type === 'TINY_TOUCH_TARGET'), true);

  // Dynamic resize recovery check (1440 -> 960 -> 1440)
  assert.equal(checkResizeRecovery(1200, 1180).ok, true);
  assert.equal(checkResizeRecovery(1200, 820).ok, false);
});
