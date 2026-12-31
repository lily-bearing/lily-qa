# 技术方案：QA 用例防偷懒与覆盖对账机制

> Feature：998 | Profile：standard | 状态：draft（已按 Round 1 架构评审 P0-1 & P1-1~P1-5 修订） | 负责人：FengShangjie
> 需求来源：[spec/PRD.md](../spec/PRD.md)（AC-01 ~ AC-06） | 模板来源：standard（沿用 `lily-qa` 既有技术方案结构）

[返回需求简报](../BRIEF.md) · [产品需求文档](../spec/PRD.md) · [设计评审报告](../review/design_review.md)

## 1. 设计原则与架构总览

本方案严格遵循 **MVP 与零规则堆叠（Zero Rule Stacking）** 第一性原理：不在 `verify-spec.mjs`（也不在 `check-coverage.mjs`）里堆砌脆弱的静态 JS/TS 解析正则，也不为每个业务页面发明窄口径断言封装，只用 **3 个最小正交机制** 根治用例漏测、偷懒打包、弱交互假绿与告警被吞：

1. **单一真源 + 机械 1:1 对账**：复用 `qa-mindmap.json` 承载「功能点 → 5 类用例（含显式 `na + naReason`）」，新增确定性 CLI `lily-qa check-coverage` 对照静态 `.spec.ts` / Playwright 原生 `--list --reporter=json`（`--listed`）/ 运行态 `playwright-results.json`（`--results`）与路由清单执行 1:1 机械核对，缺项/打包/虚标即以退出码 `1` 阻断。
2. **单一通用交互原语 + 行为变异反证**：新增 `shared/act-and-observe.mjs`（`before → act → assertDelta` + 自动 `[QA_STEP]`），用统一交互状态差契约与 Gate 2 故障注入替代脆弱正则规则。
3. **Playwright 原生对齐**：要求 1 叶子/1 页面 = 1 独立 `test()`，报告管线原生消费 `testInfo.annotations`（`type: 'qa-warning'`）并渲染专属告警区与覆盖对账徽章。

```mermaid
flowchart LR
    subgraph Planning["规划与确认（单一真源）"]
        M["qa-mindmap.json<br/>root → Feature → 5类叶子/na"]
        R["routes inventory<br/>(可选 .json/.txt 路由清单)"]
    end

    subgraph Authoring["自动化编写（零规则堆叠）"]
        S["*.spec.ts<br/>1 叶子 = 1 test()<br/>actAndObserve + annotations"]
        P["shared/act-and-observe.mjs<br/>(scaffold 自动同步)"]
        S --> P
    end

    subgraph Gates["确定性 0-Token 门禁"]
        CC["lily-qa check-coverage<br/>--specs / --listed / --results"]
        VS["lily-qa verify-spec<br/>(零新增正则规则)"]
        PW["Playwright JSON<br/>(--list 展开 / 运行态 results)"]
    end

    subgraph Reporting["可视化与 AI 静态报告"]
        RP["lily-qa report --coverage"]
        HTML["index.html + triage-summary.json<br/>故障指纹 + 非阻断告警 + 覆盖徽章"]
    end

    M --> CC
    R --> CC
    S --> CC
    S --> VS
    PW --> CC
    PW --> RP
    CC -->|coverage.json| RP
    RP --> HTML
```

## 2. 数据契约与向后兼容设计

### 2.1 `qa-mindmap.json` 扩展字段（`lily/src/mindmap/schema.mjs`）

在完全保留旧版节点结构（`id / label / note / icon / priority / status / collapsed / children`）的前提下，增加 4 个可选字段并扩展 `status` 枚举：

| 字段 | 类型 | 允许值 / 约束 | 默认值 | 说明 |
|---|---|---|---|---|
| `status` | `string \| null` | 新增 `'na'`（共 `done\|wip\|risk\|pass\|fail\|na`） | `null` | `na` 表示该用例类型对当前功能点确实不适用 |
| `naReason` | `string \| null` | 当 `status === 'na'` 时**必填非空**，否则抛 `MINDMAP_NA_REASON_REQUIRED` | `null` | 防止 AI 用无理由 `na` 敷衍跳过 |
| `caseType` | `string \| null` | `positive \| boundary \| interaction \| security_tracking \| layout_seo` | `null` | 5 大通用测试类型；非法值抛 `MINDMAP_INVALID_CASE_TYPE` |
| `nodeKind` | `string \| null` | `feature \| case` | `null` | 显式标注功能点节点与用例叶子；`feature` 节点自动触发全子树 5 类完备检查 |
| `routes` | `string[]` | 由 `raw.routes`（数组）或 `raw.route`（单字符串）归一化而来 | `[]` | 关联的页面路由路径，供 `check-coverage --routes` 对账 |

**容量与样式**：将 `MAX_NODES` 从 `400` 调整为 `1200`（`MAX_DEPTH = 10` 不变），满足大型站点 150~300+ 粒度用例树需求（超大型站点仍建议在参考文档中引导按业务域拆图或用 `four-way` 布局以避免 2x Canvas 导出超限）。`svg.mjs` 与 `html.mjs` 在 `STATUS_STYLE` 中补充 `na: { bg: '#f1f5f9', fg: '#64748b', label: 'N/A' }`。

### 2.2 `check-coverage` 输出契约（`coverage.json`）

```json
{
  "ok": true,
  "checkedAt": "2026-12-29T10:00:00.000Z",
  "mindmapTitle": "www.lily-bearing.com 全站用例矩阵",
  "sourceMode": "results",
  "dynamicTestTitlesDetected": 0,
  "summary": {
    "totalLeaves": 120,
    "activeLeaves": 108,
    "naLeaves": 12,
    "coveredLeaves": 108,
    "coverageRate": 100,
    "missingCount": 0,
    "phantomDoneCount": 0,
    "packedCount": 0,
    "uncoveredRouteCount": 0,
    "incompleteFeatureCount": 0,
    "unexecutedCount": 0,
    "duplicateNodeIdCount": 0
  },
  "duplicateNodeIds": [],
  "missingTasks": [],
  "phantomDone": [],
  "packedTasks": [],
  "uncoveredRoutes": [],
  "incompleteFeatureTypes": [],
  "unexecutedTasks": [],
  "items": [
    {
      "id": "FP-01.T1",
      "featureId": "FP-01",
      "featureLabel": "首页与多语种入口",
      "label": "EN 首页 200 渲染与主导航可见",
      "caseType": "positive",
      "status": "done",
      "routes": ["/"],
      "matchedTests": ["[FP-01.T1] EN homepage renders 200"],
      "executionStatus": "passed",
      "verdict": "covered"
    }
  ]
}
```

### 2.3 Playwright 原生非阻断告警契约（`annotations`）

用例在遇到非阻断 P1/SEO 提示时使用 Playwright 原生 API：
```ts
testInfo.annotations.push({
  type: 'qa-warning',
  description: '/es-mx/ 首页缺少可见 <h1>（visibleH1Count=0）',
});
```
`fingerprint.mjs` 在 `pwJson.suites` 与 `pwJson.tests` **两条输入分支**中均提取 `annotations`（合并 `test.annotations` 与 `lastResult.annotations`），单测内按 `(type.toLowerCase(), description.trim())` 去重；`extractQaWarnings(tests)` 筛选 `qa-warning` / `qa-advisory`（大小写不敏感）并在汇总层按 `(type, description)` 聚合为：
`{ type, description, count, tests: string[], files: string[], sampleUrls: string[] }`，避免重试或公共 hook 导致告警翻倍刷屏。

## 3. 核心模块设计与供评审代码（For Review Check）

### 3.1 `lily/src/check-coverage.mjs`（新增模块）

**关键设计决策与边界契约（已全部锁定，零规则堆叠）**：
1. **统一以 `test()` 标题作为 1:1 ID 归属真源**：
   - 不匹配 `test.describe` 标题，不匹配注释（先经字符串保真词法注释剥离器 `stripComments`）。
   - **动静清晰分工，不手写 JS AST/外循环正则**：
     - `--specs <dirOrFile>`：极简解析字面量 `test('...')` / `test("...")` / 无 `${}` 模板标题，并用括号配对器提取每个 `test(...)` 真实调用区间做静态反打包（同一标题或同一静态 `test()` 块标题含 ≥2 个不同 active 叶子 ID 即报 `packedTasks`）。若源码含带 `${...}` 的动态 `test()` 标题，记录 `dynamicTestTitlesDetected` 提示使用 `--listed` 或 `--results` 展开。
     - `--listed <pw-list.json>`：消费 Playwright 原生零浏览器命令 `npx playwright test --list --reporter=json` 展开的全部真实 `test()` 实例（100% 精准支持数据驱动 `for (const c of CASES) test(\`[${c.id}] ...\`)` 及外部导入 JSON，不强制执行态）。
     - `--results <playwright-results.json>`：消费真实运行结果 JSON，既 100% 精准展开所有动态 `test()` 实例，又强制校验执行态（禁止 `skipped` 或未运行冒充通过）。
   - **多参输入与合并优先级**：`--specs` / `--listed` / `--results` 至少传其一，均缺失时抛 `MISSING_ARG`。同时传入多个时，覆盖匹配主源优先级为 **`--results > --listed > --specs`**；同时传 `--specs` 时，额外保留对源码静态 `test()` 块的反打包合并检查（不再把静态无法展开的动态测试误报为 `missingTasks`）。
2. **点分 ID 精确边界匹配**：
   - `buildIdMatcher(id)` 排除前后字母、数字、下划线、连字符以及连接词元字符的点号：`(?<![A-Za-z0-9_.-])${escapeRegex(id)}(?!(?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-]))`，杜绝 `FP-01` 误匹配 `FP-01.T1` 或 `FP-01.T1` 误匹配 `FP-01.T1.1`，同时兼容句末英文句号。
3. **多 Project 同 ID 执行态判定**：
   - 同一叶子 ID 在 `--results` 中可能匹配多个 project（如 `main-site` 与 `main-site-mobile`）。只要至少 1 条实际执行（`passed` 或 `failed`），即不计入 `unexecutedTasks`；若所有匹配实例均为 `skipped` 或 0 条实例，则计入 `unexecutedTasks`。`executionStatus` 归并优先级：`failed`（存在失败）> `passed`（存在通过）> `skipped`（全跳过）> `unexecuted`（无结果；非 `--results` 模式为 `not_run`）。
4. **`--routes` 覆盖口径（零防偷懒后门）与输入格式**：
   - 已覆盖路由集合**仅**由 **1:1 对账已通过的 `active` 叶子（`verdict === 'covered'`）** 与 **合法 `na` 叶子（含非空 `naReason`）** 的 `routes` 汇总而成，**严禁计入 `feature.routes` 或未实现的 `missing` 叶子**。
   - `normalizeRoutePath` 剥离协议域名与查询/哈希、补前导 `/`、合并连续斜杠 `// → /`、去除非根尾斜杠并转小写。
   - 输入文件格式：`.json` 支持 `string[]`、`{ routes: [...] }` 或 `Array<{ path | route | url }>`；`.txt` 按行读取（忽略空行与 `#` 注释）。采用归一化精确路径比对。
5. **全树 ID 查重 & 深层子树 5 类完备检查**：
   - 扫描原始脑图 JSON 中所有显式提供的 `id`（含 feature 与 leaf），重复即计入 `duplicateNodeIds` 并阻断。
   - 对每个 `nodeKind === 'feature'` 节点（或 `--strict-types` 下的全部 L1 分支），**递归收集其整个子树下全部叶子**的 `caseType`（不限于直接子节点），缺任一 5 大通用类型即计入 `incompleteFeatureTypes`。

```js
// 拟议核心代码骨架（设计示意，涵盖全部决定正确性的关键算法）
// 文件：lily/src/check-coverage.mjs

export const UNIVERSAL_CASE_TYPES = Object.freeze([
  'positive',
  'boundary',
  'interaction',
  'security_tracking',
  'layout_seo',
]);

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildIdMatcher(id) {
  return new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegex(id)}(?!(?:[A-Za-z0-9_-]|\\.[A-Za-z0-9_-]))`);
}

export function normalizeRoutePath(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let pathname = s;
  if (/^https?:\/\//i.test(s)) {
    try { pathname = new URL(s).pathname; } catch { pathname = s; }
  }
  pathname = pathname.split(/[?#]/)[0].replace(/\/{2,}/g, '/');
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  return pathname.toLowerCase();
}

// 词法剥离注释但保留单/双/模板字符串，避免误伤字符串内容
function stripCommentsPreserveStrings(src) {
  return String(src || '').replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (m, str) => (str !== undefined ? str : ''),
  );
}

// 极简静态 test(...) 解析器：仅提取字面量标题与括号配对调用范围，不靠脆弱正则猜外循环
export function extractStaticTestsFromSource(source, filePath = '<memory>') {
  const code = stripCommentsPreserveStrings(source);
  const re = /(?<![.\w$])test(?:\.(?:only|skip|fixme|fail|slow))?\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  const tests = [];
  let dynamicCount = 0;

  for (const m of code.matchAll(re)) {
    const quote = m[1];
    const title = m[2];
    if (quote === '`' && title.includes('${')) {
      dynamicCount += 1;
      continue;
    }
    // 从 `test(` 的左括号开始做引号感知的括号配对，定位该 test() 精确结束位置
    const openIdx = code.indexOf('(', m.index);
    let depth = 0;
    let endIdx = code.length;
    for (let i = openIdx; i < code.length; i++) {
      const ch = code[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        const q = ch;
        i += 1;
        while (i < code.length && code[i] !== q) {
          if (code[i] === '\\') i += 1;
          i += 1;
        }
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) { endIdx = i + 1; break; }
      }
    }
    tests.push({
      title,
      file: filePath,
      status: 'not_run',
      sourceSlice: code.slice(m.index, endIdx),
    });
  }
  return { tests, dynamicCount };
}

// 汇总对账核心：仅按 test.title 归属 1:1 ID；反打包同时检测单条 test.title 含 >=2 个 activeLeaf ID
// 以及静态模式下单条 test() 块内显式塞入 >=2 个 activeLeaf ID（如标题已含多个 ID）
export async function checkCoverage({
  mindmapPath,
  specsTarget = null,
  listedPath = null,
  resultsPath = null,
  routesPath = null,
  strictTypes = false,
  outPath = null,
} = {}) {
  if (!mindmapPath) throw new Error('MISSING_ARG: --mindmap <qa-mindmap.json> is required');
  if (!specsTarget && !listedPath && !resultsPath) {
    throw new Error('MISSING_ARG: at least one of --specs, --listed, or --results is required');
  }
  // 1) 解析原始 mindmap JSON，收集全树显式 ID 查重（duplicateNodeIds），再经 validateMindmapModel 规范化
  // 2) 递归展平 activeLeaves / naLeaves 与 featureNodes（每个 feature 递归收集其整棵子树所有叶子）
  // 3) 按优先级 results > listed > specs 构造 primaryTests；若同时传 specs 则对 staticTests 额外做反打包合并
  // 4) 对 primaryTests 逐条用 buildIdMatcher(leaf.id) 匹配 test.title：
  //    - 单条 test.title 命中 >=2 个不同 activeLeaf -> packedTasks
  //    - 每个 activeLeaf 汇总 matchedTests：0 命中 -> missingTasks（若 status==='done' 同时入 phantomDone）
  //    - 若 sourceMode==='results'：全部 matchedTests 为 skipped 或 0 命中 -> unexecutedTasks
  // 5) 若传 routesPath：仅从 verdict==='covered' 的 activeLeaves 与合法 naLeaves 收集归一化路由，缺口 -> uncoveredRoutes
  // 6) 对 featureNodes（或 strictTypes 下的 L1 分支）：递归核对 5 大 UNIVERSAL_CASE_TYPES -> incompleteFeatureTypes
  // 7) ok = 7 类缺陷数组全部为空；若传 outPath 则原子落盘 JSON
}
```

### 3.2 `lily/src/act-and-observe.mjs`（新增模块）

**关键设计决策（已按 P1-4 修正）**：
- 入口强制校验 `label`、`before`、`act`、`after`、`assertDelta` 类型。
- `before()` 或 `act()` 抛错（如元素不存在/不可点击）：先安全写入 `FAILED` `[QA_STEP]` 日志，再**原样 `throw err`**（绝不吞错、绝不静默跳过）。
- 轮询阶段将 `after()` 纳入 `try/catch`，允许页面点击后重绘/导航瞬态异常自动重试收敛；但若命中页面/上下文已关闭类致命错（`/Target (?:page|context|browser).*closed|has been closed/i`）立即中止重试。
- 收敛真值严格限定为 `verdict === true || verdict === undefined`（支持 `expect(...)` 无返回值抛错风格与返回布尔 `true` 风格，杜绝 `0`/`null`/`''` 假绿）。
- 读取 `page.url()` 封装在 `try/catch` 内避免页面已关闭时二次抛错。
- 与零改动 `verify-spec.mjs` 兼容：在参考文档与 Skill 中约定 `assertDelta` 内调用 `expect(...)` 或对返回值做 `expect(res.ok).toBe(true)`，无需改动 `verify-spec.mjs` 的 `POSSIBLE_ASSERTION_FREE_TEST` 检查。

```js
// 拟议完整实现示意（设计审阅版）
// 文件：lily/src/act-and-observe.mjs

const FATAL_CLOSED_RE = /Target (?:page|context|browser)[^]*closed|Browser has been closed|Page closed/i;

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
    !label ||
    typeof label !== 'string' ||
    typeof before !== 'function' ||
    typeof act !== 'function' ||
    typeof after !== 'function' ||
    typeof assertDelta !== 'function'
  ) {
    throw new Error('ACT_AND_OBSERVE_INVALID_ARGS: label, before(), act(), after(), and assertDelta(before, after) are required');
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
    await new Promise((r) => setTimeout(r, Math.max(20, Number(intervalMs) || 200)));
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
    throw new Error(`ACT_AND_OBSERVE_NO_DELTA [${safeLabel}]: state did not change within ${timeoutMs}ms${reason} | ${summary}`);
  }
  return { ok: true, label: safeLabel, before: beforeState, after: afterState, elapsedMs };
}
```

### 3.3 报告层改动（`fingerprint.mjs` + `index.mjs` + `renderer.mjs` + `lily-qa.mjs`）

1. **`lily/src/report/fingerprint.mjs`**：
   - 在 `extractPlaywrightResults` 的 **`pwJson.suites` 与 `pwJson.tests` 两条分支**均提取并规范化 `annotations`：合并 `t.annotations` 与 `lastResult.annotations`，单测内按 `(type.toLowerCase(), description.trim())` 去重。
   - 新增导出 `extractQaWarnings(tests)`：筛选 `type === 'qa-warning' || type === 'qa-advisory'`（大小写不敏感），按 `(type, description)` 聚合并输出 `[{ type, description, count, tests: [...], files: [...], sampleUrls: [...] }]`。
2. **`lily/src/report/index.mjs`**：
   - `buildQaReport` 增加可选参数 `coverageInput = null`（路径或对象）。
   - 计算 `warnings = extractQaWarnings(tests)`，将 `warningCount: warnings.length` 写入 `summary`，将 `warnings` 与 `coverage` 同步写入 `reportData` 与 `triageSummary`。
3. **`lily/src/report/renderer.mjs`（含 XSS 安全渲染契约）**：
   - `STEP_ACTION_LABELS` 增加 `act: '交互验证'`，同步补充 `.step-act-act` 徽章样式。
   - 顶栏与导航区：存在 `coverage` 时显示覆盖对账徽章（PASS 绿 / 缺口红）；存在 `warnings` 时显示「非阻断告警」计数胶囊。
   - 新增 `#sec-warnings`（仅当 `warnings.length > 0` 渲染）与 `#sec-coverage`（仅当 `coverage != null` 渲染）。**安全防线**：所有文本与属性值一律经 `escapeXml()`，所有数值一律经 `safeNum()`，URL 仅渲染为 `<code>${escapeXml(url)}</code>` 纯文本或经 `safeExternalUrl()` 校验，状态类名走白名单映射。
   - `buildAiContextPacket` 同步输出 `warnings` 与 `coverage`（`summary` + 缺口摘要），与 `triage-summary.json` 保持完全一致。
4. **`lily/bin/lily-qa.mjs`**：
   - 新增子命令 `check-coverage --mindmap <file> [--specs <dirOrFile>] [--listed <pw-list.json>] [--results <pw-results.json>] [--routes <file>] [--strict-types] [--out <file>]`，所有字符串参数统一复用 `strFlag()` 防护（避免无值 flag 变成布尔 `true`），对账不通过时退出码 `1`。
   - `report` 子命令新增 `--coverage <json>` 透传 `coverageInput`。

### 3.4 脚手架与 Skill / 文档改动

1. **`lily/src/scaffold.mjs`**：`syncMainSiteKit` 的 `extraName` 列表扩展为 `['responsive-audit.mjs', 'qa-visual-hud.mjs', 'act-and-observe.mjs']`（在 `shared/main-site/KIT_VERSION.json` 中记录为 `../act-and-observe.mjs`，与既有 `../responsive-audit.mjs` 口径一致）。
2. **`lily/references/coverage-confirmation-protocol.md`（新增，零 frontmatter）**：沉淀两步确认协议、`qa-mindmap.json` 5 类 Schema（含超大站点按业务域拆图/使用 `four-way` 提示）、`lily-qa check-coverage`（含 `playwright test --list --reporter=json` 与 `--results` 用法）、`actAndObserve`（含 `expect(...)` 兼容约定）与原生 `testInfo.annotations` 用法。
3. **`lily/references/test-verification-gate.md`**：补充 Gate 7（`lily-qa check-coverage` 1:1 覆盖对账）并明确以 `actAndObserve` + 行为变异反证取代静态正则堆叠。
4. **`lily/skills/lily-qa-{plan,gen,auto}/SKILL.md`**：精简固化两步确认 + `check-coverage` + `actAndObserve` + 1 页 1 `test()` + `annotations`，严守 `<= 120` 行 / `<= 5120` 字节及 `TEST_PLAN` 盲测红线。
5. **`lily/src/verify-spec.mjs`**：**0 修改**。

## 4. 变更文件清单与实施切片

| 切片 | 文件路径 | 变更类型 | 职责说明 | 对应 AC |
|---|---|---|---|---|
| S1 | `lily/src/mindmap/schema.mjs`, `svg.mjs`, `html.mjs` | 修改 | 扩展 `na`/`naReason`/`caseType`/`nodeKind`/`routes`、`MAX_NODES=1200` 及 `N/A` 徽章 | AC-01 |
| S2 | `lily/src/check-coverage.mjs` | 新增 | 1:1 机械对账引擎（标题匹配、点分边界、动静分工、多 project、`--routes`、5 类子树、全树查重） | AC-02 |
| S2 | `lily/bin/lily-qa.mjs` | 修改 | 注册 `check-coverage` 子命令（`strFlag` 防护）与 `report --coverage` 选项 | AC-02, AC-04 |
| S3 | `lily/src/act-and-observe.mjs` | 新增 | 通用交互原语（`before → act → assertDelta` 瞬态容错 + 严格真值 + 全路径 `[QA_STEP]`） | AC-03 |
| S3 | `lily/src/scaffold.mjs` | 修改 | 自动同步 `act-and-observe.mjs` 至 `shared/` 并写入 `KIT_VERSION.json` | AC-03 |
| S4 | `lily/src/report/{fingerprint,index,renderer}.mjs` | 修改 | 双分支提取与聚合原生 `qa-warning`、XSS 安全渲染 `#sec-warnings` 与 `#sec-coverage`、`.step-act-act` | AC-04 |
| S5 | `lily/references/coverage-confirmation-protocol.md`, `test-verification-gate.md`, `lily/skills/lily-qa-{plan,gen,auto}/SKILL.md` | 新增/修改 | 固化三级确认、原语与 `verify-spec` 兼容约定（严守 Token 与零 frontmatter 约束） | AC-05 |
| S6 | `lily/test/coverage-and-primitives.test.mjs` | 新增 | 覆盖 AC-01~AC-06 正反例、点分 ID、多 project、瞬态异常、XSS 转义与变异反证单测 | AC-01~06 |

## 5. 风险与回退策略

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| 旧版 `qa-mindmap.json` 或旧版报告调用无新字段 | 既有单测或线上脚本报错 | 所有新字段与 `--coverage` 均为可选；无 `nodeKind: 'feature'` 且未传 `--strict-types` 时不强校验 5 类；无告警/无对账时报告不渲染空区块 |
| 动态数据驱动用例仅用 `--specs` 静态扫描无法展开标题 | 误报 `missingTasks` | 通过 Playwright 原生 `npx playwright test --list --reporter=json` 零浏览器展开后传 `--listed`（或运行后传 `--results`），同时输出 `dynamicTestTitlesDetected` 明确提示，无需手写脆弱 JS 解析正则 |
| Skill 文案膨胀突破 `AC-02` Token 预算 | `skills-contract.test.mjs` 失败 | 细节全部下沉至 `lily/references/coverage-confirmation-protocol.md`，3 份 `SKILL.md` 仅留精炼约束并由单测验证 |
