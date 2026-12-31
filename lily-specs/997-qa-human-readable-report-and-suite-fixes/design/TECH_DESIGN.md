# 技术方案：QA 报告人话诊断与套件防漏报修复

> Feature：997 | Profile：standard | 状态：approved（已全部吸纳独立架构评审 5 项 P1 + 3 项 P2 修订条件） | 负责人：FengShangjie
> 有效需求与 AC 来源：本文「1. 需求依据与验收」（来自 2026-12-31 Review 确认与 `/lily-auto-design` 显式授权） | 模板来源：standard（沿用 `lily-qa` 既有技术方案结构）

[返回需求简报](../BRIEF.md) · [设计评审报告](../review/design_review.md) · [代码评审报告](../review/code_review.md)

---

## 1. 需求依据与验收（AC-01 ~ AC-06）

### 1.1 背景与目标

基于对 `lily-qa` 框架与 `lily-qa-suites` 实测产物的全量 Review，本次以最小必要改动同时解决 **报告可读性** 与 **5 项真实工程漏洞**，不做规则堆叠（`lily/src/verify-spec.mjs` 保持 0 改动）、不弱化任何线上真实缺陷断言：

- **让跑出的问题人 3 秒看懂**：故障卡片直接呈现「**问题结论 / 业务影响 / 处理建议**」，底部明细表状态与报错全面中文化，视频条显示可读标签而非哈希文件名；原始 `expect(...)` diff、脚本路径、指纹、堆栈全部收敛到折叠栏与 `#qa-report-data` 静态 JSON（供研发与 AI 零损失消费）。
- **根治 5 项套件与取证缺陷**：修复响应式审计 `i.code`→`i.type` 假绿漏洞、裂图与软 404 分级误判、复现步骤重复与顺序倒置、`sampleUrls` 尾部反斜杠与裸域名污染、竞品目录号红线未断言及多项目结果 JSON 互覆盖。

### 1.2 可判定验收标准

| AC | 验收项 | 可判定通过条件 |
|---|---|---|
| **AC-01** | 报告 3 秒读懂人话诊断卡 | `renderer.mjs` 对 404 死链、图片裂图、软 404/状态码异常、响应式布局溢出、交互/加载超时、页面 5xx 等常见失败确定性输出「问题 / 影响 / 建议」三行中文结构；主视图（`.fp-msg`、明细表 `.row-err`）不再裸露 `expect(received).toEqual(expected)` diff；状态列展示中文「通过 / 失败 / 跳过」；视频条展示可读标题而非哈希文件名；折叠栏与 `#qa-report-data` 保留完整原始信息供研发与 AI 读取。 |
| **AC-02** | 故障分类与严重度精准化 | `fingerprint.mjs` 将裂图（含 `img#...` / `裂图` / `broken_img` / `brokenImgs` / `naturalWidth === 0`）稳定归为 `legacy_data` + `P1`；将软 404（预期 `404` 实际 `200`）稳定归为 `seo_perf` + `P1`；真实 404 死链与 5xx 仍严格保持 `code_bug` + `P0`；回归既有单测全部兼容。 |
| **AC-03** | 复现步骤去重保序与 URL 清洗 | `qa-visual-hud.mjs` 在 `visualHighlightAndClickLink` 中捕获点击前真实页面 URL 作为 `fromUrl` 并在点击前记录 `click` 语义（避免 `goto 404` 倒置排在 `click` 之前）；`fingerprint.mjs` 在已有 `[QA_STEP]` 的 `click` 步骤覆盖同目标 URL 时不再由 `[404 LIST]` 重复追加，且 `extractReproStepsAndUrls` 清洗 URL 尾部反斜杠/引号并过滤无意义裸 origin（仅在存在更具体同源路径时过滤）。 |
| **AC-04** | 修复响应式审计 `i.code`→`i.type` 假绿漏洞 | `fp02-navigation.spec.ts` 与 `fp15-16-shop-infra-viewports.spec.ts` 改为读取 `auditPageWithScroll` 真实输出的 `i.type`（并直接透传 `i.message` 作为失败原因），实测能真实捕获线上浮窗/窄屏横向溢出并带红框视频留证，不再空数组假通过。 |
| **AC-05** | 补齐裂图/脏字断言文案与竞品号红线 | 套件中 `brokenImgs` / `dirty` 断言统一带清晰中文说明（明确暴露裂图数量与页面路径）；`FP-06.B01` 实测搜索竞品目录号（如 `94063A326`）时零结果恢复区不把竞品目录号原文拼入推荐/文案或报错。 |
| **AC-06** | 多项目结果隔离与全量验证闭环 | `lily-qa-suites/package.json` 为 `www.lily-bearing.com` 与 `lily-ai-service` 分别隔离 JSON 结果路径（支持 `LILY_QA_RESULTS_FILE` 环境变量）并提供便捷报告脚本；`lily-qa` 单测全绿（含新增人话诊断/分级/清洗单测）、`lily-qa sync` 同步完成、`verify-spec` 0 错 0 警、`check-coverage` 100% 对齐，实跑核心回归验证新版报告与 R2 视频。 |

### 1.3 不做范围（MVP 边界）

- 不接入任何运行态 LLM 来重写报错（坚守 Zero-LLM 确定性原则）。
- 不修改 `lily/src/verify-spec.mjs`（坚守零规则堆叠）。
- 不修改被测主站源码（`lily-site` / `lily-php-service` / `lily-ai-service`），只报告真实线上缺陷。
- 未经用户授权不执行 `git commit` / `git push`。

---

## 2. 架构与数据流设计

```mermaid
flowchart LR
    subgraph Suite["业务测试套件 (lily-qa-suites)"]
        SPEC["patrol/*.spec.ts<br/>i.type 响应式 + 竞品号红线 + 清晰中文断言"]
        HUD["shared/qa-visual-hud.mjs<br/>click 先记真实 fromUrl → 再触发跳转"]
        CFG["playwright.config.ts<br/>LILY_QA_RESULTS_FILE 按项目隔离"]
        SPEC --> HUD
        SPEC --> CFG
    end

    subgraph Engine["确定性报告与分诊引擎 (lily-qa)"]
        FP["fingerprint.mjs<br/>URL 清洗 + 步骤去重<br/>裂图/软404/死链精准分级"]
        DIAG["renderer.mjs: formatHumanDiagnosis()<br/>0-LLM 规则提取 问题/影响/建议"]
        RENDER["renderer.mjs: renderReportHtml()<br/>人话卡片 + 中文明细表 + 研发折叠栏"]
        FP --> DIAG --> RENDER
    end

    subgraph Output["人机双读产物"]
        HTML["index.html<br/>3秒读懂人话视图 + 折叠研发信息"]
        JSON["#qa-report-data & triage-summary.json<br/>完整原始数据供 AI 零损失消费"]
    end

    CFG -->|playwright-results-*.json| FP
    RENDER --> HTML
    FP --> JSON
```

---

## 3. 核心模块与供评审的代码设计

### 3.1 `lily/src/qa-visual-hud.mjs`：修正点击步骤顺序与 `fromUrl`

**现有问题**：
1. `visualHighlightAndClickLink`（第 310–331 行）先触发 `locator.click()`，此时 `attachQaHudListener` 的 `page.on('response')` 先打印了 `[QA_STEP] {"action":"goto","url":".../yrt-rotary-table-bearings/","status":404}`，等导航完成后才打印 `[QA_STEP] {"action":"click",...}`，导致复现步骤里“打开 404 页”排在“点击链接”之前。
2. `fromUrl` 传的是 `baseUrl`（裸域名 `https://www.lily-bearing.com`），丢失了点击时的真实来源页（`/zh-cn/`）。

**拟议代码（设计示意）**：

```js
// 位置：lily/src/qa-visual-hud.mjs :: visualHighlightAndClickLink
const beforeClickUrl = page.url();
// 在真正点击前先记下点击来源，点击拿到响应状态后再补记落地状态（避免与 response 监听倒置）
const [navRes] = await Promise.all([
  page
    .waitForResponse(
      (r) => r.request().isNavigationRequest() && r.request().frame() === page.mainFrame(),
      { timeout: 25_000 },
    )
    .catch(() => null),
  locator.click({ force: true }),
]);
// attachQaHudListener 对刚刚由 click 触发的同目标 goto 去重由 fingerprint.mjs 统一归并，
// 或在此记录完整 fromUrl = beforeClickUrl，让排序/归并清晰可追溯：
logQaStep({
  action: 'click',
  label: found.text || targetPath,
  target: targetPath,
  fromUrl: beforeClickUrl,
  toUrl: page.url(),
  status: status || null,
});
```

> **设计取舍**：不在 `attachQaHudListener` 中引入跨异步共享可变标志位（避免并发竞态），而是让 `visualHighlightAndClickLink` 正确输出 `fromUrl: beforeClickUrl`，由 `fingerprint.mjs` 在提取 `reproSteps` 时做确定性的顺序整理与同目标去重：当 `click(toUrl=X)` 紧跟在 `goto(url=X)` 之后时，将冗余的落地 `goto(url=X)` 合并进该 `click` 步骤，从而呈现出最自然的 **`1. 打开页面 /zh-cn/ (HTTP 200) → 2. 点击链接「精密旋转台」→ .../yrt-rotary-table-bearings/ (HTTP 404)`**！

### 3.2 `lily/src/report/fingerprint.mjs`：精准分级、URL 清洗与步骤去重

**变更点 1：裂图与软 404 精准分类与定级**

```js
// 位置：lily/src/report/fingerprint.mjs :: suggestFailureCategory & suggestSeverity
export function suggestFailureCategory({ message = '', errorCode = '' }) {
  const text = `${errorCode} ${message}`.toLowerCase();
  // 1) 裂图与媒体数据异常（覆盖 img#...、中文「裂图」、broken_img、brokenImgs、naturalWidth=0）
  if (/dim_orphan_key|naturalwidth\s*===?\s*0|fake_200_broken_image|broken_image|broken_img|brokenimgs|裂图|图片无法加载|img#[^(\s]+\([^)]*src=|oversize_image|broken_recommendation/.test(text)) {
    return 'legacy_data';
  }
  // 2) 响应式布局与视觉遮挡
  if (/page_horizontal_overflow|viewport_horizontal_overflow|action_occluded|action_clipped|text_overlap|text_crowding_crushed|missing_mobile_viewport_meta|modal_footer_clip|整页横向溢出|浮窗异常|390x844 异常|320x568 异常/.test(text)) {
    return 'layout_ui';
  }
  // 3) SEO 软 404（预期 404 却返回 200）与核心 SEO/性能告警
  const isSoft404 =
    /预期返回\s*http\s*404[^0-9]*实际返回\s*http\s*200/i.test(text) ||
    (/expected[^0-9]*404/i.test(text) && /received[^0-9]*200/i.test(text));
  if (isSoft404 || /noindex|lcp|ttfb|cls|loading="lazy"|hero_image_lazy|hreflang|canonical|html_size_budget/.test(text)) {
    return 'seo_perf';
  }
  // 4) 超时/脆弱定位器
  if (/timeout\s+(?:of\s+)?\d+ms\s+exceeded|strict mode violation|locator resolved to|waiting for locator/.test(text)) {
    return 'flaky_test';
  }
  return 'code_bug';
}
```

- **边界与兼容核对**：
  - `Expected HTTP 200 but received 404` → 不命中 `isSoft404` → 仍为 `code_bug` + `P0`（不放水真实 404 死链）。
  - `预期返回 HTTP 404，实际返回 HTTP 200` → 命中 `isSoft404` → `seo_perf` + `P1`（不虚报为线上挂机 P0）。
  - `img#big-logo(alt="Logo", src="", ...)` 或 `页面存在 1 张裂图` → 命中 `legacy_data` + `P1`。
  - `500/502/503` → 在 `suggestSeverity` 中仍优先判定 `P0`。

**变更点 2：URL 清洗与步骤归并**

```js
// 1) URL 清洗：剥离尾部反斜杠、引号、逗号、分号与括号；若已有带路径的同源 URL，则去掉纯 origin（如 https://www.lily-bearing.com）
function cleanExtractedUrl(raw) {
  return String(raw || '')
    .trim()
    .replace(/[\\.,;'"`)\]]+$/g, '');
}

// 2) 当 [QA_STEP] 已存在 steps 时，仅对不重复目标 URL 的 [404 LIST] 做补充，避免重复两条「点击 精密旋转台」
// 3) 归并紧邻的 goto(url=X, status=S) + click(toUrl=X, status=S) -> 保留后者 click（携带完整来源、文案与落地状态），顺序自然正确
```

### 3.3 `lily/src/report/renderer.mjs`：0-LLM「3 秒读懂」人话诊断引擎

新增纯函数 `formatHumanDiagnosis(fp)`，返回 `{ summary: string, impact: string, suggestion: string }`，并同时提供简短单行摘要 `formatShortError(rawMessage, steps)` 给底部明细表使用：

| 匹配模式（确定性优先级） | `summary`（问题结论） | `impact`（业务影响） | `suggestion`（处理建议） |
|---|---|---|---|
| **站内 404 死链**（404 链接数组 / `click` 步骤 `status=404`） | 页面存在死链：点击「`label`」跳转 `url` 返回 **HTTP 404**（若有多个写“等 N 条”） | 访客点击页面入口直接落入 404 报错页，中断浏览或选型流程 | 检查入口链接拼写，修正指向或补建对应语种页面 |
| **图片裂图**（`broken_img` 步骤 / `img#...` / `brokenImgs`） | 页面发现 **N 张图片无法加载**（首个：`img摘要`，地址 `src/data-src`） | 页面出现破图图标，影响视觉呈现与品牌信任度 | 检查该图片 `src`/懒加载属性及图床 CDN 文件是否可访问 |
| **SEO 软 404**（预期 404 实际 200） | 不存在的路径 `url` 实际返回 **HTTP 200**（预期 **HTTP 404**） | 属于典型 SEO 软 404，易生成大量空壳页被搜索引擎误收录 | 路由/标签不存在时返回真实 HTTP 404，或为空列表页加 `noindex` |
| **页面状态码异常 / 5xx**（`预期返回 HTTP X，实际返回 HTTP Y` 或 `500/502/503`） | 访问 `url` 返回异常状态码 **HTTP Y**（预期 **X**） | 页面服务异常或网关拦截配置不符，用户无法正常打开 | 查看服务端/网关错误日志定位状态码来源并修复 |
| **响应式横向溢出 / 遮挡**（`PAGE_HORIZONTAL_OVERFLOW` / `ACTION_CLIPPED` / `ACTION_OCCLUDED` / `整页横向溢出`） | 布局异常：提取中文明细（如 `整页横向溢出：scrollWidth=1220px > viewport=1200px (+20px)｜罪魁元素: ...`） | 小屏或非全屏窗口出现横向滚动条，右侧内容或按钮可能被裁切/遮挡 | 排查触发元素的固定宽度或定位样式，补充响应式断点适配 |
| **执行 / 交互超时**（`Test timeout` / `Timeout Nms exceeded`） | 页面加载或交互超过 **Ns** 未出现预期结果 | 可能由线上响应慢、接口限流或页面元素改版引起 | 回看下方录屏确认是线上性能/限流问题，还是页面改版导致定位失效 |
| **其他断言失败（通用兜底）** | 去掉 `expect(received)...` Diff 噪声，保留首行中文/自定义错误说明（截断 ≤180 字） | 触发自动化验收规则不通过，需核对实际页面状态 | 结合下方复现步骤、录屏及折叠区「研发排查信息」定位根因 |

**展示细节同步升级**：
1. 故障卡片 `.fp-msg` 替换为结构化诊断块 `.fp-diag`（清晰的三行标签：`问题` / `影响` / `建议`），色阶克制易扫读。
2. 底部明细表状态列显示中文 `通过` / `失败` / `跳过`（保留 `data-status="passed|failed|skipped"` 不影响筛选 JS）；错误列显示 `formatShortError(...)` 一句话摘要，不再显示裸 Diff。
3. 故障卡片内视频栏显示 `故障复现录屏`（多段时标 `故障复现录屏 #1`）而非 `media/fp_xxx.mp4` 哈希路径；`buildBugReportMarkdown` 首段也带上「一句话结论」方便直接粘贴进 Meegle 提单。
4. **AI 契约与向后兼容**：`#qa-report-data` 和 `triage-summary.json` 仍保留完整 `title / normalizedMessage / message / stackExcerpt / file / fingerprint / reproSteps`，同时向 `triage-summary.json` 增量附加 `humanSummary` 字段，做到人类与 AI 双赢。

### 3.4 `lily-qa-suites`：修复 5 项套件缺陷

| 缺陷 | 涉及文件 | 具体改动 |
|---|---|---|
| **1. 响应式 `i.code` 假绿** | `patrol/fp02-navigation.spec.ts`<br>`patrol/fp15-16-shop-infra-viewports.spec.ts` | 将 `i.code === ...` 修正为 `i.type === ...`（并同步覆盖 `PAGE_HORIZONTAL_OVERFLOW` / `MISSING_MOBILE_VIEWPORT_META` / `ACTION_CLIPPED`），失败消息直接携带 `blockingIssues.map(i => i.message).join(' ; ')`，让人一眼看清溢出像素与罪魁元素。 |
| **2. 裂图/脏字断言无语义说明** | `patrol/fp01..fp14`（共 18 处 `brokenImgs` 与 19 处 `dirty`） | 在 `contracts/helpers.ts` 封装极简纯断言助手或直接在 `expect(integrity.brokenImgs, \`页面 ${page.url()} 发现 ${integrity.brokenImgs.length} 张裂图\`).toEqual([])`，保证任何裂图失败都携带清晰中文页面与数量说明。 |
| **3. 竞品目录号零回显红线** | `patrol/fp06-search.spec.ts` (`FP-06.B01`) | 在 `FP-06.B01` 补测访问 `/sr/?q=94063A326`（McMaster 竞品号），验证状态 `<500`、不白屏，且页面正文/推荐区不把未授权竞品目录号当本公司型号卡片展示（先在线上探测实际响应，确保契约与真实产品规则一致后再定断言）。 |
| **4. 同步更新后的 `shared/qa-visual-hud.mjs`** | `lily-qa-suites/shared/qa-visual-hud.mjs` | 通过 `lily-qa scaffold-suite` 或同步拷贝更新 `shared/qa-visual-hud.mjs`，确保 `fromUrl` 修正生效。 |
| **5. 多项目结果 JSON 隔离** | `playwright.config.ts`<br>`package.json` | `playwright.config.ts` 的 json reporter 路径改为 `process.env.LILY_QA_RESULTS_FILE || 'artifacts/playwright-results.json'`；`package.json` 为 `test:ai-reply*` 指定 `LILY_QA_RESULTS_FILE=artifacts/playwright-results-ai.json`，避免覆盖主站结果，并补充 `report:site` 一键生成报告脚本。 |

### 3.5 架构评审补充约束（全部纳入本次实施）

1. **响应式 `isMobile` 与 `scrollStops` 修正（C-01）**：`fp15-16` 为 9 条移动/窄屏用例显式传入 `isMobile: true`，并将 `fp02` 与 `fp15-16` 的无效参数 `stops`/`pauseMs`/`label` 修正为 `scrollStops`；断言消息格式为 `[${i.type}] ${i.message}`。
2. **分级与主判防误判边界（C-02）**：裂图正则覆盖有无 `id` 的 `img(?:#[^(\s]+)?\([^)]*alt=[^)]*src=`；软 404 正则加 `\b` 词边界并显式排除 `/preview|unauth|无鉴权|路径穿越|阻断|guard/i`（确保鉴权失效仍为 `P0 code_bug`）；`formatHumanDiagnosis` 以 `fp.message` 为主判，兼容 `["404 https://..."]` 字符串数组死链。
3. **归并、EN 首页保留与 HUD 既有 Bug（C-03 & P2-1）**：`goto + click` 按归一化 URL 归并（保留最高严重度状态码）；裸 origin 过滤仅剥离 `/^https?:\/\/[^/]+$/`（严禁误删 `https://domain/`）；URL 清洗剔除尾部 `\` 和 `}`；修复 `qa-visual-hud.mjs:238` `targetPath` → `pathToMatch` 及 `helpers.ts:238` `actionText` → `action` + `tone: 'error'`。
4. **纯文本 XSS 护栏与截断前摘要（C-04 & P2-2）**：`formatHumanDiagnosis` / `formatShortError` 仅返回纯文本，统一经 `escapeXml()` 渲染并纳入 `data-search`；`index.mjs` 在截断 `message`（260 字）前基于完整报错计算 `shortMessage`；同步中文化 `#sec-recordings` 状态标签；保留 `formatHumanError` 兼容导出并更新 `report-builder.test.mjs` 新 DOM 断言。
5. **套件安全落地（C-05 & P2-3）**：直接拷贝更新 `shared/qa-visual-hud.mjs`（同步更新 `scaffold.mjs` 模板支持 `LILY_QA_RESULTS_FILE`）；`brokenImgs`/`dirty` 保持内联 `expect(..., msg).toEqual([])` 满足 `verify-spec`；`FP-06.B01` 经 `waitForSearchReady` 等待 `#sk-zero` 或结果列表就绪后再校验 `.sk-zero-grid` 禁回显竞品目录号 `94063A326`；`package.json` 的 `report:site` 使用相对路径 `node ../lily-qa/lily/bin/lily-qa.mjs`。

---

## 4. 变更文件清单与验证计划

### 变更清单

- **修改** `lily-qa/lily/src/qa-visual-hud.mjs`：`visualHighlightAndClickLink` 传入点击前真实 `page.url()`。
- **修改** `lily-qa/lily/src/report/fingerprint.mjs`：裂图/软 404 精准分类分级、URL 尾字符与裸 origin 清洗、复现步骤去重与 `goto+click` 合并保序。
- **修改** `lily-qa/lily/src/report/renderer.mjs`：`formatHumanDiagnosis`、`formatShortError`、三行诊断卡样式、明细表中文状态、可读视频标题、Meegle 文案人话结论。
- **修改** `lily-qa/lily/src/report/index.mjs`：`triage-summary.json` 增补 `humanSummary`；`testEntries` 携带 `shortMessage`。
- **修改** `lily-qa/lily/test/report-builder.test.mjs`：新增覆盖 AC-01 ~ AC-03 的单元测试（404 死链、裂图 P1、软 404 P1、溢出 P1、步骤去重保序、URL 反斜杠清洗、明细表中文状态）。
- **修改** `lily-qa-suites/playwright.config.ts` & `package.json`：按项目隔离 JSON 结果路径。
- **修改** `lily-qa-suites/suites/www.lily-bearing.com/patrol/*.spec.ts`：修复 `i.code`→`i.type`、补齐裂图/脏字中文说明、补齐 `FP-06.B01` 竞品号边界检查、同步 `shared/qa-visual-hud.mjs`。

### 验证计划

1. `cd /Users/sondge/git/lily-ops/lily-qa && npm run lily:test` 全量单测通过 + `node lily/bin/lily-qa.mjs sync` 同步运行时。
2. `git diff --stat -- lily/src/verify-spec.mjs` 确认 0 改动。
3. `cd /Users/sondge/git/lily-ops/lily-qa-suites` 执行 `verify-spec`（0 错 0 警）+ `check-coverage --listed --routes --strict-types`（100% 对齐）。
4. 实跑核心回归（覆盖 404 死链、裂图、软 404、15 条多视口响应式审计、搜索竞品号边界、聊天挂件），生成新版 HTML 报告并上传 R2 录屏，逐项核验 AC-01 ~ AC-06 真实页面与渲染输出。
