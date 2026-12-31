import crypto from 'node:crypto';

export function sanitizeLocalPaths(text) {
  return String(text || '')
    .replace(/(?:file:\/\/)?\/(?:Users|home)\/[^/\s"'`<>|]+\//g, '~/')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`<>|]+\\/g, '~\\');
}

export function normalizeFailureMessage(message) {
  return String(message || '')
    .replace(/\x1b\[[0-9;]*m/g, '') // strip ANSI
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<UUID>')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<TS>')
    .replace(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+/gi, 'http://localhost:<PORT>')
    .replace(/\?[^\s"'`]+/g, '?<QUERY>')
    .replace(/:\d+:\d+/g, ':<LINE>:<COL>')
    .replace(/\d{4,}/g, '<NUM>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeErrorFingerprint({ title = '', message = '', errorCode = '' }) {
  const basis = errorCode ? `${errorCode}|${normalizeFailureMessage(message)}` : `${normalizeFailureMessage(message) || title}`;
  const hex = crypto.createHash('sha1').update(basis, 'utf8').digest('hex').slice(0, 8);
  return `fp_${hex}`;
}

/**
 * Deterministic initial triage suggestion (distinct from Healer final classification).
 * Note: generic page route 404 defaults to code_bug (not legacy_data) to avoid hiding real routing regressions.
 */
export function suggestFailureCategory({ message = '', errorCode = '' }) {
  const text = `${errorCode} ${message}`.toLowerCase();
  if (
    /dim_orphan_key|naturalwidth\s*===?\s*0|fake_200_broken_image|broken_image|broken_img|brokenimgs|裂图|图片无法加载|img(?:#[^(\s]+)?\([^)]*alt=[^)]*src=|oversize_image|broken_recommendation/.test(
      text,
    )
  ) {
    return 'legacy_data';
  }
  if (
    /page_horizontal_overflow|viewport_horizontal_overflow|action_occluded|action_clipped|text_overlap|text_crowding_crushed|missing_mobile_viewport_meta|modal_footer_clip|整页横向溢出|按钮\/操作.*超出视口|浮窗异常|390x844 异常|320x568 异常/.test(
      text,
    )
  ) {
    return 'layout_ui';
  }
  const isSecurityBoundary = /readonly_guard_blocked|blockedwrites|无鉴权|路径穿越|previewguard|\/(?:navigation-)?preview\//.test(text);
  const isDeadLink404 = /found\s+404\/5xx\s+links|404\s*死链|"status"\s*:\s*404|"\s*404\s+https?:\/\/|received\s+(?:http\s+)?404\b/.test(text);
  if (isDeadLink404) {
    return 'code_bug';
  }
  const isSoft404 =
    !isSecurityBoundary &&
    (/预期返回\s*http\s*404\b[^0-9]*实际返回\s*http\s*200\b/i.test(text) ||
      (/\bexpected\s*[:=]?\s*(?:http\s+)?404\b/i.test(text) && /\breceived\s*[:=]?\s*(?:http\s+)?200\b/i.test(text)));
  if (isSoft404 || /\b(?:noindex|lcp|ttfb|cls|hero_image_lazy|hreflang|canonical|html_size_budget)\b|loading="lazy"/.test(text)) {
    return 'seo_perf';
  }
  if (/timeout\s+(?:of\s+)?\d+ms\s+exceeded|strict mode violation|locator resolved to|waiting for locator/.test(text)) {
    return 'flaky_test';
  }
  return 'code_bug';
}

export function suggestSeverity({ severity, suggestedCategory, message = '' }) {
  if (severity && ['P0', 'P1', 'P2'].includes(severity)) return severity;
  const text = String(message).toLowerCase();
  if (
    /(?:http(?:\s+status)?\s*[:=]?\s*|status\s*[:=]?\s*|received\s+)(?:500|502|503)\b|\b50[023]\s+(?:internal|bad gateway|service unavailable)|404\s*死链|"status"\s*:\s*404|"\s*404\s+https?:\/\/|received\s+404|fatal|typeerror|referenceerror|noindex|redirect_301_to_404|redirect_loop|readonly_guard_blocked|unparsed_template/.test(
      text,
    )
  ) {
    return 'P0';
  }
  if (suggestedCategory === 'layout_ui' || suggestedCategory === 'legacy_data' || suggestedCategory === 'seo_perf') {
    return 'P1';
  }
  if (suggestedCategory === 'code_bug') return 'P0';
  return 'P2';
}

function normalizeAttachments(rawList) {
  const videos = [];
  const screenshots = [];
  const traces = [];
  for (const att of rawList || []) {
    if (!att || !att.path) continue;
    const ct = String(att.contentType || '').toLowerCase();
    const p = String(att.path);
    const name = String(att.name || '');
    if (ct.startsWith('video/') || /\.(?:webm|mp4)$/i.test(p)) {
      videos.push({ name: name || 'video', path: p, contentType: ct || 'video/webm' });
    } else if (ct.startsWith('image/') || /\.(?:png|jpe?g|webp)$/i.test(p)) {
      screenshots.push({ name: name || 'screenshot', path: p, contentType: ct || 'image/png' });
    } else if (name === 'trace' || /\.zip$/i.test(p)) {
      traces.push({ name: name || 'trace', path: p, contentType: ct || 'application/zip' });
    }
  }
  return { videos, screenshots, traces };
}

function normalizeTestStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'passed' || s === 'expected' || s === 'flaky') return 'passed';
  if (s === 'skipped' || s === 'pending') return 'skipped';
  return 'failed';
}

function normalizeAnnotations(testAnns, resultAnns) {
  const merged = [...(Array.isArray(testAnns) ? testAnns : []), ...(Array.isArray(resultAnns) ? resultAnns : [])];
  const seen = new Set();
  const out = [];
  for (const ann of merged) {
    if (!ann || typeof ann !== 'object') continue;
    const type = String(ann.type || '').trim();
    const description = String(ann.description ?? '').trim();
    if (!type && !description) continue;
    const key = `${type.toLowerCase()}|${description}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, description });
  }
  return out;
}

const QA_WARNING_TYPES = new Set(['qa-warning', 'qa-advisory']);

/**
 * Aggregate Playwright native non-blocking warning annotations (`qa-warning` / `qa-advisory`)
 * across all tests, deduplicating by (type, description) while preserving affected tests & URLs.
 */
export function extractQaWarnings(tests) {
  const map = new Map();
  for (const t of tests || []) {
    for (const ann of t.annotations || []) {
      const normType = String(ann?.type || '').trim().toLowerCase();
      if (!QA_WARNING_TYPES.has(normType)) continue;
      const desc = String(ann?.description || '').trim();
      if (!desc) continue;
      const key = `${normType}|${desc}`;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (t.title && !existing.tests.includes(t.title) && existing.tests.length < 10) {
          existing.tests.push(t.title);
        }
        if (t.file && !existing.files.includes(t.file) && existing.files.length < 5) {
          existing.files.push(t.file);
        }
        for (const u of t.urls || (t.url ? [t.url] : [])) {
          if (u && !existing.sampleUrls.includes(u) && existing.sampleUrls.length < 5) {
            existing.sampleUrls.push(u);
          }
        }
      } else {
        const urls = [...new Set([...(t.urls || []), ...(t.url ? [t.url] : [])])].slice(0, 5);
        map.set(key, {
          type: normType,
          description: desc.slice(0, 400),
          count: 1,
          tests: t.title ? [t.title] : [],
          files: t.file ? [t.file] : [],
          sampleUrls: urls,
        });
      }
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.description.localeCompare(b.description));
}

function extractStdoutLines(lastResult) {
  const chunks = [];
  for (const entry of lastResult?.stdout || []) {
    if (typeof entry === 'string') chunks.push(entry);
    else if (entry && typeof entry.text === 'string') chunks.push(entry.text);
  }
  return chunks
    .join('')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function cleanExtractedUrl(raw) {
  return String(raw || '')
    .trim()
    .replace(/[\\.,;'"`)\]}<>]+$/g, '');
}

function normalizeUrlForCompare(raw) {
  const cleaned = cleanExtractedUrl(raw);
  if (!cleaned) return '';
  try {
    const u = new URL(cleaned);
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin.toLowerCase()}${p}${u.search}`;
  } catch {
    return cleaned.replace(/\/+$/, '') || '/';
  }
}

function isBareOriginWithoutSlash(u) {
  return /^https?:\/\/[^/\s]+$/i.test(String(u || '').trim());
}

export function extractReproStepsAndUrls(lastResult, rawMessage = '', fallbackUrl = '') {
  const lines = extractStdoutLines(lastResult);
  const steps = [];
  const urls = [];
  const pushUrl = (u) => {
    const clean = cleanExtractedUrl(u);
    if (!clean) return;
    if ((clean === '/' || /^https?:\/\/|^\/[^\s"'`\\]+/i.test(clean)) && !urls.includes(clean) && urls.length < 8) {
      urls.push(clean);
    }
  };
  if (fallbackUrl) pushUrl(fallbackUrl);

  const pushStep = (st) => {
    if (!st || steps.length >= 12) return;
    const key = `${st.action}|${st.label || ''}|${st.target || ''}|${st.url || st.toUrl || ''}|${st.status || ''}|${st.detail || ''}`;
    if (steps.some((x) => `${x.action}|${x.label || ''}|${x.target || ''}|${x.url || x.toUrl || ''}|${x.status || ''}|${x.detail || ''}` === key)) {
      return;
    }
    steps.push(st);
  };

  // 1) Structured [QA_STEP] JSON lines emitted by qa-visual-hud.mjs
  const clickedNormalizedUrls = new Set();
  for (const line of lines) {
    const m = /^\[QA_STEP\]\s*(\{[\s\S]+\})$/.exec(line);
    if (!m) continue;
    try {
      const obj = JSON.parse(m[1]);
      if (obj.url) pushUrl(obj.url);
      if (obj.toUrl) pushUrl(obj.toUrl);
      if (obj.fromUrl) pushUrl(obj.fromUrl);
      const step = {
        action: String(obj.action || 'step').slice(0, 24),
        label: obj.label ? String(obj.label).slice(0, 80) : undefined,
        target: obj.target ? cleanExtractedUrl(obj.target).slice(0, 160) : undefined,
        fromUrl: obj.fromUrl ? cleanExtractedUrl(obj.fromUrl).slice(0, 200) : undefined,
        toUrl: obj.toUrl ? cleanExtractedUrl(obj.toUrl).slice(0, 200) : undefined,
        url: obj.url ? cleanExtractedUrl(obj.url).slice(0, 200) : undefined,
        status: typeof obj.status === 'number' ? obj.status : undefined,
        detail: obj.detail ? String(obj.detail).slice(0, 180) : undefined,
      };
      if (step.action === 'click') {
        const normTo = normalizeUrlForCompare(step.toUrl || step.target || step.url);
        if (normTo) clickedNormalizedUrls.add(normTo);
        if (step.target) {
          const baseOrigin = (() => {
            try {
              return new URL(step.fromUrl || step.toUrl || '').origin;
            } catch {
              return '';
            }
          })();
          const resolvedTarget = step.target.startsWith('http')
            ? step.target
            : baseOrigin && step.target.startsWith('/')
              ? `${baseOrigin}${step.target}`
              : step.target;
          const normTarget = normalizeUrlForCompare(resolvedTarget);
          if (normTarget) clickedNormalizedUrls.add(normTarget);
        }
      }
      pushStep(step);
    } catch {
      // ignore malformed JSON
    }
  }

  // 2) Structured diagnostic fallback parsers (skip already-captured click URLs to avoid duplicates)
  for (const line of lines) {
    // 404 list with exact clicked anchor text & area
    const m404 = /^\[[^\]]*404 LIST\]\s*(\[[\s\S]+\])$/i.exec(line);
    if (m404) {
      try {
        const arr = JSON.parse(m404[1]);
        for (const item of arr.slice(0, 3)) {
          const itemUrl = cleanExtractedUrl(item?.url);
          if (itemUrl) pushUrl(itemUrl);
          const normItem = normalizeUrlForCompare(itemUrl);
          if (normItem && clickedNormalizedUrls.has(normItem)) continue;
          pushStep({
            action: 'click',
            label: item?.text ? `${item.text}${item.area ? ` (${item.area})` : ''}` : itemUrl,
            target: itemUrl,
            toUrl: itemUrl,
            status: Number(item?.status || 404),
            detail: `扫描并点击该入口返回 HTTP ${item?.status || 404}`,
          });
        }
      } catch {
        // ignore
      }
      continue;
    }

    // Repro / live click log
    const mClick = /^\[[^\]]*CLICK[^\]]*\]\s*clicked=(true|false)\s+status=(\d+)\s+url=(\S+)/i.exec(line);
    if (mClick) {
      const cUrl = cleanExtractedUrl(mClick[3]);
      pushUrl(cUrl);
      const normC = normalizeUrlForCompare(cUrl);
      if (normC && clickedNormalizedUrls.has(normC)) continue;
      pushStep({
        action: 'click',
        toUrl: cUrl,
        status: Number(mClick[2]),
        detail: mClick[1] === 'true' ? '浏览器内真实点击该链接跳转' : '直接访问目标链接',
      });
      continue;
    }

    // Blog / PDP / Floating / Mobile route diagnostics
    const mUrl = /\burl=(https?:\/\/[^\s"'`\\}]+)/i.exec(line);
    if (mUrl) {
      const u = cleanExtractedUrl(mUrl[1]);
      pushUrl(u);
      pushStep({ action: 'goto', url: u, detail: line.slice(0, 140) });
      continue;
    }

    const mFloat = /^\[FLOAT\s+([^\]]+)\]\s*(.+)$/i.exec(line);
    if (mFloat) {
      pushUrl(mFloat[1]);
      pushStep({ action: 'viewport', url: mFloat[1], detail: `非全屏缩窗检查: ${mFloat[2].slice(0, 140)}` });
      continue;
    }

    const mMob = /^\[MOBILE\s+(\d+x\d+)\s+([^\]]+)\]\s*(.+)$/i.exec(line);
    if (mMob) {
      pushUrl(mMob[2]);
      pushStep({ action: 'viewport', url: mMob[2], detail: `移动端 ${mMob[1]}: ${mMob[3].slice(0, 120)}` });
      continue;
    }

    const mPageFail = /^\[PAGE-[^\]]+\s+FAILURES\]\s*(\[[\s\S]+\])$/i.exec(line);
    if (mPageFail) {
      try {
        const arr = JSON.parse(mPageFail[1]);
        for (const item of arr.slice(0, 3)) {
          const rm = /^(\/\S*)\s*->\s*(.+)$/.exec(String(item || ''));
          if (rm) {
            pushUrl(rm[1]);
            pushStep({ action: 'check', url: rm[1], detail: rm[2] });
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // 3) Extract URLs and clicked/occluded element details from assertion error message if still sparse
  const msg = String(rawMessage || '');
  const msgUrls = msg.match(/https?:\/\/[^\s"'`)\]}\\]+/g) || [];
  for (const u of msgUrls) pushUrl(u);
  const relPathMatches = msg.match(/(?:^|[\s"'`（(])(\/[a-z0-9][a-z0-9/_-]{2,}\/)/gi) || [];
  for (const raw of relPathMatches) {
    const clean = raw.replace(/^[\s"'`（(]+/, '');
    if (!/^\/Users\//.test(clean)) pushUrl(clean);
  }
  const elemMatch = /"element"\s*:\s*"([^"]+)"/.exec(msg);
  if (elemMatch) {
    pushStep({
      action: 'assert',
      label: elemMatch[1],
      url: urls[0],
      detail: `异常元素「${elemMatch[1]}」`,
    });
  }

  // 4) Fallback to Playwright native result.steps (if present and no custom steps recorded)
  if (steps.length === 0 && Array.isArray(lastResult?.steps)) {
    for (const s of lastResult.steps.slice(0, 8)) {
      const title = String(s?.title || '').trim();
      if (!title || /^(?:Before|After) Hooks$/i.test(title)) continue;
      pushStep({ action: 'step', detail: title.slice(0, 140) });
    }
  }

  // 5) Merge adjacent goto(url=X) emitted by response listener right before click(toUrl=X)
  //    (also tolerates 301->404 redirect chains by keeping the highest-severity status)
  const mergedSteps = [];
  for (let i = 0; i < steps.length; i++) {
    const cur = steps[i];
    if (cur.action === 'goto') {
      const curNorm = normalizeUrlForCompare(cur.url);
      let nextClickIdx = -1;
      for (let j = i + 1; j < Math.min(steps.length, i + 4); j++) {
        if (steps[j].action === 'goto') continue;
        if (steps[j].action !== 'click') break;
        const clickToNorm = normalizeUrlForCompare(steps[j].toUrl);
        const clickTargetPath = String(steps[j].target || '').replace(/\/+$/, '');
        const curPath = (() => {
          try {
            return new URL(cur.url).pathname.replace(/\/+$/, '');
          } catch {
            return '';
          }
        })();
        if ((curNorm && clickToNorm && curNorm === clickToNorm) || (clickTargetPath && curPath && clickTargetPath === curPath)) {
          nextClickIdx = j;
          break;
        }
      }
      if (nextClickIdx !== -1) {
        const clickStep = steps[nextClickIdx];
        const sA = typeof cur.status === 'number' ? cur.status : 0;
        const sB = typeof clickStep.status === 'number' ? clickStep.status : 0;
        if (sA >= 400 && sB < 400) clickStep.status = sA;
        else if (!sB && sA > 0) clickStep.status = sA;
        continue;
      }
    }
    mergedSteps.push(cur);
  }

  // 6) Drop bare origin without trailing slash (e.g. "https://www.lily-bearing.com") ONLY when a
  //    more specific same-origin URL exists, and drop relative paths duplicated by an absolute URL;
  //    NEVER strip real root URL "https://www.lily-bearing.com/".
  const absPathSet = new Set();
  for (const u of urls) {
    if (/^https?:\/\//i.test(u)) {
      try {
        const p = new URL(u).pathname.replace(/\/+$/, '') || '/';
        absPathSet.add(p);
      } catch {
        // ignore
      }
    }
  }
  const cleanedUrls = urls
    .filter((u) => {
      if (isBareOriginWithoutSlash(u)) {
        const prefix = `${u.toLowerCase()}/`;
        return !urls.some((other) => other !== u && other.toLowerCase().startsWith(prefix));
      }
      if (u.startsWith('/')) {
        const normRel = u.replace(/\/+$/, '') || '/';
        if (absPathSet.has(normRel)) return false;
      }
      return true;
    })
    .slice(0, 6);

  return { reproSteps: mergedSteps, extractedUrls: cleanedUrls };
}

export function extractPlaywrightResults(pwJson) {
  const tests = [];
  function walkSuite(suite, prefix = []) {
    const titlePath = suite.title ? [...prefix, suite.title] : prefix;
    for (const spec of suite.specs || []) {
      const fullTitle = [...titlePath, spec.title].filter(Boolean).join(' › ');
      for (const t of spec.tests || []) {
        const lastResult = (t.results || [])[Math.max(0, (t.results || []).length - 1)] || {};
        const rawStatus = lastResult.status || t.status || (spec.ok ? 'passed' : 'failed');
        const status = normalizeTestStatus(rawStatus);
        const errObj = lastResult.error || (lastResult.errors || [])[0] || null;
        const media = normalizeAttachments(lastResult.attachments || t.attachments);
        const cleanMessage = String(errObj?.message || '').replace(/\u001b\[[0-9;]*m/g, '');
        const { reproSteps, extractedUrls } = extractReproStepsAndUrls(
          lastResult,
          cleanMessage,
          lastResult.url || t.url || '',
        );
        tests.push({
          title: fullTitle,
          file: spec.file || suite.file || '',
          status,
          flaky: String(rawStatus || '').toLowerCase() === 'flaky',
          durationMs: lastResult.duration || 0,
          url: lastResult.url || t.url || extractedUrls[0] || '',
          urls: extractedUrls,
          reproSteps,
          annotations: normalizeAnnotations(t.annotations, lastResult.annotations),
          errorCode: errObj?.code || '',
          message: cleanMessage,
          stack: String(errObj?.stack || '').replace(/\u001b\[[0-9;]*m/g, ''),
          severity: t.severity || null,
          videos: media.videos,
          screenshots: media.screenshots,
          traces: media.traces,
        });
      }
    }
    for (const child of suite.suites || []) {
      walkSuite(child, titlePath);
    }
  }

  if (Array.isArray(pwJson?.suites)) {
    for (const s of pwJson.suites) walkSuite(s, []);
  } else if (Array.isArray(pwJson?.tests)) {
    for (const t of pwJson.tests) {
      const media = normalizeAttachments(t.attachments);
      const rawStatus = t.status || 'failed';
      tests.push({
        title: t.title || 'Unnamed test',
        file: t.file || '',
        status: normalizeTestStatus(rawStatus),
        flaky: String(rawStatus).toLowerCase() === 'flaky',
        durationMs: t.durationMs || 0,
        url: t.url || '',
        urls: Array.isArray(t.urls) ? t.urls : t.url ? [t.url] : [],
        reproSteps: Array.isArray(t.reproSteps) ? t.reproSteps : [],
        annotations: normalizeAnnotations(t.annotations, t.result?.annotations),
        errorCode: t.errorCode || '',
        message: t.message || '',
        stack: t.stack || '',
        severity: t.severity || null,
        videos: media.videos,
        screenshots: media.screenshots,
        traces: media.traces,
      });
    }
  }
  return tests;
}

export function aggregateFailuresByFingerprint(tests) {
  const failed = tests.filter((t) => ['failed', 'timedOut', 'interrupted'].includes(t.status));
  const map = new Map();

  for (const t of failed) {
    const fp = computeErrorFingerprint({ title: t.title, message: t.message, errorCode: t.errorCode });
    const existing = map.get(fp);
    if (existing) {
      existing.count += 1;
      for (const u of t.urls || (t.url ? [t.url] : [])) {
        if (u && !existing.sampleUrls.includes(u) && existing.sampleUrls.length < 5) {
          existing.sampleUrls.push(u);
        }
      }
      if (existing.reproSteps.length === 0 && (t.reproSteps || []).length > 0) {
        existing.reproSteps = [...t.reproSteps].slice(0, 12);
      }
      if (existing.tests.length < 10) {
        existing.tests.push(t.title);
      }
      for (const v of t.videos || []) {
        if (existing.videos.length < 3 && !existing.videos.some((x) => x.path === v.path)) existing.videos.push(v);
      }
      for (const s of t.screenshots || []) {
        if (existing.screenshots.length < 3 && !existing.screenshots.some((x) => x.path === s.path)) existing.screenshots.push(s);
      }
      for (const tr of t.traces || []) {
        if (existing.traces.length < 2 && !existing.traces.some((x) => x.path === tr.path)) existing.traces.push(tr);
      }
    } else {
      const suggestedCategory = suggestFailureCategory({ message: t.message, errorCode: t.errorCode });
      const severity = suggestSeverity({ severity: t.severity, suggestedCategory, message: t.message });
      const initialUrls = [...new Set([...(t.urls || []), ...(t.url ? [t.url] : [])])].slice(0, 5);
      map.set(fp, {
        fingerprint: fp,
        severity,
        suggestedCategory,
        count: 1,
        title: t.title,
        normalizedMessage: sanitizeLocalPaths(normalizeFailureMessage(t.message || t.title)),
        message: sanitizeLocalPaths(String(t.message || '')).slice(0, 600),
        stackExcerpt: sanitizeLocalPaths(String(t.stack || '')).slice(0, 400),
        sampleUrls: initialUrls,
        reproSteps: [...(t.reproSteps || [])].slice(0, 12),
        tests: [t.title],
        file: sanitizeLocalPaths(t.file),
        videos: [...(t.videos || [])].slice(0, 3),
        screenshots: [...(t.screenshots || [])].slice(0, 3),
        traces: [...(t.traces || [])].slice(0, 2),
      });
    }
  }

  const severityOrder = { P0: 0, P1: 1, P2: 2 };
  const groups = [...map.values()].sort(
    (a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9) || b.count - a.count,
  );
  return { rawFailureCount: failed.length, uniqueFingerprintCount: groups.length, fingerprints: groups };
}
