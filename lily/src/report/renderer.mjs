import { CJK_FONT_STACK, escapeXml } from '../mindmap/svg.mjs';

function safeJsonEmbed(obj) {
  return JSON.stringify(obj, null, 2)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

const CATEGORY_LABELS = {
  code_bug: '代码缺陷（初判）',
  layout_ui: '布局/视觉异常（初判）',
  legacy_data: '存量数据/媒体（初判）',
  seo_perf: 'SEO / 性能（初判）',
  flaky_test: '超时/脆弱用例（初判）',
  legit_ui_change: '合法改版（需核验）',
};

const STATUS_LABELS = {
  passed: '通过',
  failed: '失败',
  skipped: '跳过',
};

function stripAnsi(s) {
  return String(s || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
}

/**
 * Strip Playwright file-path prefixes (e.g. `suites/.../foo.spec.ts › `) and
 * trailing runner tags (e.g. `@core @smoke`) so human readers see pure test case titles.
 * Raw titles & file paths remain untouched inside `#qa-report-data` for AI/engineering tools.
 */
export function formatHumanTitle(rawTitle) {
  const s = String(rawTitle || '').trim();
  if (!s) return '';
  const parts = s.split(/\s*›\s*/);
  while (parts.length > 1 && /\.(?:spec|test)\.[cm]?[jt]sx?$/i.test(parts[0].trim())) {
    parts.shift();
  }
  return parts
    .join(' › ')
    .replace(/(?:\s+@[a-z0-9_-]+)+$/i, '')
    .trim();
}

function extractFirstCleanLine(raw) {
  const cleaned = stripAnsi(raw);
  if (!cleaned) return '';
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (/^(?:expect\(received\)|[-+]\s*(?:Expected|Received)|Expected:|Received:|Call Log:)/i.test(line)) {
      continue;
    }
    const noErrPrefix = line.replace(/^Error:\s*/i, '').trim();
    if (noErrPrefix) return noErrPrefix;
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Pure deterministic 0-LLM diagnosis extractor: turns raw Playwright errors + reproSteps
 * into plain-text `{ summary, impact, suggestion }` that humans understand in 3 seconds.
 * Always prioritizes `fp.message` over `reproSteps` so secondary logs never mask the real failure.
 */
export function formatHumanDiagnosis(fp) {
  const raw = stripAnsi(fp?.message || '');
  const src = raw || stripAnsi(fp?.normalizedMessage || '');
  const steps = Array.isArray(fp?.reproSteps) ? fp.reproSteps : [];
  const sampleUrl = (fp?.sampleUrls || [])[0] || '';
  const lower = src.toLowerCase();

  if (!src) {
    return {
      summary: '用例执行失败（未捕获到具体报错文本）',
      impact: '该检查项未通过自动化验收，可能存在线上异常或环境抖动',
      suggestion: '请回看下方录屏并展开「研发排查信息」查看堆栈详情',
    };
  }

  // 1) Explicit dirty text / template leak (must NOT be masked by broken_img step)
  if (/unparsed_template|invalid date|\bnan\b|存在脏字|未解析模板/.test(lower)) {
    const first = extractFirstCleanLine(src);
    return {
      summary: `页面渲染出现异常脏数据或未解析模板变量（${first.slice(0, 120)}）`,
      impact: '访客会直接看到 {{变量}}、NaN 或 Invalid Date，严重影响页面可用性与信任度',
      suggestion: '检查模板变量绑定与接口空值兜底逻辑，核对下方录屏定位具体区块',
    };
  }

  // 2) Server 5xx (strict HTTP status context so SKU/image filenames like 502 never false-trigger)
  const m5xx =
    /(?:(?:http(?:\s+status)?|status|received|实际返回\s*http)\s*[:=]?\s*|"\s*)(50[0234])\b(?:\s+https?:\/\/|\s+(?:internal|bad gateway|service unavailable|gateway timeout)|(?![^\n]*预期返回))/i.exec(
      src,
    );
  if (m5xx && !/less than 500|must not 500|不\s*500/i.test(src)) {
    const url = (src.match(/https?:\/\/[^\s"'`\\})，。！？）]+/) || [])[0] || sampleUrl;
    return {
      summary: `接口或页面返回服务端错误 HTTP ${m5xx[1]}${url ? `（${url}）` : ''}`,
      impact: '页面或核心接口直接报错，用户无法正常浏览或查询',
      suggestion: '查看服务端/网关错误日志与 Sentry 报错定位 5xx 根因',
    };
  }

  // 3) Security / auth / preview boundary failure (explicit security context only)
  if (/readonly_guard_blocked|blockedwrites|无鉴权|路径穿越|previewguard|\/(?:navigation-)?preview\//i.test(src)) {
    const first = extractFirstCleanLine(src);
    return {
      summary: `安全/只读边界未按预期拦截：${first.slice(0, 160)}`,
      impact: '未授权草稿、内部预览或写接口存在越权/污染风险',
      suggestion: '立即核查网关鉴权中间件或只读守卫规则',
    };
  }

  // 4) Soft 404 (expected 404, received 200)
  const mSoftCn = /(https?:\/\/[^\s，。！？）]+)\s*预期返回\s*HTTP\s*404\b[^0-9]*实际返回\s*HTTP\s*200\b/i.exec(src);
  const isSoft404 =
    Boolean(mSoftCn) ||
    (/\bexpected\s*[:=]?\s*(?:http\s+)?404\b/i.test(lower) && /\breceived\s*[:=]?\s*(?:http\s+)?200\b/i.test(lower));
  if (isSoft404) {
    const targetUrl = mSoftCn?.[1] || sampleUrl || (src.match(/https?:\/\/[^\s"'`\\})，。！？）]+/) || [])[0] || '目标路径';
    return {
      summary: `不存在的路径 ${targetUrl} 实际返回 HTTP 200（预期应为 HTTP 404）`,
      impact: '属于典型 SEO 软 404，搜索引擎容易收录大量 0 内容空壳页并拉低站点质量分',
      suggestion: '校验目标不存在时返回真实 HTTP 404；若为合法空列表页，至少补充 robots noindex',
    };
  }

  // 5) Explicit HTTP boundary mismatch (e.g. assertPageHttpBoundary message)
  const mHttpCn = /(https?:\/\/[^\s，。！？）]+)\s*预期返回\s*HTTP\s*([^\s，,]+)[，,]\s*实际返回\s*HTTP\s*(\d+)/i.exec(src);
  if (mHttpCn) {
    return {
      summary: `访问 ${mHttpCn[1]} 实际返回 HTTP ${mHttpCn[3]}（预期 HTTP ${mHttpCn[2]}）`,
      impact: '页面状态码与路由规范不符，可能导致访客打不开页面或跳转异常',
      suggestion: '核查对应路由控制器、Nginx 转发规则或上游服务响应',
    };
  }

  // 6) Broken images (supports both img#id(...) and img(alt=..., src=...) without id)
  const isBrokenImg =
    /dim_orphan_key|naturalwidth\s*===?\s*0|fake_200_broken_image|broken_image|broken_img|brokenimgs|裂图|图片无法加载|img(?:#[^(\s]+)?\([^)]*alt=[^)]*src=/i.test(
      lower,
    );
  if (isBrokenImg) {
    const imgMatches = [...src.matchAll(/img(?:#([^\s(]+))?\(([^)]+)\)/gi)];
    const countMatch = /发现\s*(\d+)\s*张裂图|brokenImgs\((\d+)\)/i.exec(src);
    const imgCount = countMatch ? Number(countMatch[1] || countMatch[2]) : Math.max(1, imgMatches.length);
    const firstMatch = imgMatches[0];
    const brokenStep = steps.find((s) => s.action === 'broken_img');
    const imgTag = firstMatch ? (firstMatch[1] ? `img#${firstMatch[1]}` : 'img') : '';
    const srcMatch = /(?:data-src|src)=\\?"([^"\\]+)\\?"/i.exec(firstMatch?.[2] || brokenStep?.detail || src);
    const imgUrlHint = srcMatch?.[1] ? `，图床地址 ${srcMatch[1]}` : '';
    const pageHint = sampleUrl ? `页面 ${sampleUrl} ` : '页面';
    return {
      summary: `${pageHint}发现 ${imgCount} 张图片无法加载${imgTag ? `（${imgTag}${imgUrlHint}）` : imgUrlHint ? `（${imgUrlHint.slice(1)}）` : ''}`,
      impact: '页面出现破图占位图标，影响视觉专业度与客户信任感',
      suggestion: '检查图片 src / 懒加载（data-src）切换逻辑，并确认对应图床文件可正常访问',
    };
  }

  // 7) 404 dead links (supports object diff {status:404, text, url}, string array "404 https://...", or click step)
  const isDeadLink =
    /found\s+404\/5xx\s+links|404\s*死链|"status"\s*:\s*404|"404\s+https?:\/\/|received\s+(?:http\s+)?404\b/i.test(src) ||
    steps.some((s) => s.action === 'click' && s.status === 404);
  if (isDeadLink) {
    const click404 = steps.find((s) => s.action === 'click' && s.status === 404);
    const objUrl = /"url"\s*:\s*"([^"]+)"/.exec(src)?.[1];
    const objText = /"text"\s*:\s*"([^"]+)"/.exec(src)?.[1];
    const str404Matches = [...src.matchAll(/"(404|4\d\d|5\d\d)\s+(https?:\/\/[^"]+)"/g)];
    const deadUrl = click404?.toUrl || objUrl || str404Matches[0]?.[2] || sampleUrl || '';
    const deadText = click404?.label || objText || '';
    const totalDead = Math.max(1, str404Matches.length, (src.match(/"status"\s*:\s*4\d\d/g) || []).length);
    const extraNote = totalDead > 1 ? `（共发现 ${totalDead} 条失效链接）` : '';
    return {
      summary: deadText
        ? `页面存在死链：点击「${deadText}」跳转 ${deadUrl} 返回 HTTP 404${extraNote}`
        : `页面存在失效链接：访问 ${deadUrl || '目标页面'} 返回 HTTP 404${extraNote}`,
      impact: '访客点击页面入口直接落入 404 报错页，中断浏览与选型流程',
      suggestion: '核对入口链接拼写，修正指向或补建对应语种的目标页面',
    };
  }

  // 8) Responsive layout overflow / clipping / occlusion
  const isLayout =
    fp?.suggestedCategory === 'layout_ui' ||
    /page_horizontal_overflow|viewport_horizontal_overflow|action_occluded|action_clipped|text_overlap|missing_mobile_viewport_meta|整页横向溢出|按钮\/操作.*超出视口/i.test(
      lower,
    );
  if (isLayout) {
    const layoutStep = steps.find((s) => s.action === 'layout_issue');
    const detailText =
      layoutStep?.detail ||
      (/(整页横向溢出[^\n]+|移动端缺少[^\n]+|按钮\/操作[^\n]+)/.exec(src)?.[1] || extractFirstCleanLine(src));
    return {
      summary: `响应式布局异常：${detailText.slice(0, 180)}`,
      impact: '在当前视口（非全屏浮窗或手机屏）下会出现横向滚动条、内容裁切或按钮遮挡',
      suggestion: '排查触发元素的固定宽度或绝对定位样式，补充响应式断点适配并对照录屏红框复核',
    };
  }

  // 9) Timeout / rate limit / locator wait
  const mTestTimeout = /Test timeout of (\d+)ms exceeded/i.exec(src);
  if (mTestTimeout) {
    const ms = Number(mTestTimeout[1]);
    return {
      summary: `执行超时：等待页面或交互响应超过 ${Math.round(ms / 1000)} 秒（${ms}ms）`,
      impact: '页面响应过慢、触发接口限流，或页面改版导致交互控件未能如期出现',
      suggestion: '回看下方录屏确认是线上慢/限流问题，还是页面 DOM 改版需要同步更新用例',
    };
  }
  const mLocTimeout = /Timeout (\d+)ms exceeded/i.exec(src);
  if (mLocTimeout) {
    const ms = Number(mLocTimeout[1]);
    const isWaitPredicate = /waiting on the predicate/i.test(src);
    return {
      summary: isWaitPredicate
        ? `页面异步内容等待超时：超过 ${Math.round(ms / 1000)} 秒（${ms}ms）未加载出预期结果`
        : `页面交互等待超时：目标元素在 ${Math.round(ms / 1000)} 秒（${ms}ms）内未出现或未响应`,
      impact: '可能由线上搜索/接口限流、加载过慢或页面改版导致结果未渲染',
      suggestion: '回看下方录屏与截图确认页面实际状态，排查接口耗时或更新定位器',
    };
  }

  // 10) Clean fallback: strip expect(received) diff noise
  const firstLine = extractFirstCleanLine(src);
  return {
    summary: firstLine.length > 180 ? `${firstLine.slice(0, 180)}…` : firstLine,
    impact: '该业务验收规则未通过，页面实际状态与预期契约不一致',
    suggestion: '查看下方复现步骤、录屏，或展开「研发排查信息」核对原始断言与堆栈',
  };
}

/**
 * Single-line human-readable error summary for the execution ledger table.
 */
export function formatShortError(rawMessage, steps = [], suggestedCategory = '', sampleUrls = []) {
  const clean = stripAnsi(rawMessage);
  if (!clean) return '';
  const diag = formatHumanDiagnosis({
    message: clean,
    reproSteps: steps,
    suggestedCategory,
    sampleUrls: Array.isArray(sampleUrls) ? sampleUrls : [],
  });
  return diag.summary.length > 140 ? `${diag.summary.slice(0, 140)}…` : diag.summary;
}

/**
 * Backwards-compatible helper returning the headline summary string.
 */
export function formatHumanError(fp) {
  return formatHumanDiagnosis(fp).summary;
}

function safeNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function safeExternalUrl(raw) {
  if (!raw) return null;
  try {
    const u = new URL(String(raw).trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
  } catch {
    return null;
  }
  return null;
}

function safeRelativeMediaPath(raw) {
  const s = String(raw || '').trim();
  if (!s || s.includes('..') || s.includes(':') || s.startsWith('//') || s.startsWith('/')) return null;
  if (/^(?:media\/[a-zA-Z0-9._/-]+|mindmap\.(?:html|svg|png))$/.test(s)) return s;
  return null;
}

function renderVideoElement(v) {
  const remoteSrc = safeExternalUrl(v?.remoteUrl);
  const localSrc = safeRelativeMediaPath(v?.relPath);
  if (!remoteSrc && !localSrc) return '';
  const sources = [];
  if (remoteSrc) sources.push(`<source src="${escapeXml(remoteSrc)}" type="${escapeXml(v.contentType || 'video/mp4')}">`);
  if (localSrc) sources.push(`<source src="${escapeXml(localSrc)}" type="${escapeXml(v.contentType || 'video/mp4')}">`);
  return `<video controls playsinline preload="metadata">${sources.join('')}</video>`;
}

function formatDuration(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1000) return `${Math.round(n)}ms`;
  if (n < 60_000) return `${(n / 1000).toFixed(1)}s`;
  const m = Math.floor(n / 60_000);
  const s = Math.round((n % 60_000) / 1000);
  return `${m}m ${s}s`;
}

function formatTimeShort(iso) {
  if (!iso) return '—';
  return String(iso).replace('T', ' ').slice(0, 19);
}

const STEP_ACTION_LABELS = {
  goto: '打开页面',
  scroll: '滚屏巡检',
  click: '点击链接',
  act: '交互验证',
  viewport: '视口检测',
  layout_issue: '布局异常',
  broken_img: '裂图定位',
  check: '页面巡检',
  assert: '异常定位',
  step: '操作步骤',
};

function formatStepPlain(st, idx) {
  const act = STEP_ACTION_LABELS[st.action] || st.action || '步骤';
  const parts = [`${idx + 1}. [${act}]`];
  if (st.label) parts.push(`「${st.label}」`);
  if (st.target && st.target !== st.toUrl) parts.push(`目标 \`${st.target}\``);
  if (st.toUrl) parts.push(`→ ${st.toUrl}`);
  else if (st.url) parts.push(st.url);
  if (typeof st.status === 'number' && st.status > 0) parts.push(`(HTTP ${st.status})`);
  if (st.detail) parts.push(`— ${st.detail}`);
  return parts.join(' ');
}

function renderReproStepsHtml(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return '';
  const items = steps
    .map((st, idx) => {
      const actLabel = STEP_ACTION_LABELS[st.action] || st.action || '步骤';
      const isErrStatus = typeof st.status === 'number' && st.status >= 400;
      const statusHtml =
        typeof st.status === 'number' && st.status > 0
          ? `<span class="step-status ${isErrStatus ? 'err' : 'ok'}">HTTP ${safeNum(st.status)}</span>`
          : '';
      const labelHtml = st.label ? `<strong class="step-label">「${escapeXml(st.label)}」</strong>` : '';
      const targetHtml = st.target && st.target !== st.toUrl ? `<code class="step-code">${escapeXml(st.target)}</code>` : '';
      const routeVal = st.toUrl || st.url || '';
      const routeHtml = routeVal ? `<code class="step-code">${escapeXml(routeVal)}</code>` : '';
      const detailHtml = st.detail ? `<span class="step-detail">${escapeXml(st.detail)}</span>` : '';
      return `<li><span class="step-num">${idx + 1}</span><span class="step-act step-act-${escapeXml(st.action || 'step')}">${escapeXml(actLabel)}</span><div class="step-body">${labelHtml}${targetHtml}${routeHtml}${statusHtml}${detailHtml}</div></li>`;
    })
    .join('');
  return `<div class="repro-box"><div class="repro-head">🧭 复现步骤与操作轨迹（含点击文案与目标路由）</div><ol class="repro-list">${items}</ol></div>`;
}

export function buildBugReportMarkdown(fp, meta) {
  const humanTitle = formatHumanTitle(fp.title) || fp.title;
  const diag = formatHumanDiagnosis(fp);
  const rawMsg = stripAnsi(fp.message || fp.normalizedMessage || '');
  const lines = [
    `### [${fp.severity}] ${humanTitle}`,
    '',
    `- **一句话结论**：${diag.summary}`,
    `- **业务影响**：${diag.impact}`,
    `- **处理建议**：${diag.suggestion}`,
    `- **应用 / 环境**：\`${meta.app}\` / \`${meta.env}\`（分支 \`${meta.branch}\`，Commit \`${meta.commit}\`）`,
    `- **错误指纹**：\`${fp.fingerprint}\`（命中 ${fp.count} 次 · ${CATEGORY_LABELS[fp.suggestedCategory] || fp.suggestedCategory}）`,
  ];
  if (fp.file) lines.push(`- **用例文件**：\`${fp.file}\``);
  if (fp.sampleUrls && fp.sampleUrls.length > 0) {
    lines.push(`- **影响页面**：${fp.sampleUrls.slice(0, 3).join(' , ')}`);
  }
  const videos = fp.videos || [];
  if (videos.length > 0) {
    for (const v of videos) {
      if (v.remoteUrl) {
        const expNote = v.remoteExpiresAt ? `（有效期至 ${String(v.remoteExpiresAt).slice(0, 10)}）` : '';
        lines.push(`- **🎬 录屏回放**：${v.remoteUrl} ${expNote}`.trim());
      } else if (v.relPath) {
        lines.push(`- **🎬 本地录屏**：\`${v.relPath}\`（可直接上传附件）`);
      }
    }
  }
  if (fp.reproSteps && fp.reproSteps.length > 0) {
    lines.push('', '**复现步骤（含点击文案与路由）**');
    for (let i = 0; i < fp.reproSteps.length; i++) {
      lines.push(formatStepPlain(fp.reproSteps[i], i));
    }
  }
  lines.push('', '**关键报错**', '```text', rawMsg.slice(0, 600), '```');
  if (fp.stackExcerpt) {
    lines.push('', '**堆栈片段**', '```text', String(fp.stackExcerpt).slice(0, 400), '```');
  }
  return lines.join('\n');
}

function buildAiContextPacket(reportData) {
  const { meta, summary, fingerprints = [], warnings = [], coverage = null, tests = [], mediaUpload, dimensionAudit } = reportData;
  return {
    schemaVersion: reportData.schemaVersion || 2,
    purpose: 'LILY_QA_STATIC_AI_DIAGNOSIS_PACKET',
    meta,
    summary,
    mediaUpload: mediaUpload || null,
    warnings,
    coverage: coverage
      ? {
          ok: Boolean(coverage.ok),
          sourceMode: coverage.sourceMode || 'unknown',
          summary: coverage.summary || {},
          missingTasks: (coverage.missingTasks || []).slice(0, 30),
          phantomDone: (coverage.phantomDone || []).slice(0, 30),
          packedTasks: (coverage.packedTasks || []).slice(0, 30),
          uncoveredRoutes: (coverage.uncoveredRoutes || []).slice(0, 30),
          incompleteFeatureTypes: (coverage.incompleteFeatureTypes || []).slice(0, 30),
          unexecutedTasks: (coverage.unexecutedTasks || []).slice(0, 30),
          duplicateNodeIds: (coverage.duplicateNodeIds || []).slice(0, 30),
        }
      : null,
    fingerprints: fingerprints.slice(0, 20).map((fp) => ({
      fingerprint: fp.fingerprint,
      severity: fp.severity,
      category: fp.suggestedCategory,
      hits: fp.count,
      title: fp.title,
      file: fp.file || '',
      urls: (fp.sampleUrls || []).slice(0, 3),
      reproSteps: (fp.reproSteps || []).slice(0, 10),
      message: String(fp.normalizedMessage || '').slice(0, 500),
      stack: String(fp.stackExcerpt || '').slice(0, 400),
      videos: (fp.videos || []).map((v) => ({
        local: v.relPath || null,
        remoteUrl: v.remoteUrl || null,
        expiresAt: v.remoteExpiresAt || null,
      })),
    })),
    failedTests: tests
      .filter((t) => t.status !== 'passed' && t.status !== 'skipped')
      .slice(0, 50)
      .map((t) => ({
        title: t.title,
        file: t.file,
        status: t.status,
        durationMs: t.durationMs,
        message: t.message,
        remoteVideoUrl: t.remoteVideoUrl,
      })),
    dimensionNewSchemas: dimensionAudit?.newSchemas || [],
  };
}

export function renderReportHtml(reportData) {
  const {
    meta,
    summary,
    fingerprints = [],
    warnings = [],
    coverage = null,
    tests = [],
    recordings = [],
    mediaUpload = null,
    dimensionAudit,
    mindmap,
  } = reportData;

  const noTests = summary.total === 0;
  const overallStatus = noTests
    ? 'NO TESTS (0)'
    : summary.failed === 0
      ? 'PASS'
      : summary.p0Count > 0
        ? 'BLOCKED (P0)'
        : 'WARN';
  const statusClass = noTests ? 'badge-p1' : summary.failed === 0 ? 'badge-ok' : summary.p0Count > 0 ? 'badge-p0' : 'badge-p1';
  const verdictTone = noTests ? 'warn' : summary.failed === 0 ? 'pass' : summary.p0Count > 0 ? 'blocked' : 'warn';
  const verdictHeadline = noTests
    ? '未执行任何用例'
    : summary.failed === 0
      ? '全部检查通过 · 可放行'
      : summary.p0Count > 0
        ? `发现 ${summary.p0Count} 项 P0 阻断故障`
        : `发现 ${summary.uniqueFingerprintCount} 项待核验告警`;

  const passPct = summary.total > 0 ? Number(((summary.passed / summary.total) * 100).toFixed(1)) : 0;
  const failPct = summary.total > 0 ? Number(((summary.failed / summary.total) * 100).toFixed(1)) : 0;
  const skipPct = summary.total > 0 ? Math.max(0, Number((100 - passPct - failPct).toFixed(1))) : 0;

  const jsonPayload = safeJsonEmbed(reportData);
  const aiPacketJson = safeJsonEmbed(buildAiContextPacket(reportData));
  const maxDur = Math.max(1, ...tests.map((t) => Number(t.durationMs || 0)));

  const fpRows = noTests
    ? `<div class="state-banner warn">
        <div class="state-dot"></div>
        <div>
          <div class="state-title">未执行任何测试用例（0 条）</div>
          <div class="state-sub">不标记为 PASS，请检查过滤标签、测试路径或 Playwright 配置。</div>
        </div>
      </div>`
    : fingerprints.length === 0
      ? `<div class="state-banner pass">
          <div class="state-dot"></div>
          <div>
            <div class="state-title">全量回归通过 · 0 条故障待分诊</div>
            <div class="state-sub">${summary.passed} / ${summary.total} 条确定性用例全部绿灯，无需提单。</div>
          </div>
        </div>`
      : fingerprints
          .map((fp, idx) => {
            const sevLow = String(fp.severity || 'P2').toLowerCase();
            const validVideos = (fp.videos || []).filter((v) => v && v.exists !== false && (safeExternalUrl(v.remoteUrl) || safeRelativeMediaPath(v.relPath)));
            const validScreenshots = (fp.screenshots || []).filter((s) => s && s.exists !== false && safeRelativeMediaPath(s.relPath));
            const firstVideo = validVideos[0] || null;
            const firstRemote = safeExternalUrl(firstVideo?.remoteUrl);
            const firstLocal = safeRelativeMediaPath(firstVideo?.relPath);
            const bugMd = buildBugReportMarkdown(fp, meta);
            const displayTitle = formatHumanTitle(fp.title) || fp.title;
            const diag = formatHumanDiagnosis(fp);
            const devInfoLines = [];
            if (fp.file) devInfoLines.push(`脚本位置：${fp.file}`);
            if (fp.fingerprint) devInfoLines.push(`错误指纹：${fp.fingerprint}`);
            if (fp.message) devInfoLines.push(`原始报错：${stripAnsi(fp.message)}`);
            if (fp.stackExcerpt) devInfoLines.push(`堆栈片段：\n${fp.stackExcerpt}`);
            return `
      <article class="fp-card fp-${escapeXml(sevLow)}" data-sev="${escapeXml(sevLow)}" data-cat="${escapeXml(fp.suggestedCategory || '')}" data-search="${escapeXml(`${displayTitle} ${fp.title} ${diag.summary} ${diag.impact} ${diag.suggestion} ${fp.normalizedMessage} ${fp.fingerprint} ${fp.file || ''}`.toLowerCase())}">
        <div class="fp-top">
          <div class="fp-badges">
            <span class="sev sev-${escapeXml(sevLow)}">${escapeXml(fp.severity)}</span>
            <span class="cat-chip">${escapeXml(CATEGORY_LABELS[fp.suggestedCategory] || fp.suggestedCategory)}</span>
          </div>
          <span class="fp-hits">命中 <strong>${safeNum(fp.count)}</strong> 次</span>
        </div>

        <h3 class="fp-title">${escapeXml(displayTitle)}</h3>
        <div class="fp-diag">
          <div class="diag-row"><span class="diag-lbl">问题</span><span class="diag-txt diag-main">${escapeXml(diag.summary)}</span></div>
          <div class="diag-row"><span class="diag-lbl">影响</span><span class="diag-txt">${escapeXml(diag.impact)}</span></div>
          <div class="diag-row"><span class="diag-lbl">建议</span><span class="diag-txt">${escapeXml(diag.suggestion)}</span></div>
        </div>

        ${
          (fp.sampleUrls || []).length > 0
            ? `<div class="fp-urls"><span class="micro-lbl">样本路由</span>${fp.sampleUrls.map((u) => `<code>${escapeXml(u)}</code>`).join('')}</div>`
            : ''
        }

        ${renderReproStepsHtml(fp.reproSteps)}

        <div class="fp-actions">
          <button type="button" class="btn primary" data-copy-bug="${idx}">📋 复制 Meegle Bug 文案</button>
          ${
            firstRemote
              ? `<a class="btn accent" href="${escapeXml(firstRemote)}" target="_blank" rel="noopener noreferrer">🎬 打开 R2 在线录屏</a>
                 <button type="button" class="btn ghost" data-copy-text="${escapeXml(firstRemote)}">🔗 复制视频链接</button>`
              : ''
          }
          ${
            firstLocal
              ? `<a class="btn ghost" href="${escapeXml(firstLocal)}" download>⬇️ 下载录屏</a>`
              : ''
          }
        </div>
        <textarea class="sr-hidden" data-bug-src="${idx}" hidden>${escapeXml(bugMd)}</textarea>

        ${
          validVideos.length > 0
            ? `<div class="fp-media-grid">${validVideos
                .map((v, vIdx) => {
                  const vRemote = safeExternalUrl(v.remoteUrl);
                  const vLocal = safeRelativeMediaPath(v.relPath);
                  const vOpenUrl = vRemote || vLocal || '';
                  const vLabel = `🎬 故障复现录屏${validVideos.length > 1 ? ` #${vIdx + 1}` : ''}`;
                  const vTitle = `${displayTitle}${validVideos.length > 1 ? ` #${vIdx + 1}` : ''}`;
                  return `<div class="video-frame" data-video-title="${escapeXml(vTitle)}"${vOpenUrl ? ` data-video-url="${escapeXml(vOpenUrl)}"` : ''}>
                      <div class="video-bar">
                        <span class="video-name">${vLabel}</span>
                        <div class="video-bar-right">
                          ${vRemote ? `<span class="r2-pill">R2 已托管</span>` : `<span class="local-pill">本地附件</span>`}
                          <button type="button" class="video-zoom-btn" data-open-lightbox title="满窗放大播放（兼容报告站 iframe）">⛶ 放大全屏</button>
                          ${vOpenUrl ? `<a class="video-popout-link" href="${escapeXml(vOpenUrl)}" target="_blank" rel="noopener noreferrer" title="在新标签页打开，支持系统原生全屏">↗ 新窗口全屏</a>` : ''}
                        </div>
                      </div>
                      ${renderVideoElement(v)}
                    </div>`;
                })
                .join('')}</div>`
            : ''
        }

        ${
          validScreenshots.length > 0
            ? `<div class="fp-shots">${validScreenshots
                .map((s, sIdx) => {
                  const p = safeRelativeMediaPath(s.relPath);
                  return p ? `<a class="mini-link" href="${escapeXml(p)}" target="_blank" rel="noopener noreferrer">🖼️ 现场截图${validScreenshots.length > 1 ? ` #${sIdx + 1}` : ''}</a>` : '';
                })
                .join(' ')}</div>`
            : ''
        }

        ${
          devInfoLines.length > 0
            ? `<details class="fp-stack"><summary>展开研发排查信息（脚本位置 / 指纹 / 原始堆栈）</summary><pre>${escapeXml(devInfoLines.join('\n'))}</pre></details>`
            : ''
        }
      </article>`;
          })
          .join('\n');

  const ledgerRows =
    tests.length > 0
      ? tests
          .map((t) => {
            const normStatus = t.status === 'passed' ? 'passed' : t.status === 'skipped' ? 'skipped' : 'failed';
            const statusLabel = STATUS_LABELS[normStatus] || normStatus;
            const barW = Math.max(4, Math.min(100, Math.round((Number(t.durationMs || 0) / maxDur) * 100)));
            const rowTitle = formatHumanTitle(t.title) || t.title;
            const rowErr = normStatus === 'failed' ? t.shortMessage || formatShortError(t.message) : '';
            return `<tr data-status="${normStatus}" data-search="${escapeXml(`${rowTitle} ${t.title} ${t.url || ''} ${t.file} ${rowErr} ${t.message}`.toLowerCase())}">
              <td class="col-status"><span class="status-dot ${normStatus}"></span><span class="status-txt ${normStatus}">${escapeXml(statusLabel)}</span></td>
              <td class="col-title">
                <div class="row-title">${escapeXml(rowTitle)}</div>
                ${t.url ? `<div class="row-sub">${escapeXml(t.url)}</div>` : ''}
                ${rowErr ? `<div class="row-err">${escapeXml(rowErr)}</div>` : ''}
              </td>
              <td class="col-dur">
                <div class="dur-val">${formatDuration(t.durationMs)}</div>
                <div class="dur-track"><div class="dur-fill ${normStatus}" style="width:${barW}%"></div></div>
              </td>
              <td class="col-media">
                ${
                  safeExternalUrl(t.remoteVideoUrl)
                    ? `<a class="mini-link r2" href="${escapeXml(safeExternalUrl(t.remoteVideoUrl))}" target="_blank" rel="noopener noreferrer">R2 视频</a>`
                    : safeRelativeMediaPath(t.videoRelPath)
                      ? `<a class="mini-link" href="${escapeXml(safeRelativeMediaPath(t.videoRelPath))}" target="_blank" rel="noopener noreferrer">本地录屏</a>`
                      : '<span class="muted">—</span>'
                }
              </td>
            </tr>`;
          })
          .join('\n')
      : '';

  const dimSection = dimensionAudit
    ? `<section class="panel" id="sec-dimensions">
      <div class="panel-head">
        <div>
          <h2>分类维度特征池 &amp; NEW 模板差异</h2>
          <p class="panel-sub">Schema 指纹基线比对</p>
        </div>
        <div class="head-pills">
          <span class="meta-pill">分类 <strong>${safeNum(dimensionAudit.totalCategories)}</strong></span>
          <span class="meta-pill">NEW <strong>${safeNum(dimensionAudit.newSchemaCount)}</strong></span>
          <span class="meta-pill">异常 <strong>${safeNum(dimensionAudit.totalAnomalies)}</strong></span>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>分类</th><th>Schema Hash</th><th class="num">SKU 数</th><th class="num">异常数</th><th>状态</th></tr></thead>
          <tbody>
            ${(dimensionAudit.categories || [])
              .map(
                (c) => `<tr>
              <td><div class="row-title">${escapeXml(c.name)}</div><div class="row-sub">${escapeXml(c.slug)}</div></td>
              <td><code>${escapeXml(c.schemaHash)}</code></td>
              <td class="num">${safeNum(c.skuCount)}</td>
              <td class="num">${safeNum(c.anomalyCount)}</td>
              <td><span class="pill pill-${escapeXml(String(c.status || 'PASS').toLowerCase())}">${escapeXml(c.status)}</span></td>
            </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>`
    : '';

  const mindmapHtmlHref = safeRelativeMediaPath(mindmap?.html);
  const mindmapSvgHref = safeRelativeMediaPath(mindmap?.svg);
  const mindmapPngHref = safeRelativeMediaPath(mindmap?.png);
  const mindmapBanner =
    mindmap && mindmapHtmlHref
      ? `<section class="panel compact-panel" id="sec-mindmap">
      <div class="panel-head no-mb">
        <div>
          <h2>用例覆盖思维导图</h2>
          <p class="panel-sub">布局 ${escapeXml(mindmap.layout)} · ${safeNum(mindmap.nodeCount)} 节点 · 零浏览器内置引擎</p>
        </div>
        <div class="btn-group">
          <a class="btn primary" href="${escapeXml(mindmapHtmlHref)}">打开交互脑图</a>
          ${mindmapSvgHref ? `<a class="btn ghost" href="${escapeXml(mindmapSvgHref)}">SVG</a>` : ''}
          ${mindmapPngHref ? `<a class="btn ghost" href="${escapeXml(mindmapPngHref)}">PNG</a>` : ''}
        </div>
      </div>
    </section>`
      : '';

  const r2Count = mediaUpload?.uploadedCount || 0;

  const covSum = coverage?.summary || {};
  const covGapTotal = coverage
    ? safeNum(covSum.missingCount) +
      safeNum(covSum.phantomDoneCount) +
      safeNum(covSum.packedCount) +
      safeNum(covSum.uncoveredRouteCount) +
      safeNum(covSum.incompleteFeatureCount) +
      safeNum(covSum.unexecutedCount) +
      safeNum(covSum.duplicateNodeIdCount)
    : 0;
  const coverageHeaderBadge = coverage
    ? `<span class="badge ${coverage.ok ? 'badge-ok' : 'badge-p0'}">${
        coverage.ok
          ? `覆盖对账 ${safeNum(covSum.coveredLeaves)}/${safeNum(covSum.activeLeaves)} PASS`
          : `覆盖缺口 ${covGapTotal}`
      }</span>`
    : '';

  const coverageSection = coverage
    ? `<section class="panel compact-panel" id="sec-coverage">
      <div class="panel-head ${coverage.ok ? 'no-mb' : ''}">
        <div>
          <h2>用例覆盖 1:1 机械对账</h2>
          <p class="panel-sub">模式 ${escapeXml(coverage.sourceMode || 'unknown')} · 应覆 ${safeNum(covSum.activeLeaves)} · 已覆 ${safeNum(covSum.coveredLeaves)} (${safeNum(covSum.coverageRate)}%) · N/A ${safeNum(covSum.naLeaves)}</p>
        </div>
        <div class="head-pills">
          <span class="badge ${coverage.ok ? 'badge-ok' : 'badge-p0'}">${coverage.ok ? '100% 对齐' : `存在 ${covGapTotal} 项缺口`}</span>
          ${safeNum(covSum.missingCount) > 0 ? `<span class="meta-pill">漏写 <strong>${safeNum(covSum.missingCount)}</strong></span>` : ''}
          ${safeNum(covSum.packedCount) > 0 ? `<span class="meta-pill">打包 <strong>${safeNum(covSum.packedCount)}</strong></span>` : ''}
          ${safeNum(covSum.phantomDoneCount) > 0 ? `<span class="meta-pill">虚标done <strong>${safeNum(covSum.phantomDoneCount)}</strong></span>` : ''}
          ${safeNum(covSum.uncoveredRouteCount) > 0 ? `<span class="meta-pill">漏路由 <strong>${safeNum(covSum.uncoveredRouteCount)}</strong></span>` : ''}
          ${safeNum(covSum.incompleteFeatureCount) > 0 ? `<span class="meta-pill">缺类型 <strong>${safeNum(covSum.incompleteFeatureCount)}</strong></span>` : ''}
          ${safeNum(covSum.unexecutedCount) > 0 ? `<span class="meta-pill">未执行 <strong>${safeNum(covSum.unexecutedCount)}</strong></span>` : ''}
          ${safeNum(covSum.duplicateNodeIdCount) > 0 ? `<span class="meta-pill">重名ID <strong>${safeNum(covSum.duplicateNodeIdCount)}</strong></span>` : ''}
        </div>
      </div>
      ${
        coverage.ok
          ? ''
          : `<div class="cov-gaps">
              ${(coverage.missingTasks || []).length > 0 ? `<div class="cov-gap-row"><strong>漏写用例：</strong>${coverage.missingTasks.slice(0, 12).map((m) => `<code>${escapeXml(m.id)}</code> ${escapeXml(m.label)}`).join(' · ')}</div>` : ''}
              ${(coverage.packedTasks || []).length > 0 ? `<div class="cov-gap-row"><strong>打包用例：</strong>${coverage.packedTasks.slice(0, 8).map((p) => `${escapeXml(p.title)} (${(p.taskIds || []).map((id) => `<code>${escapeXml(id)}</code>`).join(', ')})`).join(' · ')}</div>` : ''}
              ${(coverage.phantomDone || []).length > 0 ? `<div class="cov-gap-row"><strong>虚标 DONE：</strong>${coverage.phantomDone.slice(0, 12).map((p) => `<code>${escapeXml(p.id)}</code>`).join(' · ')}</div>` : ''}
              ${(coverage.uncoveredRoutes || []).length > 0 ? `<div class="cov-gap-row"><strong>未覆盖路由：</strong>${coverage.uncoveredRoutes.slice(0, 15).map((r) => `<code>${escapeXml(r)}</code>`).join(' · ')}</div>` : ''}
              ${(coverage.incompleteFeatureTypes || []).length > 0 ? `<div class="cov-gap-row"><strong>5类未交代：</strong>${coverage.incompleteFeatureTypes.slice(0, 8).map((f) => `${escapeXml(f.featureLabel || f.featureId)} 缺 ${(f.missingTypes || []).map((t) => `<code>${escapeXml(t)}</code>`).join('/')}`).join(' · ')}</div>` : ''}
              ${(coverage.unexecutedTasks || []).length > 0 ? `<div class="cov-gap-row"><strong>未执行/跳过：</strong>${coverage.unexecutedTasks.slice(0, 12).map((u) => `<code>${escapeXml(u.id)}</code> (${escapeXml(u.executionStatus)})`).join(' · ')}</div>` : ''}
              ${(coverage.duplicateNodeIds || []).length > 0 ? `<div class="cov-gap-row"><strong>重复节点 ID：</strong>${coverage.duplicateNodeIds.slice(0, 12).map((id) => `<code>${escapeXml(id)}</code>`).join(' · ')}</div>` : ''}
            </div>`
      }
    </section>`
    : '';

  const warningsSection =
    warnings.length > 0
      ? `<section class="panel" id="sec-warnings">
      <div class="panel-head">
        <div>
          <h2>⚠️ 非阻断告警（SEO / 体验提示）</h2>
          <p class="panel-sub">不阻断放行，但建议产品与研发关注并择期修复</p>
        </div>
        <span class="meta-pill">独立告警 <strong>${safeNum(warnings.length)}</strong></span>
      </div>
      <div class="warn-list">
        ${warnings
          .map(
            (w) => `<article class="warn-card">
          <div class="warn-top">
            <span class="sev sev-p1">${escapeXml(w.type)}</span>
            <span class="warn-desc">${escapeXml(w.description)}</span>
            <span class="fp-hits">命中 <strong>${safeNum(w.count)}</strong> 次</span>
          </div>
          ${
            (w.sampleUrls || []).length > 0
              ? `<div class="fp-urls"><span class="micro-lbl">样本路由</span>${w.sampleUrls.map((u) => `<code>${escapeXml(u)}</code>`).join('')}</div>`
              : ''
          }
          ${
            (w.tests || []).length > 0
              ? `<div class="warn-meta">关联用例：${w.tests.slice(0, 4).map((t) => `<span>${escapeXml(formatHumanTitle(t) || t)}</span>`).join(' · ')}</div>`
              : ''
          }
        </article>`,
          )
          .join('\n')}
      </div>
    </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LILY QA 报告 · ${escapeXml(meta.app)} (${escapeXml(meta.env)})</title>
  <style>
    :root {
      --navy:#0f2942;
      --canvas:#f6f7f9;
      --surface:#ffffff;
      --surface-recessed:#f1f3f6;
      --ink:#111827;
      --ink-2:#374151;
      --ink-muted:#6b7280;
      --hairline:#e5e7eb;
      --hairline-strong:#d1d5db;
      --accent:#1d4ed8;
      --accent-soft:#eff6ff;
      --pass:#047857;
      --pass-soft:#ecfdf5;
      --pass-border:#a7f3d0;
      --p0:#dc2626;
      --p0-soft:#fef2f2;
      --p0-border:#fecaca;
      --p1:#b45309;
      --p1-soft:#fffbeb;
      --p1-border:#fde68a;
      --p2:#1d4ed8;
      --radius:10px;
      --radius-sm:6px;
      --mono:ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing:border-box; }
    html, body { margin:0; padding:0; background:var(--canvas); color:var(--ink); font-family:${CJK_FONT_STACK}; font-size:14px; line-height:1.5; -webkit-font-smoothing:antialiased; }
    a { color:inherit; }
    code { font-family:var(--mono); font-size:12px; }

    /* Top 3px precision verdict indicator */
    .verdict-rail { height:3px; width:100%; background:var(--pass); }
    .verdict-rail.blocked { background:var(--p0); }
    .verdict-rail.warn { background:var(--p1); }

    /* Calm precision sticky header */
    header.topbar {
      position:sticky; top:0; z-index:20;
      background:rgba(255,255,255,0.94);
      backdrop-filter:blur(8px);
      border-bottom:1px solid var(--hairline);
    }
    .wrap { max-width:1240px; margin:0 auto; padding:0 24px; }
    .topbar-inner { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:14px 0; flex-wrap:wrap; }
    .brand-col { display:flex; align-items:center; gap:12px; min-width:0; }
    .brand-mark {
      width:34px; height:34px; border-radius:8px; background:var(--navy); color:#fff;
      display:grid; place-items:center; font-weight:700; font-size:13px; letter-spacing:-0.02em; flex-shrink:0;
    }
    .title-block { min-width:0; }
    .title-row { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
    h1 { margin:0; font-size:17px; font-weight:600; letter-spacing:-0.015em; color:var(--ink); }
    .meta-strip { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:2px; font-size:12px; color:var(--ink-muted); }
    .meta-strip .sep { color:var(--hairline-strong); }
    .meta-strip code { color:var(--ink-2); background:var(--surface-recessed); padding:1px 5px; border-radius:4px; }

    .badge { display:inline-flex; align-items:center; gap:5px; padding:2px 9px; border-radius:999px; font-size:11px; font-weight:700; letter-spacing:0.02em; }
    .badge-ok { background:var(--pass-soft); color:var(--pass); border:1px solid var(--pass-border); }
    .badge-p0 { background:var(--p0-soft); color:var(--p0); border:1px solid var(--p0-border); }
    .badge-p1 { background:var(--p1-soft); color:var(--p1); border:1px solid var(--p1-border); }

    .topbar-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }

    /* Navigation tabs inside topbar bottom */
    .subnav { display:flex; align-items:center; justify-content:space-between; gap:12px; border-top:1px solid var(--hairline); padding:8px 0; flex-wrap:wrap; }
    .nav-pills { display:flex; gap:4px; flex-wrap:wrap; }
    .nav-pill {
      display:inline-flex; align-items:center; gap:6px; padding:5px 11px; border-radius:6px;
      font-size:12.5px; font-weight:500; color:var(--ink-muted); text-decoration:none;
      transition:background 0.15s, color 0.15s;
    }
    .nav-pill:hover { background:var(--surface-recessed); color:var(--ink); }
    .nav-pill .cnt { font-family:var(--mono); font-size:11px; padding:0 5px; border-radius:999px; background:var(--surface-recessed); color:var(--ink-2); }
    .nav-pill.alert .cnt { background:var(--p0-soft); color:var(--p0); }

    /* Main layout with intentional rhythm */
    main { padding:22px 0 56px; display:flex; flex-direction:column; gap:20px; }

    /* Hero Verdict + Telemetry Gauge */
    .verdict-card {
      background:var(--surface); border:1px solid var(--hairline); border-radius:var(--radius);
      padding:20px 22px; display:flex; flex-direction:column; gap:16px;
    }
    .verdict-top { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; flex-wrap:wrap; }
    .verdict-eyebrow { font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.06em; color:var(--ink-muted); }
    .verdict-title { margin:3px 0 0; font-size:22px; font-weight:600; letter-spacing:-0.02em; color:var(--ink); }
    .verdict-title.blocked { color:var(--p0); }
    .verdict-title.pass { color:var(--pass); }
    .verdict-title.warn { color:var(--p1); }
    .verdict-stat { text-align:right; font-variant-numeric:tabular-nums; }
    .verdict-pct { font-size:30px; font-weight:700; letter-spacing:-0.03em; line-height:1; color:var(--ink); }
    .verdict-ratio { font-size:12px; color:var(--ink-muted); margin-top:4px; }

    /* Signature 6px Segmented Precision Telemetry Bar */
    .gauge-track { height:6px; width:100%; border-radius:999px; background:var(--surface-recessed); overflow:hidden; display:flex; gap:2px; }
    .gauge-seg { height:100%; border-radius:999px; }
    .gauge-seg.pass { background:var(--pass); }
    .gauge-seg.fail { background:var(--p0); }
    .gauge-seg.skip { background:#9ca3af; }

    .kpi-grid {
      display:grid; grid-template-columns:repeat(4, minmax(0, 1fr));
      gap:12px; padding-top:4px; border-top:1px solid var(--hairline);
    }
    .kpi-cell { padding:10px 12px 4px; display:flex; flex-direction:column; gap:4px; }
    .kpi-label { font-size:11.5px; font-weight:500; color:var(--ink-muted); }
    .kpi-val { font-size:22px; font-weight:600; letter-spacing:-0.02em; font-variant-numeric:tabular-nums; color:var(--ink); }
    .kpi-val.danger { color:var(--p0); }
    .kpi-val.ok { color:var(--pass); }
    .kpi-meta { font-size:12px; color:var(--ink-muted); font-variant-numeric:tabular-nums; }

    /* Generic Panel */
    .panel {
      background:var(--surface); border:1px solid var(--hairline); border-radius:var(--radius);
      padding:18px 20px;
    }
    .compact-panel { padding:14px 20px; }
    .panel-head { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-bottom:14px; }
    .panel-head.no-mb { margin-bottom:0; }
    .panel-head h2 { margin:0; font-size:15px; font-weight:600; color:var(--ink); letter-spacing:-0.01em; }
    .panel-sub { margin:2px 0 0; font-size:12px; color:var(--ink-muted); }
    .head-pills { display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
    .meta-pill { font-size:12px; color:var(--ink-2); background:var(--surface-recessed); padding:3px 9px; border-radius:999px; font-variant-numeric:tabular-nums; }

    /* Buttons */
    .btn-group, .fp-actions, .rec-actions { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
    .btn {
      display:inline-flex; align-items:center; justify-content:center; gap:5px;
      height:32px; padding:0 12px; border-radius:var(--radius-sm);
      font-size:12.5px; font-weight:500; cursor:pointer; text-decoration:none;
      border:1px solid transparent; transition:background 0.15s, border-color 0.15s, color 0.15s;
      font-family:inherit; white-space:nowrap;
    }
    .btn.primary { background:var(--navy); color:#fff; border-color:var(--navy); }
    .btn.primary:hover { background:#163859; }
    .btn.accent { background:var(--pass); color:#fff; border-color:var(--pass); }
    .btn.accent:hover { background:#065f46; }
    .btn.ghost { background:#fff; color:var(--ink-2); border-color:var(--hairline-strong); }
    .btn.ghost:hover { background:var(--surface-recessed); color:var(--ink); }

    /* State banners */
    .state-banner { display:flex; align-items:center; gap:12px; padding:14px 16px; border-radius:8px; border:1px solid var(--hairline); }
    .state-banner.pass { background:var(--pass-soft); border-color:var(--pass-border); }
    .state-banner.warn { background:var(--p1-soft); border-color:var(--p1-border); }
    .state-dot { width:10px; height:10px; border-radius:50%; flex-shrink:0; background:var(--pass); }
    .state-banner.warn .state-dot { background:var(--p1); }
    .state-title { font-weight:600; font-size:14px; color:var(--ink); }
    .state-sub { font-size:12.5px; color:var(--ink-2); margin-top:2px; }

    /* Filter bar */
    .filter-bar { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:14px; }
    .seg-group { display:inline-flex; padding:2px; background:var(--surface-recessed); border-radius:7px; gap:2px; }
    .seg-btn {
      border:none; background:transparent; color:var(--ink-muted); font-size:12px; font-weight:500;
      padding:4px 10px; border-radius:5px; cursor:pointer; font-family:inherit;
    }
    .seg-btn.active { background:#fff; color:var(--ink); box-shadow:0 1px 2px rgba(0,0,0,0.06); }
    .search-input {
      height:30px; min-width:210px; padding:0 10px; border:1px solid var(--hairline-strong); border-radius:6px;
      font-size:12.5px; color:var(--ink); background:#fff; font-family:inherit;
    }
    .search-input:focus { outline:2px solid var(--accent-soft); border-color:var(--accent); }

    /* Failure Fingerprint Cards */
    .fp-list { display:flex; flex-direction:column; gap:12px; }
    .fp-card {
      border:1px solid var(--hairline); border-left:3px solid var(--p2); border-radius:8px;
      padding:16px 18px; background:#fff; display:flex; flex-direction:column; gap:10px;
    }
    .fp-card.fp-p0 { border-left-color:var(--p0); }
    .fp-card.fp-p1 { border-left-color:var(--p1); }
    .fp-top { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
    .fp-badges { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
    .sev { padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; color:#fff; }
    .sev-p0 { background:var(--p0); }
    .sev-p1 { background:var(--p1); }
    .sev-p2 { background:var(--p2); }
    .cat-chip { background:var(--surface-recessed); color:var(--ink-2); padding:2px 8px; border-radius:999px; font-size:11.5px; font-weight:500; }
    .fp-id, .fp-file { color:var(--ink-muted); background:var(--surface-recessed); padding:1px 6px; border-radius:4px; }
    .fp-hits { font-size:12px; color:var(--ink-muted); font-variant-numeric:tabular-nums; }
    .fp-hits strong { color:var(--ink); }
    .fp-title { margin:0; font-size:14.5px; font-weight:600; color:var(--ink); line-height:1.4; }
    .fp-diag {
      display:flex; flex-direction:column; gap:6px; padding:10px 12px; border-radius:7px;
      background:var(--p0-soft); border:1px solid var(--p0-border); font-size:13px; line-height:1.5;
    }
    .fp-card.fp-p1 .fp-diag { background:var(--p1-soft); border-color:var(--p1-border); }
    .fp-card.fp-p2 .fp-diag { background:var(--surface-recessed); border-color:var(--hairline); }
    .diag-row { display:flex; align-items:flex-start; gap:8px; }
    .diag-lbl {
      flex-shrink:0; font-size:11px; font-weight:700; padding:1px 6px; border-radius:4px; margin-top:2px;
      background:rgba(220,38,38,0.12); color:#991b1b;
    }
    .fp-card.fp-p1 .diag-lbl { background:rgba(180,83,9,0.14); color:#92400e; }
    .fp-card.fp-p2 .diag-lbl { background:rgba(55,65,81,0.1); color:var(--ink-2); }
    .diag-txt { color:var(--ink-2); word-break:break-word; }
    .diag-txt.diag-main { color:var(--ink); font-weight:600; }
    .fp-urls { display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:12px; }
    .micro-lbl { font-size:11px; font-weight:600; color:var(--ink-muted); }
    .fp-urls code { background:var(--surface-recessed); padding:2px 6px; border-radius:4px; color:var(--ink-2); }

    .repro-box {
      background:var(--surface-recessed); border:1px solid var(--hairline); border-radius:7px;
      padding:10px 12px; display:flex; flex-direction:column; gap:7px;
    }
    .repro-head { font-size:12px; font-weight:600; color:var(--ink); }
    .repro-list { margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:6px; }
    .repro-list li { display:flex; align-items:flex-start; gap:7px; font-size:12px; line-height:1.45; }
    .step-num {
      width:18px; height:18px; border-radius:50%; background:var(--navy); color:#fff;
      font-size:10.5px; font-weight:700; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; margin-top:1px;
    }
    .step-act {
      padding:1px 7px; border-radius:4px; font-size:11px; font-weight:600; flex-shrink:0;
      background:#e2e8f0; color:#334155;
    }
    .step-act-click { background:#fee2e2; color:#991b1b; }
    .step-act-act { background:#dcfce7; color:#166534; }
    .step-act-goto { background:#dbeafe; color:#1e40af; }
    .step-act-viewport { background:#fef3c7; color:#92400e; }
    .step-act-layout_issue, .step-act-broken_img { background:#ffedd5; color:#9a3412; }
    .step-act-assert { background:#fce7f3; color:#9d174d; }
    .step-body { display:flex; align-items:center; gap:6px; flex-wrap:wrap; min-width:0; }
    .step-label { color:var(--ink); font-weight:600; }
    .step-code { background:#fff; border:1px solid var(--hairline); padding:1px 5px; border-radius:4px; font-family:var(--mono); font-size:11.5px; color:var(--ink-2); word-break:break-all; }
    .step-status { padding:1px 6px; border-radius:999px; font-size:10.5px; font-weight:700; }
    .step-status.err { background:#dc2626; color:#fff; }
    .step-status.ok { background:#d1fae5; color:#065f46; }
    .step-detail { color:var(--ink-muted); }

    .fp-media-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 560px)); gap:12px; }
    .video-frame { border:1px solid var(--hairline); border-radius:8px; overflow:hidden; background:#0b1220; }
    .video-bar {
      display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 10px;
      background:#111827; color:#e5e7eb; font-size:11.5px; flex-wrap:wrap;
    }
    .video-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:var(--mono); }
    .video-bar-right { display:inline-flex; align-items:center; gap:6px; flex-shrink:0; }
    .video-zoom-btn, .video-popout-link {
      display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:5px;
      font-size:11px; font-weight:600; text-decoration:none; cursor:pointer; font-family:inherit;
      border:1px solid rgba(255,255,255,0.2); background:rgba(255,255,255,0.1); color:#f8fafc;
      transition:background 0.15s, border-color 0.15s;
    }
    .video-zoom-btn:hover, .video-popout-link:hover { background:rgba(255,255,255,0.22); border-color:rgba(255,255,255,0.4); }
    .video-popout-link { color:#93c5fd; border-color:rgba(147,197,253,0.3); }
    .r2-pill { background:rgba(16,185,129,0.2); color:#6ee7b7; padding:1px 6px; border-radius:999px; font-size:10.5px; font-weight:600; flex-shrink:0; }
    .local-pill { background:rgba(148,163,184,0.2); color:#cbd5e1; padding:1px 6px; border-radius:999px; font-size:10.5px; flex-shrink:0; }
    .video-frame video, .rec-card video { display:block; width:100%; max-height:380px; background:#000; cursor:zoom-in; }

    /* In-report Theater Fullscreen Lightbox (works inside restricted iframes like reports.lily-bearing.com) */
    .video-lightbox {
      position:fixed; inset:0; z-index:99999; display:flex; align-items:center; justify-content:center;
      background:rgba(6, 10, 18, 0.94); backdrop-filter:blur(6px); padding:16px;
    }
    .video-lightbox[hidden] { display:none; }
    .vlb-shell {
      width:100%; height:100%; max-width:1680px; display:flex; flex-direction:column; gap:10px; min-height:0;
    }
    .vlb-head {
      display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;
      padding:8px 12px; border-radius:8px; background:rgba(15, 23, 42, 0.9); border:1px solid rgba(148, 163, 184, 0.2);
      color:#f8fafc; flex-shrink:0;
    }
    .vlb-title {
      font-size:13.5px; font-weight:600; color:#f8fafc; min-width:0; flex:1;
      overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
    }
    .vlb-controls { display:flex; align-items:center; gap:8px; flex-wrap:wrap; flex-shrink:0; }
    .vlb-speed { display:inline-flex; gap:2px; padding:2px; border-radius:6px; background:rgba(255,255,255,0.08); }
    .vlb-chip {
      border:none; background:transparent; color:#cbd5e1; font-size:11.5px; font-weight:600;
      padding:3px 7px; border-radius:4px; cursor:pointer; font-family:var(--mono);
    }
    .vlb-chip.active { background:#2563eb; color:#fff; }
    .vlb-btn {
      display:inline-flex; align-items:center; gap:5px; height:30px; padding:0 11px; border-radius:6px;
      font-size:12px; font-weight:600; cursor:pointer; text-decoration:none; font-family:inherit;
      border:1px solid rgba(255,255,255,0.22); background:rgba(255,255,255,0.1); color:#f8fafc;
    }
    .vlb-btn:hover { background:rgba(255,255,255,0.2); }
    .vlb-btn.primary { background:#047857; border-color:#10b981; color:#fff; }
    .vlb-btn.primary:hover { background:#065f46; }
    .vlb-btn.close { background:rgba(220,38,38,0.2); border-color:rgba(248,113,113,0.45); color:#fecaca; }
    .vlb-btn.close:hover { background:rgba(220,38,38,0.38); color:#fff; }
    .vlb-stage {
      flex:1; min-height:0; display:flex; align-items:center; justify-content:center;
      background:#000; border-radius:8px; overflow:hidden; border:1px solid rgba(148,163,184,0.18);
    }
    .vlb-stage video { width:100%; height:100%; max-width:100%; max-height:100%; object-fit:contain; background:#000; }
    .vlb-hint {
      font-size:11.5px; color:#94a3b8; text-align:center; flex-shrink:0;
      padding:2px 8px; border-radius:5px; transition:color 0.15s, background 0.15s;
    }
    .vlb-hint.warn { color:#fde68a; background:rgba(180,83,9,0.25); padding:5px 10px; }

    .fp-stack { font-size:12px; color:var(--ink-muted); }
    .fp-stack summary { cursor:pointer; font-weight:500; color:var(--ink-2); }
    .fp-stack pre {
      margin:8px 0 0; background:#0f172a; color:#e2e8f0; padding:10px 12px;
      border-radius:6px; overflow:auto; max-height:200px; font-family:var(--mono); font-size:11.5px; line-height:1.45;
    }

    /* Data Table & Execution Ledger */
    .table-wrap { overflow-x:auto; border:1px solid var(--hairline); border-radius:8px; }
    .data-table { width:100%; border-collapse:collapse; font-size:13px; }
    .data-table th {
      text-align:left; font-size:11.5px; font-weight:600; color:var(--ink-muted);
      background:var(--surface-recessed); padding:9px 12px; border-bottom:1px solid var(--hairline); white-space:nowrap;
    }
    .data-table td { padding:10px 12px; border-bottom:1px solid var(--hairline); vertical-align:top; }
    .data-table tr:last-child td { border-bottom:none; }
    .data-table tr:hover td { background:#fafbfc; }
    .data-table .num { text-align:right; font-variant-numeric:tabular-nums; }
    .col-status { width:100px; white-space:nowrap; }
    .status-dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; vertical-align:middle; }
    .status-dot.passed { background:var(--pass); }
    .status-dot.failed { background:var(--p0); }
    .status-dot.skipped { background:#9ca3af; }
    .status-txt { font-size:11px; font-weight:700; letter-spacing:0.03em; }
    .status-txt.passed { color:var(--pass); }
    .status-txt.failed { color:var(--p0); }
    .status-txt.skipped { color:var(--ink-muted); }
    .row-title { font-weight:500; color:var(--ink); }
    .row-sub { font-size:11.5px; color:var(--ink-muted); font-family:var(--mono); margin-top:2px; }
    .row-err { font-size:11.5px; color:var(--p0); margin-top:4px; word-break:break-word; }
    .col-dur { width:120px; font-variant-numeric:tabular-nums; }
    .dur-val { font-size:12px; color:var(--ink-2); text-align:right; }
    .dur-track { height:3px; background:var(--surface-recessed); border-radius:999px; margin-top:5px; overflow:hidden; }
    .dur-fill { height:100%; border-radius:999px; background:#94a3b8; }
    .dur-fill.failed { background:var(--p0); }
    .dur-fill.passed { background:var(--navy); }
    .col-media { width:100px; white-space:nowrap; text-align:right; }
    .mini-link { font-size:12px; font-weight:500; color:var(--accent); text-decoration:none; }
    .mini-link.r2 { color:var(--pass); }
    .mini-link:hover { text-decoration:underline; }
    .muted { color:var(--ink-muted); }

    /* Recordings Gallery */
    .rec-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(340px, 1fr)); gap:14px; }
    .rec-card { border:1px solid var(--hairline); border-radius:8px; overflow:hidden; background:#fff; display:flex; flex-direction:column; }
    .rec-head { padding:10px 12px; display:flex; align-items:flex-start; justify-content:space-between; gap:8px; border-bottom:1px solid var(--hairline); }
    .rec-title { font-size:12.5px; font-weight:600; color:var(--ink); line-height:1.35; }
    .rec-foot { padding:8px 12px; border-top:1px solid var(--hairline); background:var(--canvas); }
    .pill { display:inline-block; padding:1px 7px; border-radius:999px; font-size:10.5px; font-weight:700; flex-shrink:0; }
    .pill-pass { background:var(--pass-soft); color:var(--pass); }
    .pill-fail { background:var(--p0-soft); color:var(--p0); }
    .pill-new { background:var(--accent-soft); color:var(--accent); }

    /* Warnings & Coverage Panels */
    .warn-list { display:flex; flex-direction:column; gap:10px; }
    .warn-card { border:1px solid var(--p1-border); border-left:3px solid var(--p1); border-radius:8px; padding:12px 14px; background:var(--p1-soft); display:flex; flex-direction:column; gap:6px; }
    .warn-top { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .warn-desc { font-weight:600; color:#92400e; flex:1; min-width:200px; word-break:break-word; }
    .warn-meta { font-size:12px; color:var(--ink-2); display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
    .cov-gaps { margin-top:10px; padding:10px 12px; border-radius:8px; background:var(--p0-soft); border:1px solid var(--p0-border); display:flex; flex-direction:column; gap:6px; font-size:12.5px; color:#991b1b; }
    .cov-gap-row code { background:#fff; border:1px solid var(--p0-border); padding:1px 5px; border-radius:4px; color:var(--ink); }

    /* AI Static Data Panel */
    .ai-box pre {
      margin:10px 0 0; background:#0f172a; color:#cbd5e1; padding:12px 14px; border-radius:8px;
      font-family:var(--mono); font-size:11.5px; max-height:280px; overflow:auto; line-height:1.45;
    }

    @media (max-width: 960px) {
      .kpi-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); }
      .wrap { padding:0 14px; }
    }
    @media (max-width: 600px) {
      .kpi-grid { grid-template-columns:1fr; }
      .rec-grid { grid-template-columns:1fr; }
      .verdict-top { flex-direction:column; align-items:flex-start; }
      .verdict-stat { text-align:left; }
      .search-input { width:100%; min-width:0; }
    }
  </style>
</head>
<body>
  <div class="verdict-rail ${verdictTone}"></div>
  <header class="topbar">
    <div class="wrap">
      <div class="topbar-inner">
        <div class="brand-col">
          <div class="brand-mark">QA</div>
          <div class="title-block">
            <div class="title-row">
              <h1>${escapeXml(meta.app)}</h1>
              <span class="badge ${statusClass}">${overallStatus}</span>
              ${coverageHeaderBadge}
            </div>
            <div class="meta-strip">
              <span>环境 <code>${escapeXml(meta.env)}</code></span>
              <span class="sep">·</span>
              <span>分支 <code>${escapeXml(meta.branch)}</code></span>
              <span class="sep">·</span>
              <span>Commit <code>${escapeXml(meta.commit)}</code></span>
              <span class="sep">·</span>
              <span>${escapeXml(formatTimeShort(meta.generatedAt))}</span>
            </div>
          </div>
        </div>
        <div class="topbar-actions">
          <button type="button" class="btn primary" id="btn-copy-ai">🤖 复制 AI 诊断包</button>
          <a class="btn ghost" href="#sec-ai">静态 JSON</a>
        </div>
      </div>

      <nav class="subnav" aria-label="报告分区导航">
        <div class="nav-pills">
          <a class="nav-pill ${fingerprints.length > 0 ? 'alert' : ''}" href="#sec-triage">故障分诊 <span class="cnt">${summary.uniqueFingerprintCount}</span></a>
          ${warnings.length > 0 ? `<a class="nav-pill" href="#sec-warnings">非阻断告警 <span class="cnt">${safeNum(warnings.length)}</span></a>` : ''}
          ${coverage ? `<a class="nav-pill" href="#sec-coverage">覆盖对账</a>` : ''}
          ${tests.length > 0 ? `<a class="nav-pill" href="#sec-ledger">用例明细 <span class="cnt">${summary.total}</span></a>` : ''}
          ${recordings.length > 0 ? `<a class="nav-pill" href="#sec-recordings">录屏回放 <span class="cnt">${recordings.length}</span></a>` : ''}
          ${dimensionAudit ? `<a class="nav-pill" href="#sec-dimensions">维度特征池</a>` : ''}
          ${mindmap ? `<a class="nav-pill" href="#sec-mindmap">脑图</a>` : ''}
          <a class="nav-pill" href="#sec-ai">AI 数据契约</a>
        </div>
        <span class="meta-pill">Zero-LLM 确定性报告</span>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <!-- 1. First-Glance Verdict & Precision Telemetry Gauge -->
    <section class="verdict-card">
      <div class="verdict-top">
        <div>
          <div class="verdict-eyebrow">质量放行判定 · Quality Gate</div>
          <div class="verdict-title ${verdictTone}">${verdictHeadline}</div>
        </div>
        <div class="verdict-stat">
          <div class="verdict-pct">${summary.passRate === null ? 'N/A' : `${summary.passRate}%`}</div>
          <div class="verdict-ratio">${summary.passed} 通过 · ${summary.failed} 失败 · ${summary.skipped} 跳过（共 ${summary.total} 条）</div>
        </div>
      </div>

      <div class="gauge-track" aria-label="通过率分布条">
        ${passPct > 0 ? `<div class="gauge-seg pass" style="width:${passPct}%"></div>` : ''}
        ${failPct > 0 ? `<div class="gauge-seg fail" style="width:${failPct}%"></div>` : ''}
        ${skipPct > 0 ? `<div class="gauge-seg skip" style="width:${skipPct}%"></div>` : ''}
      </div>

      <div class="kpi-grid">
        <div class="kpi-cell">
          <span class="kpi-label">P0 阻断指纹</span>
          <span class="kpi-val ${summary.p0Count > 0 ? 'danger' : 'ok'}">${summary.p0Count}</span>
          <span class="kpi-meta">P1: ${summary.p1Count} · P2: ${summary.p2Count}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">确定性指纹去重</span>
          <span class="kpi-val">${summary.rawFailureCount} → ${summary.uniqueFingerprintCount}</span>
          <span class="kpi-meta">原始报错聚合为独立缺陷单</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">录屏与 R2 托管</span>
          <span class="kpi-val">${recordings.length}</span>
          <span class="kpi-meta">${r2Count > 0 ? `已上传 R2 ${r2Count} 段` : '本地相对路径可用'}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">总执行耗时</span>
          <span class="kpi-val">${formatDuration(summary.totalDurationMs)}</span>
          <span class="kpi-meta">静态 JSON · AI 直读就绪</span>
        </div>
      </div>
    </section>

    ${coverageSection}

    ${mindmapBanner}

    <!-- 2. Fault Triage Candidates -->
    <section class="panel" id="sec-triage">
      <div class="panel-head">
        <div>
          <h2>故障候选单（指纹去重）</h2>
          <p class="panel-sub">按严重度与命中频次排序，支持一键复制 Meegle Bug 文案与 R2 视频链接</p>
        </div>
        <div class="head-pills">
          <span class="meta-pill">独立指纹 <strong>${summary.uniqueFingerprintCount}</strong></span>
        </div>
      </div>
      ${
        fingerprints.length > 1
          ? `<div class="filter-bar">
              <div class="seg-group" id="fp-filter-group">
                <button type="button" class="seg-btn active" data-fp-sev="all">全部 (${fingerprints.length})</button>
                <button type="button" class="seg-btn" data-fp-sev="p0">P0 (${summary.p0Count})</button>
                <button type="button" class="seg-btn" data-fp-sev="p1">P1 (${summary.p1Count})</button>
                <button type="button" class="seg-btn" data-fp-sev="p2">P2 (${summary.p2Count})</button>
              </div>
              <input type="search" class="search-input" id="fp-search" placeholder="筛选指纹 / 标题 / 报错关键字…" />
            </div>`
          : ''
      }
      <div class="fp-list" id="fp-list">${fpRows}</div>
    </section>

    ${warningsSection}

    <!-- 3. Filterable Test Execution Ledger -->
    ${
      tests.length > 0
        ? `<section class="panel" id="sec-ledger">
      <div class="panel-head">
        <div>
          <h2>全部用例执行明细</h2>
          <p class="panel-sub">含状态、耗时微条与对应录屏直达</p>
        </div>
        <span class="meta-pill">共 ${tests.length} 条</span>
      </div>
      <div class="filter-bar">
        <div class="seg-group" id="ledger-filter-group">
          <button type="button" class="seg-btn active" data-st="all">全部 (${summary.total})</button>
          <button type="button" class="seg-btn" data-st="failed">失败 (${summary.failed})</button>
          <button type="button" class="seg-btn" data-st="passed">通过 (${summary.passed})</button>
          ${summary.skipped > 0 ? `<button type="button" class="seg-btn" data-st="skipped">跳过 (${summary.skipped})</button>` : ''}
        </div>
        <input type="search" class="search-input" id="ledger-search" placeholder="搜索测试用例中文标题 / 路由…" />
      </div>
      <div class="table-wrap">
        <table class="data-table" id="ledger-table">
          <thead><tr><th>状态</th><th>测试用例</th><th class="num">耗时</th><th class="num">录屏</th></tr></thead>
          <tbody>${ledgerRows}</tbody>
        </table>
      </div>
    </section>`
        : ''
    }

    <!-- 4. Recordings Gallery -->
    ${
      recordings.length > 0
        ? `<section class="panel" id="sec-recordings">
      <div class="panel-head">
        <div>
          <h2>自动化执行录屏回放</h2>
          <p class="panel-sub">支持本地直接播放、MP4 下载及 R2 在线链接复制</p>
        </div>
        <span class="meta-pill">${recordings.length} 段录屏</span>
      </div>
      <div class="rec-grid">
        ${recordings
          .map((r) => {
            const rRemote = safeExternalUrl(r.remoteUrl);
            const rLocal = safeRelativeMediaPath(r.relPath);
            if (!rRemote && !rLocal) return '';
            const recNorm = r.status === 'passed' ? 'passed' : r.status === 'skipped' ? 'skipped' : 'failed';
            const recLabel = STATUS_LABELS[recNorm] || r.status;
            const recTitle = formatHumanTitle(r.title) || r.title;
            const recOpenUrl = rRemote || rLocal || '';
            return `<div class="rec-card" data-video-title="${escapeXml(recTitle)}"${recOpenUrl ? ` data-video-url="${escapeXml(recOpenUrl)}"` : ''}>
          <div class="rec-head">
            <div class="rec-title">${escapeXml(recTitle)}</div>
            <span class="pill pill-${recNorm === 'passed' ? 'pass' : 'fail'}">${escapeXml(recLabel)}</span>
          </div>
          ${renderVideoElement(r)}
          <div class="rec-foot">
            <div class="rec-actions">
              <button type="button" class="btn primary" data-open-lightbox>⛶ 放大全屏</button>
              ${rLocal ? `<a class="btn ghost" href="${escapeXml(rLocal)}" download>⬇️ 下载</a>` : ''}
              ${
                rRemote
                  ? `<a class="btn accent" href="${escapeXml(rRemote)}" target="_blank" rel="noopener noreferrer">↗ 新窗口全屏</a>
                     <button type="button" class="btn ghost" data-copy-text="${escapeXml(rRemote)}">🔗 复制链接</button>`
                  : ''
              }
            </div>
          </div>
        </div>`;
          })
          .join('')}
      </div>
    </section>`
        : ''
    }

    ${dimSection}

    <!-- 5. Machine-Readable Static AI Data Contract -->
    <section class="panel ai-box" id="sec-ai">
      <div class="panel-head">
        <div>
          <h2>AI 静态数据契约（Static JSON Payload）</h2>
          <p class="panel-sub">完整静态数据内嵌于 <code>#qa-report-data</code>，可直接喂给任意 AI 分诊/提单，无需动态后端</p>
        </div>
        <div class="btn-group">
          <button type="button" class="btn primary" id="btn-copy-ai-2">🤖 复制精简 AI 诊断包</button>
          <button type="button" class="btn ghost" id="btn-copy-raw-json">📋 复制全量 JSON</button>
        </div>
      </div>
      <details>
        <summary style="cursor:pointer;font-size:12.5px;font-weight:500;color:var(--ink-2)">展开预览精简 AI 诊断数据包（与 triage-summary.json 对齐）</summary>
        <pre id="ai-packet-preview">${escapeXml(aiPacketJson)}</pre>
      </details>
    </section>
  </main>

  <div class="video-lightbox" id="qa-video-lightbox" role="dialog" aria-modal="true" aria-label="录屏放大预览" hidden>
    <div class="vlb-shell">
      <div class="vlb-head">
        <div class="vlb-title" id="vlb-title">录屏回放</div>
        <div class="vlb-controls">
          <div class="vlb-speed" id="vlb-speed" aria-label="播放倍速">
            <button type="button" class="vlb-chip" data-rate="0.5">0.5x</button>
            <button type="button" class="vlb-chip active" data-rate="1">1x</button>
            <button type="button" class="vlb-chip" data-rate="1.5">1.5x</button>
            <button type="button" class="vlb-chip" data-rate="2">2x</button>
          </div>
          <button type="button" class="vlb-btn" id="vlb-native-fs" title="尝试系统原生全屏（受 iframe 限制时请点右侧新窗口全屏）">⛶ 系统全屏</button>
          <a class="vlb-btn primary" id="vlb-popout" href="#" target="_blank" rel="noopener noreferrer">↗ 新窗口真全屏</a>
          <button type="button" class="vlb-btn close" id="vlb-close" aria-label="关闭">✕ 关闭 (Esc)</button>
        </div>
      </div>
      <div class="vlb-stage" id="vlb-stage">
        <video id="vlb-video" controls playsinline preload="metadata"></video>
      </div>
      <div class="vlb-hint" id="vlb-hint">提示：按 Esc 或点击空白区关闭；若报告站 iframe 禁用了系统原生全屏，点右上角「↗ 新窗口真全屏」即可全显示器播放。</div>
    </div>
  </div>

  <script type="application/json" id="qa-report-data">${jsonPayload}</script>
  <script type="application/json" id="qa-ai-packet">${aiPacketJson}</script>
  <script>
    (function () {
      function copyStr(text, btn) {
        if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
        const orig = btn.dataset.origLabel;
        if (btn._copyTimer) clearTimeout(btn._copyTimer);
        const done = function () {
          btn.textContent = '✅ 已复制';
          btn._copyTimer = setTimeout(function () { btn.textContent = orig; }, 1600);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
        } else {
          fallbackCopy(text, done);
        }
      }
      function fallbackCopy(text, cb) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (_) {}
        document.body.removeChild(ta);
        cb();
      }
      function getAiText() {
        const el = document.getElementById('qa-ai-packet');
        return el ? el.textContent || '' : '';
      }
      function getRawText() {
        const el = document.getElementById('qa-report-data');
        return el ? el.textContent || '' : '';
      }

      document.addEventListener('click', function (e) {
        const bugBtn = e.target.closest('[data-copy-bug]');
        if (bugBtn) {
          const idx = bugBtn.getAttribute('data-copy-bug');
          const src = document.querySelector('[data-bug-src="' + idx + '"]');
          if (src) copyStr(src.value, bugBtn);
          return;
        }
        const textBtn = e.target.closest('[data-copy-text]');
        if (textBtn) {
          copyStr(textBtn.getAttribute('data-copy-text') || '', textBtn);
          return;
        }
        if (e.target.closest('#btn-copy-ai') || e.target.closest('#btn-copy-ai-2')) {
          const btn = e.target.closest('button');
          copyStr(getAiText(), btn);
          return;
        }
        if (e.target.closest('#btn-copy-raw-json')) {
          copyStr(getRawText(), e.target.closest('button'));
          return;
        }
        const zoomBtn = e.target.closest('[data-open-lightbox]');
        if (zoomBtn) {
          const box = zoomBtn.closest('.video-frame, .rec-card');
          if (box) openVideoLightbox(box);
          return;
        }
      });

      // Built-in Theater Fullscreen Lightbox (works inside sandboxed iframes without allowfullscreen)
      var lightbox = document.getElementById('qa-video-lightbox');
      var vlbVideo = document.getElementById('vlb-video');
      var vlbTitle = document.getElementById('vlb-title');
      var vlbPopout = document.getElementById('vlb-popout');
      var vlbHint = document.getElementById('vlb-hint');
      var vlbClose = document.getElementById('vlb-close');
      var vlbNativeFs = document.getElementById('vlb-native-fs');
      var vlbSpeed = document.getElementById('vlb-speed');
      var vlbStage = document.getElementById('vlb-stage');
      var activeInlineVideo = null;
      var defaultHintText = vlbHint ? vlbHint.textContent : '';

      function resolveVideoSrc(box, inlineVid) {
        var attrUrl = box ? box.getAttribute('data-video-url') || '' : '';
        var src = '';
        if (inlineVid) {
          src = inlineVid.currentSrc || '';
          if (!src) {
            var sEl = inlineVid.querySelector('source[src]');
            if (sEl) src = sEl.getAttribute('src') || '';
          }
        }
        return src || attrUrl;
      }

      function setLightboxRate(rate) {
        if (!vlbVideo) return;
        vlbVideo.playbackRate = rate;
        if (vlbSpeed) {
          vlbSpeed.querySelectorAll('[data-rate]').forEach(function (b) {
            b.classList.toggle('active', Number(b.getAttribute('data-rate')) === rate);
          });
        }
      }

      function openVideoLightbox(box) {
        if (!lightbox || !vlbVideo) return;
        var inlineVid = box.querySelector('video');
        var src = resolveVideoSrc(box, inlineVid);
        if (!src) return;
        var title = box.getAttribute('data-video-title') || '录屏回放';
        var popoutUrl = box.getAttribute('data-video-url') || src;
        var startAt = inlineVid && Number.isFinite(inlineVid.currentTime) ? inlineVid.currentTime : 0;
        var wasPlaying = inlineVid ? !inlineVid.paused : false;
        if (inlineVid) {
          try { inlineVid.pause(); } catch (_) {}
        }
        activeInlineVideo = inlineVid || null;
        if (vlbTitle) vlbTitle.textContent = title;
        if (vlbPopout) {
          vlbPopout.setAttribute('href', popoutUrl);
          vlbPopout.style.display = popoutUrl ? '' : 'none';
        }
        if (vlbHint) {
          vlbHint.textContent = defaultHintText;
          vlbHint.classList.remove('warn');
        }
        lightbox.hidden = false;
        document.body.style.overflow = 'hidden';
        if (vlbVideo.getAttribute('src') !== src) {
          vlbVideo.setAttribute('src', src);
          vlbVideo.load();
        }
        setLightboxRate(1);
        var seekAndPlay = function () {
          try {
            if (startAt > 0 && Number.isFinite(vlbVideo.duration) && startAt < vlbVideo.duration) {
              vlbVideo.currentTime = startAt;
            }
          } catch (_) {}
          if (wasPlaying || startAt === 0) {
            var p = vlbVideo.play();
            if (p && typeof p.catch === 'function') p.catch(function () {});
          }
        };
        if (vlbVideo.readyState >= 1) {
          seekAndPlay();
        } else {
          vlbVideo.addEventListener('loadedmetadata', seekAndPlay, { once: true });
        }
      }

      function closeVideoLightbox() {
        if (!lightbox || lightbox.hidden) return;
        var t = vlbVideo && Number.isFinite(vlbVideo.currentTime) ? vlbVideo.currentTime : 0;
        if (vlbVideo) {
          try { vlbVideo.pause(); } catch (_) {}
        }
        if (document.fullscreenElement && document.exitFullscreen) {
          try { document.exitFullscreen().catch(function () {}); } catch (_) {}
        }
        if (activeInlineVideo && t > 0) {
          try { activeInlineVideo.currentTime = t; } catch (_) {}
        }
        activeInlineVideo = null;
        lightbox.hidden = true;
        document.body.style.overflow = '';
      }

      document.addEventListener('dblclick', function (e) {
        var vid = e.target.closest('.video-frame video, .rec-card video');
        if (!vid) return;
        var box = vid.closest('.video-frame, .rec-card');
        if (box) openVideoLightbox(box);
      });

      if (vlbClose) vlbClose.addEventListener('click', closeVideoLightbox);
      if (lightbox) {
        lightbox.addEventListener('click', function (e) {
          if (e.target === lightbox || e.target === vlbStage) closeVideoLightbox();
        });
      }
      if (vlbSpeed) {
        vlbSpeed.addEventListener('click', function (e) {
          var b = e.target.closest('[data-rate]');
          if (!b) return;
          setLightboxRate(Number(b.getAttribute('data-rate')) || 1);
        });
      }
      if (vlbNativeFs) {
        vlbNativeFs.addEventListener('click', function () {
          var notifyBlocked = function () {
            if (!vlbHint) return;
            vlbHint.textContent = '当前报告页运行在受限 iframe 中，浏览器已禁用系统原生全屏；当前已是满窗放大模式，如需铺满整个显示器请点击右上角「↗ 新窗口真全屏」。';
            vlbHint.classList.add('warn');
          };
          if (!vlbVideo) return notifyBlocked();
          try {
            if (typeof vlbVideo.requestFullscreen === 'function') {
              var res = vlbVideo.requestFullscreen();
              if (res && typeof res.catch === 'function') res.catch(notifyBlocked);
              return;
            }
            if (typeof vlbVideo.webkitEnterFullscreen === 'function') {
              vlbVideo.webkitEnterFullscreen();
              return;
            }
          } catch (_) {}
          notifyBlocked();
        });
      }
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && lightbox && !lightbox.hidden) {
          closeVideoLightbox();
        }
      });

      // Fault triage filter
      var fpSev = 'all';
      var fpQuery = '';
      function applyFpFilter() {
        var cards = document.querySelectorAll('#fp-list .fp-card');
        cards.forEach(function (card) {
          var okSev = fpSev === 'all' || card.getAttribute('data-sev') === fpSev;
          var okQ = !fpQuery || (card.getAttribute('data-search') || '').indexOf(fpQuery) !== -1;
          card.style.display = okSev && okQ ? '' : 'none';
        });
      }
      var fpGrp = document.getElementById('fp-filter-group');
      if (fpGrp) {
        fpGrp.addEventListener('click', function (e) {
          var b = e.target.closest('[data-fp-sev]');
          if (!b) return;
          fpSev = b.getAttribute('data-fp-sev') || 'all';
          fpGrp.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
          applyFpFilter();
        });
      }
      var fpInput = document.getElementById('fp-search');
      if (fpInput) {
        fpInput.addEventListener('input', function () {
          fpQuery = (fpInput.value || '').trim().toLowerCase();
          applyFpFilter();
        });
      }

      // Execution ledger filter
      var ldStatus = 'all';
      var ldQuery = '';
      function applyLedgerFilter() {
        var rows = document.querySelectorAll('#ledger-table tbody tr');
        rows.forEach(function (row) {
          var okSt = ldStatus === 'all' || row.getAttribute('data-status') === ldStatus;
          var okQ = !ldQuery || (row.getAttribute('data-search') || '').indexOf(ldQuery) !== -1;
          row.style.display = okSt && okQ ? '' : 'none';
        });
      }
      var ldGrp = document.getElementById('ledger-filter-group');
      if (ldGrp) {
        ldGrp.addEventListener('click', function (e) {
          var b = e.target.closest('[data-st]');
          if (!b) return;
          ldStatus = b.getAttribute('data-st') || 'all';
          ldGrp.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
          applyLedgerFilter();
        });
      }
      var ldInput = document.getElementById('ledger-search');
      if (ldInput) {
        ldInput.addEventListener('input', function () {
          ldQuery = (ldInput.value || '').trim().toLowerCase();
          applyLedgerFilter();
        });
      }
    })();
  </script>
</body>
</html>
`;
}
