const VALID_LOCALES = new Set(['en', 'es-mx', 'pt-br', 'de-de', 'zh-cn', 'x-default']);

/**
 * Deterministic SEO & HTML structural budget check (zero LLM).
 */
export function auditSeoHtml(docMeta, { env = 'prod', maxHtmlBytes = 200 * 1024 } = {}) {
  const issues = [];
  const robots = String(docMeta.robots || '').toLowerCase();
  const xRobots = String(docMeta.xRobotsTag || '').toLowerCase();

  if (env === 'prod' && (robots.includes('noindex') || xRobots.includes('noindex'))) {
    issues.push({ code: 'PROD_NOINDEX', severity: 'P0', message: `Production page carries noindex (${robots || xRobots})` });
  }
  if (env === 'preview' && !robots.includes('noindex') && !xRobots.includes('noindex')) {
    issues.push({ code: 'PREVIEW_MISSING_NOINDEX', severity: 'P0', message: 'Preview page must carry noindex to prevent indexing' });
  }
  if (!docMeta.title || !String(docMeta.title).trim()) {
    issues.push({ code: 'MISSING_TITLE', severity: 'P0', message: 'Missing <title>' });
  }
  const visibleH1Count = Number(docMeta.visibleH1Count ?? (docMeta.h1 ? 1 : 0));
  if (visibleH1Count !== 1) {
    issues.push({ code: 'INVALID_H1_COUNT', severity: 'P1', message: `Expected exactly 1 visible <h1>, got ${visibleH1Count}` });
  }
  if (!docMeta.canonical) {
    issues.push({ code: 'MISSING_CANONICAL', severity: 'P1', message: 'Missing <link rel="canonical">' });
  } else if (env === 'prod') {
    let host = '';
    try {
      host = new URL(docMeta.canonical).hostname.toLowerCase();
    } catch {
      host = '';
    }
    if (/^(?:pre|dev|staging|test)[.-]|^localhost$|^127\.0\.0\.1$/i.test(host)) {
      issues.push({ code: 'NON_PROD_CANONICAL', severity: 'P0', message: `Production canonical points to non-prod host: ${docMeta.canonical}` });
    }
  }

  const hreflangs = Array.isArray(docMeta.hreflangs) ? docMeta.hreflangs : [];
  for (const item of hreflangs) {
    const lang = String(item.hreflang || '').toLowerCase();
    if (!VALID_LOCALES.has(lang)) {
      issues.push({ code: 'INVALID_HREFLANG', severity: 'P1', message: `Unexpected hreflang value "${item.hreflang}"` });
    }
    if (item.status && item.status >= 400) {
      issues.push({ code: 'HREFLANG_TARGET_ERROR', severity: 'P0', message: `hreflang "${item.hreflang}" target returned HTTP ${item.status}: ${item.href}` });
    }
  }

  if (typeof docMeta.htmlBytes === 'number' && docMeta.htmlBytes > maxHtmlBytes) {
    issues.push({
      code: 'HTML_SIZE_BUDGET_EXCEEDED',
      severity: 'P1',
      message: `HTML size ${Math.round(docMeta.htmlBytes / 1024)}KB exceeds ${Math.round(maxHtmlBytes / 1024)}KB SEO budget`,
    });
  }
  if (Number(docMeta.inlineBase64ImageBytes || 0) > 32 * 1024) {
    issues.push({
      code: 'LARGE_BASE64_INLINE_IMAGE',
      severity: 'P1',
      message: `Inline base64 images total ${Math.round(docMeta.inlineBase64ImageBytes / 1024)}KB (risk of HTML bloat)`,
    });
  }
  if (docMeta.unparsedTemplateToken) {
    issues.push({
      code: 'UNPARSED_TEMPLATE_TOKEN',
      severity: 'P0',
      message: `Unparsed template token leaked into rendered HTML: ${docMeta.unparsedTemplateToken}`,
    });
  }

  return { ok: issues.length === 0, issues };
}

export function median(values) {
  const nums = (values || []).filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : Number(((nums[mid - 1] + nums[mid]) / 2).toFixed(3));
}

/**
 * Audit redirect chain (301/302/404/loop/query preservation/locale preservation).
 * hops: [{ url, status, location? }, ...] ending with final response { url, status }.
 */
export function auditRedirectChain(
  hops,
  { expectQueryKeys = [], disallow302 = true, maxHops = 2, expectedLocalePrefix = null } = {},
) {
  const issues = [];
  if (!Array.isArray(hops) || hops.length === 0) {
    return { ok: false, issues: [{ code: 'EMPTY_CHAIN', severity: 'P0', message: 'Empty redirect chain' }] };
  }

  const seenUrls = new Set();
  const redirectHops = [];
  for (let i = 0; i < hops.length; i++) {
    const hop = hops[i];
    const normUrl = String(hop.url || '');
    if (seenUrls.has(normUrl)) {
      issues.push({ code: 'REDIRECT_LOOP', severity: 'P0', message: `Redirect loop detected at ${normUrl}` });
      break;
    }
    seenUrls.add(normUrl);
    if (hop.status >= 300 && hop.status < 400) {
      redirectHops.push(hop);
      if (disallow302 && hop.status === 302) {
        issues.push({
          code: 'TEMP_302_INSTEAD_OF_301',
          severity: 'P1',
          message: `Temporary 302 redirect used instead of permanent 301 at ${normUrl}`,
        });
      }
    }
  }

  if (redirectHops.length > maxHops) {
    issues.push({
      code: 'REDIRECT_CHAIN_TOO_LONG',
      severity: 'P1',
      message: `Redirect chain has ${redirectHops.length} hops (max allowed ${maxHops})`,
    });
  }

  const finalHop = hops[hops.length - 1];
  if (redirectHops.length > 0 && finalHop.status === 404) {
    issues.push({
      code: 'REDIRECT_301_TO_404',
      severity: 'P0',
      message: `Redirect chain ended in 404 (${hops[0].url} -> ${finalHop.url})`,
    });
  } else if (finalHop.status >= 500) {
    issues.push({
      code: 'FINAL_STATUS_5XX',
      severity: 'P0',
      message: `Final URL returned HTTP ${finalHop.status}: ${finalHop.url}`,
    });
  } else if (finalHop.status >= 300 && finalHop.status < 400) {
    issues.push({
      code: 'UNRESOLVED_REDIRECT',
      severity: 'P0',
      message: `Redirect chain did not resolve to 2xx (ended at HTTP ${finalHop.status}): ${finalHop.url}`,
    });
  } else if (finalHop.status >= 400) {
    issues.push({
      code: 'FINAL_STATUS_4XX',
      severity: 'P0',
      message: `Final URL returned HTTP ${finalHop.status}: ${finalHop.url}`,
    });
  }

  // Verify query param preservation (e.g. gclid / utm_source) across redirects
  if (expectQueryKeys.length > 0) {
    try {
      const finalUrlObj = new URL(finalHop.url);
      for (const k of expectQueryKeys) {
        if (!finalUrlObj.searchParams.has(k)) {
          issues.push({
            code: 'REDIRECT_DROPPED_QUERY_PARAM',
            severity: 'P1',
            message: `Redirect dropped query parameter "${k}" on final URL ${finalHop.url}`,
          });
        }
      }
    } catch {
      // ignore unparseable relative URL
    }
  }

  // Verify locale prefix did not drop or duplicate (/zh-cn/zh-cn)
  if (expectedLocalePrefix) {
    const cleanPrefix = `/${String(expectedLocalePrefix).replace(/^\/|\/$/g, '')}`;
    try {
      const p = new URL(finalHop.url).pathname;
      if (!(p === cleanPrefix || p.startsWith(`${cleanPrefix}/`))) {
        issues.push({
          code: 'REDIRECT_LOST_LOCALE_PREFIX',
          severity: 'P0',
          message: `Expected locale prefix "${cleanPrefix}" lost after redirect: ${finalHop.url}`,
        });
      }
      if (p.includes(`${cleanPrefix}${cleanPrefix}`)) {
        issues.push({
          code: 'DUPLICATE_LOCALE_PREFIX',
          severity: 'P0',
          message: `Duplicate locale prefix detected: ${finalHop.url}`,
        });
      }
    } catch {
      // ignore
    }
  }

  return {
    ok: issues.length === 0,
    hopCount: redirectHops.length,
    finalStatus: finalHop.status,
    finalUrl: finalHop.url,
    issues,
  };
}

/**
 * Classify 4 types of 404s + check broken/fake-200/oversize/lazy-hero images & CWV budgets.
 */
export function auditCwvAndMedia({
  lcpSamplesMs = [],
  ttfbSamplesMs = [],
  clsSamples = [],
  budgets = { lcpMs: 2500, ttfbMs: 800, cls: 0.1, maxImageBytes: 500 * 1024 },
  images = [],
  links = [],
  currentLocale = 'en',
} = {}) {
  const issues = [];
  const lcpMedian = median(lcpSamplesMs);
  const ttfbMedian = median(ttfbSamplesMs);
  const clsMedian = median(clsSamples);

  if (lcpMedian !== null && lcpMedian > budgets.lcpMs) {
    issues.push({ code: 'CWV_LCP_EXCEEDED', severity: 'P1', message: `LCP median ${lcpMedian}ms exceeds ${budgets.lcpMs}ms` });
  }
  if (ttfbMedian !== null && ttfbMedian > budgets.ttfbMs) {
    issues.push({ code: 'CWV_TTFB_EXCEEDED', severity: 'P1', message: `TTFB median ${ttfbMedian}ms exceeds ${budgets.ttfbMs}ms` });
  }
  if (clsMedian !== null && clsMedian > budgets.cls) {
    issues.push({ code: 'CWV_CLS_EXCEEDED', severity: 'P1', message: `CLS median ${clsMedian} exceeds ${budgets.cls}` });
  }

  for (const img of images) {
    if (img.isHero && String(img.loading || '').toLowerCase() === 'lazy') {
      issues.push({
        code: 'HERO_IMAGE_LAZY_LOADING',
        severity: 'P1',
        message: `Above-the-fold hero image mistakenly uses loading="lazy": ${img.src}`,
      });
    }
    if (img.httpStatus === 200 && Number(img.naturalWidth) === 0) {
      issues.push({
        code: 'FAKE_200_BROKEN_IMAGE',
        severity: 'P1',
        message: `Fake-200 broken image (HTTP 200 but naturalWidth=0): ${img.src}`,
      });
    } else if (img.httpStatus && img.httpStatus >= 400) {
      issues.push({
        code: 'BROKEN_IMAGE_HTTP_ERROR',
        severity: 'P1',
        message: `Image returned HTTP ${img.httpStatus}: ${img.src}`,
      });
    }
    if (typeof img.bytes === 'number' && img.bytes > budgets.maxImageBytes) {
      issues.push({
        code: 'OVERSIZE_IMAGE',
        severity: 'P2',
        message: `Oversize image (${Math.round(img.bytes / 1024)}KB > ${Math.round(budgets.maxImageBytes / 1024)}KB): ${img.src}`,
      });
    }
  }

  const fourOhFourBreakdown = {
    dead_internal_link: 0,
    unredirected_delisted: 0,
    broken_recommendation: 0,
    locale_mismatch_404: 0,
  };

  for (const link of links) {
    const href = String(link.href || '');
    if (link.status === 404) {
      let kind = 'dead_internal_link';
      if (link.context === 'recommendation') kind = 'broken_recommendation';
      else if (link.context === 'delisted') kind = 'unredirected_delisted';
      else if (currentLocale !== 'en' && !href.includes(`/${currentLocale}/`)) kind = 'locale_mismatch_404';
      fourOhFourBreakdown[kind] += 1;
      issues.push({
        code: `LINK_404_${kind.toUpperCase()}`,
        severity: kind === 'dead_internal_link' || kind === 'locale_mismatch_404' ? 'P0' : 'P1',
        category404: kind,
        message: `404 (${kind}): ${href}`,
      });
    } else if (href.includes('//') && !/^https?:\/\//i.test(href)) {
      issues.push({ code: 'MALFORMED_DOUBLE_SLASH_LINK', severity: 'P1', message: `Malformed double-slash link: ${href}` });
    } else if (currentLocale !== 'en' && link.internal && !link.skipLocaleCheck) {
      const prefix = `/${currentLocale}`;
      if (href.startsWith('/') && !href.startsWith(prefix)) {
        issues.push({
          code: 'LOCALE_PREFIX_MISSING',
          severity: 'P1',
          message: `Internal link on "${currentLocale}" page dropped locale prefix: ${href}`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    metrics: { lcpMedian, ttfbMedian, clsMedian },
    fourOhFourBreakdown,
    issues,
  };
}

/**
 * Deterministic UI layout crowding, text overlap, vertical crushing, horizontal overflow,
 * and fixed/sticky overlay occlusion checker (zero LLM).
 * Consumes bounding-box snapshots collected from page.evaluate() at target viewports (e.g. 1440/1250/1249/768/390/320).
 */
export function auditLayoutGeometry({
  viewportWidth = 1440,
  boxes = [],
  fixedOverlays = [],
  overlapTolerancePx = 4,
} = {}) {
  const issues = [];

  const isAncestor = (a, b) =>
    (a.path && b.path && (b.path.startsWith(`${a.path}>`) || a.path.startsWith(`${b.path}>`))) ||
    (a.id && b.parentId === a.id) ||
    (b.id && a.parentId === b.id);

  const intersect = (a, b) => {
    const ix = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const iy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return { ix, iy, area: ix > 0 && iy > 0 ? ix * iy : 0 };
  };

  for (const box of boxes) {
    if (!box || box.width <= 0 || box.height <= 0) continue;
    const label = box.label || box.selector || box.id || 'element';
    const fontSize = Number(box.fontSize || 14);
    const textLen = Number(box.textLength ?? String(box.text || '').trim().length);

    // 1. Horizontal overflow outside viewport (e.g. 320px/768px flex break)
    if (box.x + box.width > viewportWidth + 2) {
      issues.push({
        code: 'VIEWPORT_HORIZONTAL_OVERFLOW',
        severity: 'P1',
        element: label,
        message: `Element "${label}" overflows viewport (${Math.round(box.x + box.width)}px > ${viewportWidth}px)`,
      });
    }

    // 2. Container text/content overflow clipped (scrollWidth > clientWidth)
    if (typeof box.scrollWidth === 'number' && typeof box.clientWidth === 'number' && box.scrollWidth > box.clientWidth + 2) {
      issues.push({
        code: 'TEXT_OVERFLOW_CLIPPED',
        severity: 'P1',
        element: label,
        message: `Element "${label}" text/content overflows container (${box.scrollWidth}px > ${box.clientWidth}px)`,
      });
    }

    // 3. Vertical single-char text crushing (e.g. narrow table column squeezing Chinese/English text vertically)
    if (textLen >= 6 && box.width < Math.max(44, fontSize * 2.6) && box.height > fontSize * 4.2) {
      issues.push({
        code: 'TEXT_CROWDING_CRUSHED',
        severity: 'P1',
        element: label,
        message: `Element "${label}" appears vertically crushed (${Math.round(box.width)}x${Math.round(box.height)}px for ${textLen} chars)`,
      });
    }
  }

  // 4. Pairwise sibling/non-ancestor text or element overlap ("文案挤在一块/互相重叠")
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    if (!a || a.width <= 0 || a.height <= 0) continue;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      if (!b || b.width <= 0 || b.height <= 0) continue;
      if (isAncestor(a, b)) continue;
      const { ix, iy } = intersect(a, b);
      if (ix > overlapTolerancePx && iy > overlapTolerancePx) {
        issues.push({
          code: 'TEXT_OVERLAP',
          severity: 'P1',
          elements: [a.label || a.id, b.label || b.id],
          message: `Elements "${a.label || a.id}" and "${b.label || b.id}" overlap by ${Math.round(ix)}x${Math.round(iy)}px`,
        });
      }
    }
  }

  // 5. Fixed/sticky overlay occlusion (skip self/ancestor containment so sticky headers do not flag their own buttons)
  for (const ov of fixedOverlays) {
    if (!ov || ov.width <= 0 || ov.height <= 0) continue;
    for (const box of boxes) {
      if (!box || (!box.interactive && !box.criticalText)) continue;
      if ((ov.id && box.id && ov.id === box.id) || isAncestor(ov, box)) continue;
      const { ix, iy } = intersect(ov, box);
      if (ix > overlapTolerancePx && iy > overlapTolerancePx) {
        issues.push({
          code: 'FLOATING_OVERLAY_OCCLUSION',
          severity: box.interactive ? 'P0' : 'P1',
          overlay: ov.label || ov.id,
          target: box.label || box.id,
          message: `Fixed/sticky overlay "${ov.label || ov.id}" occludes "${box.label || box.id}" by ${Math.round(ix)}x${Math.round(iy)}px`,
        });
      }
    }
  }

  return { ok: issues.length === 0, viewportWidth, checkedBoxes: boxes.length, issues };
}
