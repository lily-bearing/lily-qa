export const TRACK_ID_RE = /^(?:lily\.)?(\d{15}[a-z]?)$/;
export const SAFE_READONLY_METHODS = Object.freeze(new Set(['GET', 'HEAD', 'OPTIONS']));
export const INFRA_SAFE_POST_PATTERNS = Object.freeze([/\/cdn-cgi\/challenge-platform\//i]);

export const DEFAULT_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const DEFAULT_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';
export const CRAWLER_GOOGLEBOT_UA =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

export const AB_PRESETS = Object.freeze({
  patrol: { bucket: 'patrol', trackId: 'lily.179326691100000', userAgent: DEFAULT_DESKTOP_UA, isBot: false },
  variantA: { bucket: 'variantA', trackId: 'lily.179326691100001', userAgent: DEFAULT_DESKTOP_UA, isBot: false },
  variantB: { bucket: 'variantB', trackId: 'lily.179326691100002', userAgent: DEFAULT_DESKTOP_UA, isBot: false },
  crawler: { bucket: 'crawler', trackId: null, userAgent: CRAWLER_GOOGLEBOT_UA, isBot: true },
});

const BOT_UA_RE = /headless|bot|crawl|spider|slurp|lighthouse/i;

/**
 * Strictly mirrors Visitor.php validation:
 * - Format: /^(?:lily\.)?(\d{15}[a-z]?)$/
 * - First 10 digits must be a plausible Unix seconds timestamp (2020-01-01 .. 2050-01-01)
 */
export function validateTrackId(trackId, { requireInternalPrefix = true } = {}) {
  const str = String(trackId ?? '');
  const m = TRACK_ID_RE.exec(str);
  if (!m) {
    return { valid: false, reason: 'FORMAT_MISMATCH', trackId: str };
  }
  if (requireInternalPrefix && !str.startsWith('lily.')) {
    return { valid: false, reason: 'MISSING_LILY_PREFIX', trackId: str };
  }
  const ts = Number(m[1].slice(0, 10));
  if (!Number.isFinite(ts) || ts < 1577836800 || ts > 2524608000) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE', trackId: str };
  }
  return { valid: true, digits: m[1], internal: str.startsWith('lily.'), trackId: str };
}

export function createAbProfile({
  bucket = 'patrol',
  trackId,
  userAgent,
  mobile = false,
} = {}) {
  const preset = AB_PRESETS[bucket] || AB_PRESETS.patrol;
  const resolvedUa = userAgent || (preset.isBot ? preset.userAgent : mobile ? DEFAULT_MOBILE_UA : preset.userAgent);
  if (preset.isBot) {
    return {
      bucket: 'crawler',
      trackId: null,
      userAgent: resolvedUa,
      isBot: true,
      cookies: [],
    };
  }
  const resolvedTrackId = trackId ?? preset.trackId;
  const check = validateTrackId(resolvedTrackId, { requireInternalPrefix: true });
  if (!check.valid) {
    throw new Error(`INVALID_TRACK_ID: "${resolvedTrackId}" (${check.reason})`);
  }
  if (BOT_UA_RE.test(resolvedUa)) {
    throw new Error(`BOT_UA_DETECTED: AB variant profile must use non-Headless/non-Bot UA, got "${resolvedUa}"`);
  }
  return {
    bucket,
    trackId: resolvedTrackId,
    userAgent: resolvedUa,
    isBot: false,
    cookies: [
      {
        name: '__trackId',
        value: resolvedTrackId,
        path: '/',
      },
      {
        name: 'lily_internal',
        value: '1',
        path: '/',
      },
    ],
  };
}

/**
 * Prod read-only HTTP method guard.
 * Blocks non-safe methods (POST/PUT/PATCH/DELETE) in readonly environments unless URL matches allowlist.
 */
export function evaluateReadonlyRequest({
  env = 'prod',
  method = 'GET',
  url = '',
  postData = '',
  readonlyEnvs = ['prod'],
  allowWritePatterns = [],
} = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  if (!readonlyEnvs.includes(env)) {
    return { allowed: true, reason: 'NON_READONLY_ENV' };
  }
  if (SAFE_READONLY_METHODS.has(upperMethod)) {
    return { allowed: true, reason: 'SAFE_METHOD' };
  }
  if (INFRA_SAFE_POST_PATTERNS.some((pat) => pat.test(url))) {
    return { allowed: true, reason: 'INFRA_TELEMETRY_ALLOWLIST' };
  }
  if (/shop\.lily-bearing\.com\/api\/[^/]+\/graphql/i.test(url) && !/\bmutation\b/i.test(String(postData || ''))) {
    return { allowed: true, reason: 'READONLY_GRAPHQL_QUERY' };
  }
  const hitAllow = allowWritePatterns.some((pat) =>
    pat instanceof RegExp ? pat.test(url) : String(url).includes(String(pat)),
  );
  if (hitAllow) {
    return { allowed: true, reason: 'ALLOWLISTED_WRITE' };
  }
  return {
    allowed: false,
    reason: `READONLY_GUARD_BLOCKED: ${upperMethod} ${url} is forbidden in readonly env "${env}"`,
  };
}
