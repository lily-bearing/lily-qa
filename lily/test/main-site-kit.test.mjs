import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertTrackingEvents,
  attachMainSiteGuards,
  auditCwvAndMedia,
  auditLayoutGeometry,
  auditRedirectChain,
  auditSeoHtml,
  computeDimensionSchemaHash,
  createAbProfile,
  detectDimensionAnomalies,
  diffCategorySchemas,
  handleUnifiedRoute,
  validateTrackId,
} from '../src/main-site/playwright-fixtures.mjs';

test('AC-06: unified Playwright route dispatcher prioritizes GA4/Bucketeer 204+CORS before prod readonly guard', async () => {
  const state = { trackingHits: [], blockedWrites: [] };

  const makeRoute = (method, url, postData = '') => {
    const calls = [];
    return {
      calls,
      request: () => ({ method: () => method, url: () => url, postData: () => postData }),
      fulfill: async (payload) => calls.push({ type: 'fulfill', payload }),
      abort: async (reason) => calls.push({ type: 'abort', reason }),
      continue: async () => calls.push({ type: 'continue' }),
    };
  };

  // 1. GA4 POST must be fulfilled 204 with CORS headers (NOT blocked as illegal prod write)
  const gaRoute = makeRoute(
    'POST',
    'https://www.google-analytics.com/g/collect?v=2&en=page_view&dl=https%3A%2F%2Fwww.lily-bearing.com%2F%3Fgclid%3Dabc123',
  );
  const r1 = await handleUnifiedRoute(gaRoute, state, { env: 'prod' });
  assert.equal(r1.action, 'tracking_204');
  assert.equal(gaRoute.calls[0].payload.status, 204);
  assert.equal(gaRoute.calls[0].payload.headers['access-control-allow-origin'], '*');
  assert.equal(state.blockedWrites.length, 0);
  assert.equal(state.trackingHits.length, 1);

  // 2. Bucketeer OPTIONS preflight returns 204+CORS without counting as an event hit
  const optRoute = makeRoute('OPTIONS', 'https://www.lily-bearing.com/ab-api/v1/events');
  const r2 = await handleUnifiedRoute(optRoute, state, { env: 'prod' });
  assert.equal(r2.action, 'tracking_204');
  assert.equal(state.trackingHits.length, 1);

  // 3. Business write POST in prod MUST be blocked — even if query string tries to spoof analytics.google.com/g/collect (P1-5)
  const writeRoute = makeRoute('POST', 'https://www.lily-bearing.com/api/quote/submit?ref=analytics.google.com/g/collect');
  const r3 = await handleUnifiedRoute(writeRoute, state, { env: 'prod' });
  assert.equal(r3.action, 'blocked_write');
  assert.equal(state.blockedWrites.length, 1);
  assert.equal(writeRoute.calls[0].type, 'abort');

  // 3b. GTM loader script MUST NOT be blocked by default so GA4 events actually fire in real browsers (P1-5)
  const gtmRoute = makeRoute('GET', 'https://www.googletagmanager.com/gtm.js?id=GTM-TEST');
  const rGtm = await handleUnifiedRoute(gtmRoute, state, { env: 'prod' });
  assert.equal(rGtm.action, 'continue');

  // 3c. attachMainSiteGuards auto-injects __trackId cookie from baseUrl
  const addedCookies = [];
  const fakePage = {
    on: () => {},
    route: async () => {},
    context: () => ({ addCookies: async (c) => addedCookies.push(...c) }),
  };
  const attached = await attachMainSiteGuards(fakePage, { env: 'prod', baseUrl: 'https://www.lily-bearing.com/' });
  assert.equal(attached.cookieInjected, true);
  assert.equal(addedCookies[0].name, '__trackId');
  assert.equal(addedCookies[0].domain, 'www.lily-bearing.com');

  // 4. Normal GET passes through
  const getRoute = makeRoute('GET', 'https://www.lily-bearing.com/products/6205-2rs');
  const r4 = await handleUnifiedRoute(getRoute, state, { env: 'prod' });
  assert.equal(r4.action, 'continue');

  // 5. Tracking assertions catch duplicate fire & missing UTM/gclid
  const dupHits = [
    { eventName: 'page_view', pageLocation: 'https://www.lily-bearing.com/?gclid=abc', params: {}, timestamp: 1000 },
    { eventName: 'page_view', pageLocation: 'https://www.lily-bearing.com/?gclid=abc', params: {}, timestamp: 1400 },
  ];
  const trackCheck = assertTrackingEvents(dupHits, {
    requiredEvents: ['page_view', 'quote_submit'],
    requireQueryParams: ['gclid', 'utm_source'],
  });
  assert.equal(trackCheck.ok, false);
  const codes = trackCheck.issues.map((i) => i.code);
  assert.ok(codes.includes('MISSING_EVENT'));
  assert.ok(codes.includes('DUPLICATE_EVENT'));
  assert.ok(codes.includes('MISSING_ATTRIBUTION_PARAM'));
});

test('AC-06: Visitor.php 15-digit lily. trackId validation & AB presets (including crawler negative preset)', () => {
  assert.equal(validateTrackId('lily.qa.test').valid, false);
  assert.equal(validateTrackId('179326691100001').valid, false); // missing lily. prefix
  assert.equal(validateTrackId('lily.100000000000001').valid, false); // timestamp out of range
  assert.equal(validateTrackId('lily.179326691100001').valid, true);

  const vA = createAbProfile({ bucket: 'variantA' });
  assert.equal(vA.trackId, 'lily.179326691100001');
  assert.equal(/headless/i.test(vA.userAgent), false);

  const bot = createAbProfile({ bucket: 'crawler' });
  assert.equal(bot.isBot, true);
  assert.match(bot.userAgent, /Googlebot/);

  assert.throws(
    () => createAbProfile({ bucket: 'variantA', userAgent: 'Mozilla/5.0 HeadlessChrome/131.0' }),
    /BOT_UA_DETECTED/,
  );
});

test('AC-06: SEO, redirect chain (301->404/loop/302/query/locale), 4-class 404, fake-200 broken images, and dimension NEW diff', () => {
  const seo = auditSeoHtml(
    {
      robots: 'noindex, nofollow',
      title: '6205',
      visibleH1Count: 0,
      canonical: 'https://pre.lily-bearing.com/p/6205',
      htmlBytes: 240 * 1024,
      unparsedTemplateToken: '{$cert_url}',
    },
    { env: 'prod' },
  );
  assert.equal(seo.ok, false);
  assert.ok(seo.issues.some((i) => i.code === 'PROD_NOINDEX'));
  assert.ok(seo.issues.some((i) => i.code === 'NON_PROD_CANONICAL'));
  assert.ok(seo.issues.some((i) => i.code === 'HTML_SIZE_BUDGET_EXCEEDED'));
  assert.ok(seo.issues.some((i) => i.code === 'UNPARSED_TEMPLATE_TOKEN'));

  // 301 -> 404 + dropped gclid + lost locale prefix + 302
  const chain = auditRedirectChain(
    [
      { url: 'https://www.lily-bearing.com/es-mx/old-slug?gclid=xyz', status: 302 },
      { url: 'https://www.lily-bearing.com/dead-target', status: 404 },
    ],
    { expectQueryKeys: ['gclid'], expectedLocalePrefix: 'es-mx' },
  );
  assert.equal(chain.ok, false);
  const rcCodes = chain.issues.map((i) => i.code);
  assert.ok(rcCodes.includes('TEMP_302_INSTEAD_OF_301'));
  assert.ok(rcCodes.includes('REDIRECT_301_TO_404'));
  assert.ok(rcCodes.includes('REDIRECT_DROPPED_QUERY_PARAM'));
  assert.ok(rcCodes.includes('REDIRECT_LOST_LOCALE_PREFIX'));

  // Redirect loop detection
  const loop = auditRedirectChain([
    { url: 'https://www.lily-bearing.com/a', status: 301 },
    { url: 'https://www.lily-bearing.com/b', status: 301 },
    { url: 'https://www.lily-bearing.com/a', status: 301 },
  ]);
  assert.ok(loop.issues.some((i) => i.code === 'REDIRECT_LOOP'));

  // CWV, lazy hero, fake-200 image, oversize image, 4-class 404
  const media = auditCwvAndMedia({
    lcpSamplesMs: [2100, 2900, 3100],
    images: [
      { src: '/img/hero.webp', isHero: true, loading: 'lazy', httpStatus: 200, naturalWidth: 800 },
      { src: '/img/broken.jpg', httpStatus: 200, naturalWidth: 0 },
      { src: '/img/huge.png', httpStatus: 200, naturalWidth: 1200, bytes: 900 * 1024 },
    ],
    links: [
      { href: '/es-mx/missing', status: 404, context: 'content' },
      { href: '/es-mx/rec-dead', status: 404, context: 'recommendation' },
      { href: '/es-mx/old-sku', status: 404, context: 'delisted' },
      { href: '/wrong-locale-404', status: 404 },
    ],
    currentLocale: 'es-mx',
  });
  assert.equal(media.ok, false);
  assert.equal(media.metrics.lcpMedian, 2900);
  assert.deepEqual(media.fourOhFourBreakdown, {
    dead_internal_link: 1,
    unredirected_delisted: 1,
    broken_recommendation: 1,
    locale_mismatch_404: 1,
  });
  assert.ok(media.issues.some((i) => i.code === 'HERO_IMAGE_LAZY_LOADING'));
  assert.ok(media.issues.some((i) => i.code === 'FAKE_200_BROKEN_IMAGE'));
  assert.ok(media.issues.some((i) => i.code === 'OVERSIZE_IMAGE'));

  // Dimension schema_hash + dim_orphan_key ("0029176086533") + NEW schema diff
  const knownHash = computeDimensionSchemaHash({ bore: '25mm', od: '52mm' });
  const anomalies = detectDimensionAnomalies({
    sku: '6205-dirty',
    dimensions: { bore: '25mm', '0029176086533': '12', weight: 'NaN' },
  });
  assert.ok(anomalies.some((a) => a.type === 'dim_orphan_key' && a.key === '0029176086533'));
  assert.ok(anomalies.some((a) => a.type === 'dim_type_mix'));

  const diff = diffCategorySchemas(
    [
      { slug: 'deep-groove', name: 'Deep Groove', skuCount: 42000, sampleDimensions: { bore: '25mm', od: '52mm' } },
      {
        slug: 'crossed-roller-slewing',
        name: 'Crossed Roller Slewing',
        skuCount: 126,
        sampleDimensions: { pitch_diameter: '200mm', gear_teeth: '48' },
      },
    ],
    { 'deep-groove': [knownHash] },
  );
  assert.equal(diff.newSchemaCount, 1);
  assert.equal(diff.categories[0].status, 'PASS');
  assert.equal(diff.categories[1].status, 'NEW');

  // Text crowding / overlap / horizontal overflow / floating overlay occlusion
  const layoutAudit = auditLayoutGeometry({
    viewportWidth: 390,
    boxes: [
      { id: 'nav1', label: 'Header Nav A', x: 10, y: 10, width: 120, height: 32, textLength: 10 },
      { id: 'nav2', label: 'Header Nav B', x: 100, y: 14, width: 120, height: 32, textLength: 10 },
      { id: 'col1', label: 'Crushed Table Cell', x: 10, y: 80, width: 22, height: 140, fontSize: 14, textLength: 12 },
      { id: 'cta', label: 'Request Quote Button', x: 260, y: 500, width: 150, height: 42, interactive: true, scrollWidth: 180, clientWidth: 150 },
    ],
    fixedOverlays: [
      { id: 'chat', label: 'HubSpot LiveChat Launcher', x: 310, y: 495, width: 64, height: 64 },
    ],
  });
  assert.equal(layoutAudit.ok, false);
  const loCodes = layoutAudit.issues.map((i) => i.code);
  assert.ok(loCodes.includes('TEXT_OVERLAP'));
  assert.ok(loCodes.includes('TEXT_CROWDING_CRUSHED'));
  assert.ok(loCodes.includes('TEXT_OVERFLOW_CLIPPED'));
  assert.ok(loCodes.includes('VIEWPORT_HORIZONTAL_OVERFLOW'));
  assert.ok(loCodes.includes('FLOATING_OVERLAY_OCCLUSION'));
  // P1-7: canonical path containing "pre." on prod host must NOT false-positive; sticky header containing its own button must NOT flag occlusion
  const cleanSeo = auditSeoHtml(
    { title: 'Precision Bearing', visibleH1Count: 1, canonical: 'https://www.lily-bearing.com/products/pre.6205.html' },
    { env: 'prod' },
  );
  assert.equal(cleanSeo.ok, true);

  const selfHeader = auditLayoutGeometry({
    viewportWidth: 1440,
    boxes: [{ id: 'hdrBtn', parentId: 'stickyHdr', label: 'Header Quote', x: 1200, y: 12, width: 120, height: 36, interactive: true }],
    fixedOverlays: [{ id: 'stickyHdr', label: 'Sticky Header', x: 0, y: 0, width: 1440, height: 60 }],
  });
  assert.equal(selfHeader.ok, true);

  // P1-7: locale prefix boundary check (/es-mx-fake must NOT pass as /es-mx) & unresolved 301 must fail
  const fakeLocaleChain = auditRedirectChain(
    [{ url: 'https://www.lily-bearing.com/es-mx-fake/page', status: 301 }],
    { expectedLocalePrefix: 'es-mx' },
  );
  assert.equal(fakeLocaleChain.ok, false);
  assert.ok(fakeLocaleChain.issues.some((i) => i.code === 'UNRESOLVED_REDIRECT'));
  assert.ok(fakeLocaleChain.issues.some((i) => i.code === 'REDIRECT_LOST_LOCALE_PREFIX'));
});
