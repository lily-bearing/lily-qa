import { createAbProfile, evaluateReadonlyRequest } from './guard.mjs';
import { matchTrackingEndpoint, parseTrackingHit, TRACKING_CORS_HEADERS } from './tracking.mjs';

export { createAbProfile, evaluateReadonlyRequest, validateTrackId } from './guard.mjs';
export { assertTrackingEvents, matchTrackingEndpoint, parseTrackingHit } from './tracking.mjs';
export { auditCwvAndMedia, auditLayoutGeometry, auditRedirectChain, auditSeoHtml, median } from './seo-media.mjs';
export { computeDimensionSchemaHash, detectDimensionAnomalies, diffCategorySchemas } from './schema-diff.mjs';

/**
 * Single unified Playwright route dispatcher avoiding Playwright LIFO ordering hazards:
 * 1. Tracking endpoints (GA4/GTM/Ads/Bucketeer /events, including OPTIONS preflight) -> record & fulfill 204 + CORS headers
 * 2. Remaining requests -> prod readonly method guard (block non-safe writes unless allowlisted)
 * 3. Pass through via route.continue()
 */
export async function handleUnifiedRoute(route, state, options = {}) {
  const req = route.request();
  const url = req.url();
  const method = req.method();

  // Priority 1: Zero-pollution tracking beacon interceptor
  const vendor = matchTrackingEndpoint(url, { blockTagLoaders: Boolean(options.blockTagLoaders) });
  if (vendor) {
    if (method.toUpperCase() !== 'OPTIONS') {
      const hit = parseTrackingHit({
        url,
        method,
        postData: typeof req.postData === 'function' ? req.postData() || '' : '',
      });
      if (hit) state.trackingHits.push(hit);
    }
    await route.fulfill({
      status: 204,
      headers: { ...TRACKING_CORS_HEADERS },
      body: '',
    });
    return { action: 'tracking_204', vendor };
  }

  // Priority 2: Readonly environment guard
  const postData = typeof req.postData === 'function' ? req.postData() || '' : '';
  const verdict = evaluateReadonlyRequest({
    env: options.env || 'prod',
    method,
    url,
    postData,
    readonlyEnvs: options.readonlyEnvs || ['prod'],
    allowWritePatterns: options.allowWritePatterns || [],
  });

  if (!verdict.allowed) {
    state.blockedWrites.push({ method, url, reason: verdict.reason });
    await route.abort('blockedbyclient');
    return { action: 'blocked_write', reason: verdict.reason };
  }

  // Priority 3: Continue normally
  await route.continue();
  return { action: 'continue' };
}

/**
 * Attach all main-site deterministic guards to a Playwright Page (zero LLM).
 */
export async function attachMainSiteGuards(page, options = {}) {
  const state = {
    trackingHits: [],
    blockedWrites: [],
    pageErrors: [],
    consoleErrors: [],
    cookieInjected: false,
    abProfile: options.abProfile || createAbProfile({ bucket: 'patrol' }),
  };

  if (typeof page.on === 'function') {
    page.on('pageerror', (err) => state.pageErrors.push(String(err?.message || err)));
    page.on('console', (msg) => {
      if (msg?.type?.() === 'error') state.consoleErrors.push(msg.text());
    });
  }

  let cookieDomain = options.cookieDomain || null;
  if (!cookieDomain && options.baseUrl) {
    try {
      cookieDomain = new URL(options.baseUrl).hostname;
    } catch {
      cookieDomain = null;
    }
  }

  if (state.abProfile.cookies?.length && typeof page.context === 'function' && cookieDomain) {
    const ctx = page.context();
    if (ctx && typeof ctx.addCookies === 'function') {
      await ctx.addCookies(
        state.abProfile.cookies.map((c) => ({ ...c, domain: cookieDomain })),
      );
      state.cookieInjected = true;
    }
  }

  await page.route('**/*', (route) => handleUnifiedRoute(route, state, options));
  return state;
}
