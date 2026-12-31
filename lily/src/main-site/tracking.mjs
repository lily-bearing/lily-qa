export const TRACKING_BEACON_RULES = Object.freeze([
  {
    vendor: 'lily_sls',
    match: (u) =>
      /^\/WebJK\/(?:report_to_aliyun|probe_issue)(?:\/|$)/i.test(u.pathname) ||
      /^\/resources\/data244(?:\/|$)/i.test(u.pathname) ||
      /^\/cdn-cgi\/rum(?:\/|$)/i.test(u.pathname),
  },
  {
    vendor: 'quicktracking',
    match: (u) =>
      /^\/WebJK\/aliqt(?:\/|$)/i.test(u.pathname) ||
      /(?:^|\.)quicktracking[^.]*\.alibabacloud\.com$/i.test(u.hostname) ||
      (/(?:^|\.)o\.alicdn\.com$/i.test(u.hostname) && /^\/QTSDK\//i.test(u.pathname)),
  },
  {
    vendor: 'ga4',
    match: (u) =>
      ((/(?:^|\.)google-analytics\.com$/i.test(u.hostname) ||
        /^analytics\.google\.com$/i.test(u.hostname) ||
        /(?:^|\.)doubleclick\.net$/i.test(u.hostname) ||
        /(?:^|\.)google\.com$/i.test(u.hostname)) &&
        /^\/(?:g\/|ccm\/(?:s\/)?)?collect(?:\/|$)/i.test(u.pathname)),
  },
  {
    vendor: 'shopify_monorail',
    match: (u) => /(?:^|\.)shopifysvc\.com$/i.test(u.hostname) && /^\/v1\/produce(?:\/|$)/i.test(u.pathname),
  },
  {
    vendor: 'gads',
    match: (u) =>
      (/(?:^|\.)googleadservices\.com$/i.test(u.hostname) && /^\/pagead\/conversion/i.test(u.pathname)) ||
      (/(?:^|\.)doubleclick\.net$/i.test(u.hostname) && /^\/pagead\//i.test(u.pathname)),
  },
  {
    vendor: 'bucketeer',
    match: (u) => /^\/ab-api\/.*\/events(?:\/|$)/i.test(u.pathname) || (/(?:^|\.)bucketeer/i.test(u.hostname) && /\/events(?:\/|$)/i.test(u.pathname)),
  },
  {
    vendor: 'clarity',
    match: (u) => /(?:^|\.)clarity\.ms$/i.test(u.hostname) && /^\/collect(?:\/|$)/i.test(u.pathname),
  },
  {
    vendor: 'bing_uet',
    match: (u) => /(?:^|\.)bat\.bing\.com$/i.test(u.hostname),
  },
  {
    vendor: 'baidu_agl',
    match: (u) => /(?:^|\.)(?:hm|fclog)\.baidu\.com$/i.test(u.hostname),
  },
  {
    vendor: 'hubspot',
    match: (u) =>
      /(?:^|\.)(?:hs-analytics\.net|hs-banner\.com|track\.hubspot\.com|perf[^.]*\.hsforms\.com|api\.hubspot\.com)$/i.test(u.hostname) ||
      (/(?:^|\.)hubspot\.com$/i.test(u.hostname) && /^\/(?:__ptq\.gif|collectedforms|analytics|events)/i.test(u.pathname)),
  },
  {
    vendor: 'livechat',
    match: (u) => /(?:^|\.)livechatinc\.com$/i.test(u.hostname),
  },
]);

export const TAG_LOADER_RULES = Object.freeze([
  {
    vendor: 'gtm',
    match: (u) => /(?:^|\.)googletagmanager\.com$/i.test(u.hostname) && /^\/(?:gtm|gtag)\/js(?:\/|$)/i.test(u.pathname),
  },
]);

export const TRACKING_CORS_HEADERS = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': '*',
});

/**
 * Anchored hostname+pathname matcher so query strings on business write endpoints
 * cannot spoof tracking endpoints and bypass readonly guards.
 * By default only intercepts data beacons (leaving gtm.js/gtag/js intact so GA4 fires);
 * pass { blockTagLoaders: true } to also stub tag loader scripts.
 */
export function matchTrackingEndpoint(url, { blockTagLoaders = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(url || ''));
  } catch {
    return null;
  }
  for (const ep of TRACKING_BEACON_RULES) {
    if (ep.match(parsed)) return ep.vendor;
  }
  if (blockTagLoaders) {
    for (const ep of TAG_LOADER_RULES) {
      if (ep.match(parsed)) return ep.vendor;
    }
  }
  return null;
}

export function parseTrackingHit({ url, method = 'GET', postData = '', timestamp = Date.now() }) {
  const vendor = matchTrackingEndpoint(url);
  if (!vendor) return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return { vendor, url, method, eventName: 'unknown', params: {}, timestamp };
  }

  const params = Object.fromEntries(parsedUrl.searchParams.entries());
  if (postData && typeof postData === 'string') {
    if (postData.trim().startsWith('{')) {
      try {
        Object.assign(params, JSON.parse(postData));
      } catch {
        // ignore non-JSON body
      }
    } else {
      const bodyParams = new URLSearchParams(postData.split('\n')[0]);
      for (const [k, v] of bodyParams.entries()) {
        if (!(k in params)) params[k] = v;
      }
    }
  }

  const eventName = params.en || params.event || params.event_name || (vendor === 'bucketeer' ? 'ab_event' : vendor);
  const pageLocation = params.dl || params.page_location || '';
  return {
    vendor,
    method: String(method).toUpperCase(),
    url,
    eventName,
    pageLocation,
    params,
    timestamp,
  };
}

/**
 * Deterministic tracking assertions:
 * - requiredEvents present
 * - no duplicate fire of the same event within dedupeWindowMs
 * - optional UTM / gclid preservation inside dl/page_location or params
 */
export function assertTrackingEvents(
  hits,
  { requiredEvents = [], dedupeWindowMs = 1500, requireQueryParams = [] } = {},
) {
  const issues = [];
  const byEvent = new Map();

  for (const h of hits) {
    const list = byEvent.get(h.eventName) || [];
    list.push(h);
    byEvent.set(h.eventName, list);
  }

  for (const req of requiredEvents) {
    if (!byEvent.has(req)) {
      issues.push({ code: 'MISSING_EVENT', severity: 'P0', message: `Missing required tracking event "${req}"` });
    }
  }

  for (const [evName, list] of byEvent.entries()) {
    const sorted = [...list].sort((a, b) => a.timestamp - b.timestamp);
    for (let i = 1; i < sorted.length; i++) {
      const delta = sorted[i].timestamp - sorted[i - 1].timestamp;
      if (delta >= 0 && delta <= dedupeWindowMs) {
        issues.push({
          code: 'DUPLICATE_EVENT',
          severity: 'P1',
          message: `Event "${evName}" fired twice within ${delta}ms (window <= ${dedupeWindowMs}ms)`,
        });
      }
    }
  }

  if (requireQueryParams.length > 0) {
    for (const key of requireQueryParams) {
      const found = hits.some((h) => {
        if (h.params && Object.prototype.hasOwnProperty.call(h.params, key) && String(h.params[key]).length > 0) {
          return true;
        }
        if (h.pageLocation) {
          try {
            const dlUrl = new URL(h.pageLocation);
            return Boolean(dlUrl.searchParams.get(key));
          } catch {
            return false;
          }
        }
        return false;
      });
      if (!found) {
        issues.push({
          code: 'MISSING_ATTRIBUTION_PARAM',
          severity: 'P1',
          message: `Expected attribution parameter "${key}" not found in captured tracking hits`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    totalHits: hits.length,
    eventCounts: Object.fromEntries([...byEvent.entries()].map(([k, v]) => [k, v.length])),
    issues,
  };
}
