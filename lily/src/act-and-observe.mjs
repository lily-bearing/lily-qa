/**
 * Universal zero-rule-stacking interaction primitive for Playwright tests.
 * Prevents fake-green interaction assertions by enforcing:
 *   1) Read observable state before action (`before()`)
 *   2) Execute real user action (`act()`) without silent `if (count > 0)` skipping
 *   3) Poll `after()` until `assertDelta(before, after)` proves real state change (or fail loud with before/after diff)
 *   4) Automatically emit structured `[QA_STEP]` JSON logs for HTML report reproSteps
 */

const FATAL_CLOSED_RE = /Target (?:page|context|browser)[\s\S]*closed|Browser has been closed|Page closed/i;

function safeUrl(page) {
  try {
    return typeof page?.url === 'function' ? String(page.url() || '') : '';
  } catch {
    return '';
  }
}

function summarizeState(val) {
  try {
    const s = typeof val === 'string' ? val : JSON.stringify(val);
    if (s === undefined) return 'undefined';
    return s.length > 140 ? `${s.slice(0, 137)}...` : s;
  } catch {
    return String(val).slice(0, 140);
  }
}

function emitStep(logger, payload) {
  if (typeof logger !== 'function') return;
  try {
    logger(`[QA_STEP] ${JSON.stringify(payload)}`);
  } catch {
    // ignore logger failure
  }
}

export async function actAndObserve(
  page,
  {
    label,
    before,
    act,
    after = before,
    assertDelta,
    timeoutMs = 8000,
    intervalMs = 200,
    logger = console.log,
  } = {},
) {
  if (
    typeof label !== 'string' ||
    !label.trim() ||
    typeof before !== 'function' ||
    typeof act !== 'function' ||
    typeof after !== 'function' ||
    typeof assertDelta !== 'function'
  ) {
    throw new Error(
      'ACT_AND_OBSERVE_INVALID_ARGS: non-empty label, before(), act(), after(), and assertDelta(before, after) are required',
    );
  }

  const startedAt = Date.now();
  const safeLabel = label.trim().slice(0, 80);

  let beforeState;
  try {
    beforeState = await before();
    await act();
  } catch (err) {
    emitStep(logger, {
      action: 'act',
      label: safeLabel,
      url: safeUrl(page),
      detail: `FAILED: ${String(err?.message || err).slice(0, 140)}`,
    });
    throw err;
  }

  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  const pollMs = Math.max(20, Number(intervalMs) || 200);
  let afterState;
  let lastError = null;
  let passed = false;

  while (true) {
    try {
      afterState = await after();
      const verdict = await assertDelta(beforeState, afterState);
      if (verdict === true || verdict === undefined) {
        passed = true;
        break;
      }
      lastError = new Error(`assertDelta returned non-true value (${summarizeState(verdict)})`);
    } catch (err) {
      lastError = err;
      if (FATAL_CLOSED_RE.test(String(err?.message || err))) break;
    }
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, pollMs));
  }

  const elapsedMs = Date.now() - startedAt;
  const summary = `before=${summarizeState(beforeState)} -> after=${summarizeState(afterState)}`;

  emitStep(logger, {
    action: 'act',
    label: safeLabel,
    url: safeUrl(page),
    detail: passed ? `${summary} (${elapsedMs}ms)` : `FAILED: ${summary}`,
  });

  if (!passed) {
    const reason = lastError?.message ? ` (${lastError.message})` : '';
    throw new Error(
      `ACT_AND_OBSERVE_NO_DELTA [${safeLabel}]: state did not change within ${timeoutMs}ms${reason} | ${summary}`,
    );
  }

  return {
    ok: true,
    label: safeLabel,
    before: beforeState,
    after: afterState,
    elapsedMs,
  };
}
