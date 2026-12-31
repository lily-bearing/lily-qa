# 业务测试计划 — Feature `998-qa-coverage-and-anti-laziness`

> Feature：998 | Profile：standard | 有效需求源：[spec/PRD.md](../spec/PRD.md)（AC-01 ~ AC-06） | 技术方案：[design/TECH_DESIGN.md](../design/TECH_DESIGN.md)（已同步 Round 1 架构评审 P0-1 & P1-1~P1-5 修订）
> 本次工作：基于 PRD 与修订后技术方案增量更新独立业务验收测试计划（只规划，不修改源码、不执行测试、不推进 Phase）。

[返回需求简报](../BRIEF.md)

## 1. 范围与依据

- **业务目标**：以零规则堆叠（不新增 `verify-spec.mjs` 脆弱正则）的第一性原理，验证 `lily-qa` 的二级确认单源模型（`qa-mindmap.json`）、`lily-qa check-coverage` 1:1 机械对账、`actAndObserve` 通用交互原语、Playwright 原生 `annotations` 非阻断告警面板与报告覆盖徽章，以及全量回归与多 IDE 同步。
- **有效需求来源**：[spec/PRD.md](../spec/PRD.md)（`FR-01` ~ `FR-05`、`BR-01` ~ `BR-05`、`AC-01` ~ `AC-06`）。
- **不在本次验证范围**：不修改业务仓库（`lily-php-service` / `lily-site`），不涉及远端 `git push` 或线上报告站发布。

## 2. 已有覆盖与开发补测项

项目统一自动化测试入口为 `npm run lily:test`（底层 `node --test lily/test/*.test.mjs`，纯 Node 22+ 离线运行、零外部网络、零 LLM）。以下为**已有基线测试**（仅作为既有回归引用，不能替代本 Feature 新增行为的当前版本通过证据）：

| 已有测试文件 | 已覆盖基线范围 | 与本 Feature 998 的关系 |
|---|---|---|
| [mindmap.test.mjs](../../../lily/test/mindmap.test.mjs) | 旧版脑图渲染、4 布局零重叠、PNG 校验、SVG 安全门禁 | 作为向后兼容基线复用；**缺** 5 类元数据、`na + naReason` 校验、`MAX_NODES=1200` 与 `na` 徽章渲染覆盖 |
| [report-builder.test.mjs](../../../lily/test/report-builder.test.mjs) | 指纹去重、`[QA_STEP]` 复现步骤、视频/R2 托管、XSS `</script>` 转义、0 用例不标 PASS | 作为无告警/无覆盖向后兼容基线；**缺** `annotations`（`qa-warning`）提取/渲染、`--coverage` 徽章、`triage-summary.json` & `#qa-ai-packet` 对齐覆盖 |
| [scaffold-impact.test.mjs](../../../lily/test/scaffold-impact.test.mjs) | 4 类 Profile 脚手架生成、`shared/main-site` 同步、impact 路由与盲测过滤 | 作为脚手架基线；**缺** `shared/act-and-observe.mjs` 自动同步与 `KIT_VERSION.json` 校验 |
| [skills-contract.test.mjs](../../../lily/test/skills-contract.test.mjs) | 9 个 Skill Token 预算（≤120 行/≤5KB）、盲测红线、`references/` 零 frontmatter、`UPSTREAM.json` sha256、`verify-spec` 基础用例 | 需直接复跑拦截 Skill 膨胀与 references 污染；**缺** `lily-qa-{plan,gen,auto}` 二级确认与原语契约断言 |
| [isolation-installer.test.mjs](../../../lily/test/isolation-installer.test.mjs) | 全局多 IDE 同步、软链折叠、零 `lily-sdd` 污染、`doctor`、独立 runtime CLI 执行 | 作为安装隔离基线；**缺**同步后独立 runtime CLI 执行 `check-coverage` 与 `report --coverage` 回归 |
| [security-regressions.test.mjs](../../../lily/test/security-regressions.test.mjs) / [main-site-kit.test.mjs](../../../lily/test/main-site-kit.test.mjs) / [responsive-audit.test.mjs](../../../lily/test/responsive-audit.test.mjs) | XSS/R2 安全回归、主站只读/AB/埋点夹具、响应式审计 | 纳入 AC-06 全量回归，不重复造用例 |

**实施阶段需补齐的开发自动化测试项**（建议沉淀在 `lily/test/coverage-and-primitives.test.mjs` 或对应单测中，不把既有测试重复翻译）：
1. Mindmap Schema 扩展字段、异常码（`MINDMAP_NA_REASON_REQUIRED` / `MINDMAP_INVALID_CASE_TYPE`）与节点容量边界单测。
2. `check-coverage` 核心引擎与 CLI 退出码矩阵（`--specs` / `--listed` / `--results` 三模式与优先级、点分 ID 边界匹配、7 类阻断反例、全树 `duplicateNodeIds`、多 project 执行态、`--routes` 零后门口径与 `.json/.txt` 格式、子树 5 类完备）。
3. `actAndObserve` 异步收敛（含 `after()` 瞬态容错与页面关闭立退）、严格真值收敛（拒 `0`/`null`/`''` 假绿）、`before()`/`act()` 失败写 `[QA_STEP]` 并立即抛错与脚手架同步单测。
4. `report` 层双分支（`suites`/`tests`）`annotations` 提取与按 `(type, description)` 聚合去重、`--coverage` 徽章、三端数据结构对齐与全量 `escapeXml`/`safeNum`/`safeExternalUrl` XSS 防护单测。
5. `actAndObserve` 与 `check-coverage` 的行为变异反证（故障态必红 → 修复态必绿）。

## 3. 待验业务用例

### 3.1 Mindmap Schema 5 类元数据与向后兼容（AC-01）

#### TC-01：新版 5 类元数据、`na + naReason` 强约束、容量边界与 `na` 徽章渲染

- 关联需求：[PRD AC-01](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-01、BR-01、BR-02
- 前提与数据：准备 4 份 `qa-mindmap.json` 样本：① 合法新版（含 `nodeKind: "feature"`/`"case"`、全部 5 类 `caseType`：`positive`/`boundary`/`interaction`/`security_tracking`/`layout_seo`、同时含 `route` 单字符串与 `routes` 数组、以及至少 1 条 `status: "na"` 且带非空 `naReason`）；② 违规样本 A（某叶子 `status: "na"` 但缺少 `naReason` 或仅为空白字符串）；③ 违规样本 B（某叶子 `caseType: "smoke_only"` 等非枚举值）；④ 大规模样本（分别构造 450 节点与 1201 节点树，深度 ≤ 10）。
- 操作步骤：
  1. 对样本 ① 执行 `lily-qa mindmap <sample1.json> --out <tmpDir>`（启用 PNG 产出）。
  2. 对样本 ②、样本 ③ 分别调用校验/命令行渲染。
  3. 对 450 节点与 1201 节点样本分别调用模型校验。
- 预期结果：
  1. 样本 ① 校验通过且 `route` 与 `routes` 均规范化为数组；成功产出 `mindmap.svg`、`mindmap.png`、`mindmap.html`，所有节点 AABB 零重叠；SVG 与离线交互 HTML 均正确渲染 `na` 灰态 `N/A` 徽章且通过 SVG 安全门禁。
  2. 样本 ② 确定性失败并抛出 `MINDMAP_NA_REASON_REQUIRED`（CLI 返回非零退出码）。
  3. 样本 ③ 确定性失败并抛出 `MINDMAP_INVALID_CASE_TYPE`（CLI 返回非零退出码）。
  4. 450 节点样本（超过旧上限 400、在 1200 以内）校验通过；1201 节点样本明确触发 `MINDMAP_NODE_LIMIT` 拒绝。
- 验证方式与证据：Node 自动化测试 + CLI 实跑；保留命令退出码、错误码输出、SVG 零重叠结果与 PNG 校验结果。
- 清理：删除临时输出目录 `<tmpDir>`。

#### TC-02：旧版 `qa-mindmap.json` 向后兼容与扩展字段安全转义

- 关联需求：[PRD AC-01](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-01、BR-05
- 前提与数据：① 不含 `nodeKind`/`caseType`/`naReason`/`route`/`routes` 的旧版 `qa-mindmap.json`（含 `done`/`wip`/`risk`/`pass`/`fail` 状态）；② 在 `naReason`、`label`、`route` 中注入 `</script><img onerror=alert(1)>` 与 `?only=1` 的新版 `qa-mindmap.json`。
- 操作步骤：
  1. 对旧版样本执行 `lily-qa mindmap <legacy.json> --out <tmpDir1>`。
  2. 对含 XSS 负向文本的新版样本执行 `lily-qa mindmap <xss.json> --out <tmpDir2> --no-png`。
- 预期结果：
  1. 旧版样本 100% 兼容，无报错、无强制字段缺失提示，产出的 `SVG / PNG / HTML` 与既有行为一致。
  2. 负向文本样本不误触 SVG 安全门禁，产出的 `mindmap.html` 中 `#mm-data` JSON 可被 `JSON.parse` 完整解析且不含未转义 `</script>`，内嵌脚本语法合法。
- 验证方式与证据：自动化测试 + CLI 实跑；保留解析断言结果。
- 清理：删除 `<tmpDir1>`、`<tmpDir2>`。

---

### 3.2 `lily-qa check-coverage` 1:1 机械对账矩阵（AC-02）

#### TC-03：完整 1:1 对齐正例、三源参数校验与标准对账产物输出

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02、BR-01、BR-04
- 前提与数据：构造含 2 个 `nodeKind: "feature"` 功能点的 `qa-mindmap.json`（每功能点完整覆盖 5 类：含激活叶子与带 `naReason` 的 `na` 叶子，并声明路由）、对应 1 叶子 = 1 独立 `test()` 的 `.spec.ts` 目录、路由清单 `routes.json` 与全量 `passed` 的 `playwright-results.json`。
- 操作步骤：
  1. 执行 `node lily/bin/lily-qa.mjs check-coverage --mindmap <mm.json> --specs <specsDir> --results <pw.json> --routes <routes.json> --strict-types --out <tmpDir/coverage.json>`。
  2. 负向参数边界：仅传 `--mindmap <mm.json>`（`--specs`/`--listed`/`--results` 全缺）执行 `check-coverage`。
- 预期结果：
  1. 正常命令 CLI 退出码为 `0`，stdout 与落盘的 `coverage.json` 一致且 `ok === true`，`sourceMode === 'results'`，`dynamicTestTitlesDetected === 0`。
  2. `summary` 中 `totalLeaves = activeLeaves + naLeaves`、`coveredLeaves === activeLeaves`、`coverageRate === 100`，全部 7 类异常计数（`missingCount`/`phantomDoneCount`/`packedCount`/`uncoveredRouteCount`/`incompleteFeatureCount`/`unexecutedCount`/`duplicateNodeIdCount`）均为 `0`。
  3. `items` 包含逐项核对记录（含 `id`、`featureId`、`caseType`、`status`、`matchedTests`、`executionStatus`、`verdict`），激活叶子为 `verdict: "covered"`、`executionStatus: "passed"`，`na` 叶子标记为不适用且不计入缺口。
  4. 三源全缺时 CLI 返回非零退出码并抛出 `MISSING_ARG`。
- 验证方式与证据：CLI 自动化测试；保留退出码与 `coverage.json` 关键字段断言。
- 清理：删除 `<tmpDir>`。

#### TC-04：漏写用例、虚标 `done`、点分 ID 边界防误匹配与注释/`describe` 隔离

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02
- 前提与数据：`qa-mindmap.json` 包含 5 条激活叶子：`FP-01`（`status: "wip"`）、`FP-01.T1`（`status: "wip"`）、`FP-01.T1.1`（`status: "done"`）、`FP-01.T10`（`status: "done"`）、`FP-01.T2`（`status: "done"`）；`.spec.ts` 仅编写了 `[FP-01.T1.1]`、`[FP-01.T10]` 2 条真实 `test()`，并故意把 `FP-01` 放在 `test.describe('FP-01 suite', ...)` 标题、把 `FP-01.T2` 放在注释 `// FP-01.T2` 中（缺失 `FP-01`、`FP-01.T1`、`FP-01.T2` 真实 `test()`）。另构造 1 条句末带句号标题 `test('verify FP-01.T1.', ...)` 验证兼容。
- 操作步骤：
  1. 执行 `node lily/bin/lily-qa.mjs check-coverage --mindmap <mm.json> --specs <specsDir>`。
  2. 对含句末英文句号标题的对照样本执行 `check-coverage`。
- 预期结果：
  1. CLI 退出码为 `1`，`ok === false`。
  2. `missingTasks` 精确包含 `FP-01`、`FP-01.T1` 与 `FP-01.T2`：验证点分边界正则排除 `.`（`FP-01` 不误匹配 `FP-01.T1`/`FP-01.T1.1`，`FP-01.T1` 不误匹配 `FP-01.T1.1`/`FP-01.T10`），且 `test.describe` 标题与注释内 ID 均不计入覆盖。
  3. `phantomDone` 精确包含 `FP-01.T2`（标 `done` 但无对应 `test()`），不包含 `status: "wip"` 的 `FP-01` / `FP-01.T1`。
  4. 对照样本中句末英文句号 `FP-01.T1.` 正常命中 `FP-01.T1`。
- 验证方式与证据：CLI 自动化测试；保留退出码与 JSON 输出。

#### TC-05：多任务打包进同 1 个 `test()`（括号配对提取）与全树重复节点 ID 阻断

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02、BR-04
- 前提与数据：① 打包样本：2 条激活叶子 `FP-02.T1`、`FP-02.T2` 同时出现在同 1 个 `test('[FP-02.T1][FP-02.T2] combined check', ...)`（验证括号配对准确界定单个 `test(...)` 范围，不受嵌套括号或字符串中括号干扰）；② 重复 ID 样本：原始 `qa-mindmap.json` 中既包含两个叶子重复使用 `FP-02.T1`，也包含两个功能点/分支节点重复使用显式 ID `FP-02`。
- 操作步骤：
  1. 对打包样本执行 `lily-qa check-coverage --mindmap <mm1.json> --specs <packed.spec.ts>`。
  2. 对重复 ID 样本执行 `lily-qa check-coverage --mindmap <mmDup.json> --specs <specsDir>`。
- 预期结果：
  1. 打包样本返回退出码 `1`，`ok === false`，`packedTasks` 非空且指出被打包的测试名及所含多个叶子 ID（`FP-02.T1`、`FP-02.T2`）。
  2. 重复 ID 样本返回退出码 `1`，`ok === false`，`duplicateNodeIds` 精确报告全树重复显式 ID（含 `FP-02.T1` 与 `FP-02`）且 `duplicateNodeIdCount === 2`。
- 验证方式与证据：CLI 自动化测试；保留退出码与错误列表。

#### TC-06：数据驱动外循环（`--listed` / `--results` 展开合法放行）vs 内循环打包（偷懒阻断）

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02、BR-04
- 前提与数据：`qa-mindmap.json` 含 3 条页面巡检叶子 `PAGE-01`、`PAGE-02`、`PAGE-03`。准备两份实现：① 合法外循环 `.spec.ts`：`for (const c of CASES) { test(\`[${c.id}] ${c.route}\`, async ({ page }) => { ... }); }`（包括 `CASES` 从外部 JSON 导入的场景），以及对应 Playwright 原生 `playwright test --list --reporter=json` 产出的 `pw-list.json`（展开为 3 条独立测试）与运行态 `playwright-results.json`；② 偷懒内循环 `.spec.ts`：`test('patrol all pages', async ({ page }) => { for (const c of CASES) { ... } })`（以及仅 1 条测试的 `pw-list.json` / `playwright-results.json`）。
- 操作步骤：
  1. 对合法外循环样本分别执行：① 仅 `--specs` 静态扫描；② `--listed <pw-list.json>`（零浏览器原生展开）；③ `--specs <dir> --listed <pw-list.json>`；④ `--specs <dir> --results <pw-results.json>`。
  2. 对偷懒内循环样本分别执行 `--specs`、`--listed` 与 `--results` 校验。
- 预期结果：
  1. 合法外循环样本：仅传 `--specs` 时不靠脆弱外循环正则猜测，如实输出 `dynamicTestTitlesDetected >= 1` 提示改用 `--listed` 或 `--results`；传入 `--listed`、`--specs --listed` 或 `--specs --results`（主源优先级 `--results > --listed > --specs`）时 100% 精准识别 3 条独立测试，`packedTasks` 为空，`exitCode = 0`（`--listed` 模式不强制执行态，`executionStatus: "not_run"`）。
  2. 偷懒内循环样本在 `--specs`、`--listed`、`--results` 下均确定性阻断（命中 `packedTasks` 或 `missingTasks`），`exitCode = 1`。
- 验证方式与证据：CLI 自动化测试；保留各模式退出码、`sourceMode`、`dynamicTestTitlesDetected` 与明细。

#### TC-07：路由覆盖缺口检测（零防偷懒后门）、路径归一化与 `.json/.txt` 格式边界

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02
- 前提与数据：构造路由清单（含 `/`、`//zh-cn//`、`https://www.lily-bearing.com/Products//6205-2rs/?utm=1#top`、`/es-mx/`、`/de-de/`），分别保存为 `.json`（覆盖 `string[]`、`{ routes: [...] }`、`Array<{ path|route|url }>` 三种结构）与 `.txt`（含空行与 `#` 注释行）。构造 3 组脑图对照：① 完整覆盖样本（前 4 条路由挂在 `verdict === 'covered'` 的 active 叶子上，`/de-de` 挂在含非空 `naReason` 的合法 `na` 叶子上）；② 缺口样本（删去 `/es-mx` 映射）；③ 后门防偷懒反例样本（`/es-mx` 仅挂在 `feature.routes` 或未实现的 `missing` 叶子上，而非已覆盖 active 叶子或合法 `na` 叶子）。
- 操作步骤：
  1. 对完整覆盖样本分别用 `.json`（3 种结构）与 `.txt` 运行 `lily-qa check-coverage --routes <routesFile>`。
  2. 对缺口样本与后门防偷懒反例样本分别运行 `lily-qa check-coverage --routes <routesFile>`。
- 预期结果：
  1. 完整覆盖样本在 4 种路由文件格式下均通过路径归一化（剥离域名/query/hash、压缩连续斜杠 `// → /`、统一小写、去尾斜杠、保留根路径 `/`）100% 匹配，`uncoveredRoutes` 为空，`exitCode = 0`。
  2. 缺口样本准确报出 `uncoveredRoutes: ["/es-mx"]`，`exitCode = 1`。
  3. 后门防偷懒反例样本严禁计入 `feature.routes` 与 `missing` 叶子路由，仍准确报出 `uncoveredRoutes: ["/es-mx"]`，`exitCode = 1`。
- 验证方式与证据：CLI 自动化测试；保留路由归一结果与退出码。

#### TC-08：功能点 5 类用例完备性校验（自动触发、`--strict-types` 与深层子树递归汇总）

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02、BR-02
- 前提与数据：① 脑图 A 某功能点标有 `nodeKind: "feature"`，但其叶子仅覆盖 `positive`、`boundary`、`interaction`、`layout_seo`，漏掉 `security_tracking` 且未建 `na` 叶子；② 脑图 B 未写 `nodeKind: "feature"`（仅普通 L1 分支），同样缺少 `security_tracking`；③ 脑图 C 在 `nodeKind: "feature"` 下增加中间分组层（深度 4：`root -> feature -> 分组节点 -> case`），其中 5 类叶子分散在不同子分组中且 `security_tracking` 为 `status: "na" + naReason`。
- 操作步骤：
  1. 对脑图 A 不传 `--strict-types` 执行 `lily-qa check-coverage`。
  2. 对脑图 B 分别在不传 `--strict-types` 与传入 `--strict-types` 两种方式下执行 `lily-qa check-coverage`。
  3. 对深层子树脑图 C 执行 `lily-qa check-coverage --strict-types`。
- 预期结果：
  1. 脑图 A 因存在 `nodeKind: "feature"` 自动触发 5 类校验，返回 `exitCode = 1`，`incompleteFeatureTypes` 精确指出该功能点缺失 `security_tracking`。
  2. 脑图 B 不传 `--strict-types` 时向后兼容不因 5 类阻断；传入 `--strict-types` 后返回 `exitCode = 1` 且 `incompleteFeatureTypes` 指出缺失 `security_tracking`。
  3. 脑图 C 递归收集整个 `feature` 子树全部叶子（含深层子分组中的 `na + naReason`），返回 `exitCode = 0`，`incompleteFeatureTypes` 为空。
- 验证方式与证据：CLI 自动化测试；保留 4 次执行的退出码与 `incompleteFeatureTypes` 字段。

#### TC-09：`--results` 运行态交叉验证（`skipped`/未执行拦截、多 Project 归并与 `failed` 口径）

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02
- 前提与数据：源码 `.spec.ts` 已完整声明 `FP-03.T1` ~ `FP-03.T5` 五条独立 `test()`；构造多 project（`main-site` + `main-site-mobile`）`playwright-results.json`：
  - `FP-03.T1`：desktop `passed` + mobile `skipped`（至少 1 条实际执行）；
  - `FP-03.T2`：desktop `skipped` + mobile `skipped`（全跳过）；
  - `FP-03.T3`：完全不在运行结果中（例如被 `--grep` 过滤漏跑）；
  - `FP-03.T4`：desktop `passed` + mobile `failed`（存在失败）；
  - `FP-03.T5`：单 project `failed`。
- 操作步骤：
  1. 执行 `lily-qa check-coverage --mindmap <mm.json> --specs <specsDir> --results <pwMulti.json>`。
  2. 仅保留 `FP-03.T1`、`FP-03.T4`、`FP-03.T5`（移除 `T2`/`T3`）再次执行，验证多 project 与 `failed` 归并口径。
  3. 额外构造 `--specs`（含源码打包 2 个 ID）与 `--results` 联合输入执行校验。
- 预期结果：
  1. 步骤 1：`FP-03.T2`（全 `skipped`）与 `FP-03.T3`（0 条结果）进入 `unexecutedTasks`，`exitCode = 1`；`FP-03.T1`、`FP-03.T4`、`FP-03.T5` 不计入 `unexecutedTasks`。
  2. 步骤 2：`unexecutedTasks` 为空、`exitCode = 0`，且 `items` 的 `executionStatus` 遵循优先级 `failed > passed > skipped > unexecuted`（`T1: "passed"`，`T4: "failed"`，`T5: "failed"`）。
  3. 步骤 3：联合模式下以 `--results` 为主源，同时合并 `--specs` 静态反打包检测，源码打包仍被拦截（`packedTasks` 非空、`exitCode = 1`）。
- 验证方式与证据：CLI 自动化测试；保留退出码、`unexecutedTasks`、`packedTasks` 与 `items[].executionStatus`。

---

### 3.3 通用交互原语 `actAndObserve` 与脚手架同步（AC-03）

#### TC-10：`actAndObserve` 异步状态收敛、`after()` 瞬态容错与 `[QA_STEP]` 报告打通

- 关联需求：[PRD AC-03](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03
- 前提与数据：模拟异步状态源（`act()` 触发后延迟 150ms 才变更状态，例如筛选计数从 `44` 变为 `12`）与模拟 `page`（提供 `url()`）；构造三组调用：① `assertDelta` 返回严格布尔 `true` 且省略 `after`（默认复用 `before`）；② `assertDelta` 内部使用 `expect(...)`/`assert.notEqual(b, a)` 抛错直到收敛（返回 `undefined`）；③ `after()` 在前 2 次轮询抛出瞬态 DOM 重绘异常（如 `Element is detached from DOM`），第 3 次返回新状态。
- 操作步骤：
  1. 分别调用上述 3 组 `actAndObserve(page, { label, before, act, after?, assertDelta, timeoutMs: 1000, intervalMs: 30, logger })`。
  2. 将捕获到的 `[QA_STEP]` stdout 行送入 `buildQaReport`（模拟 1 条关联失败用例的 stdout）。
- 预期结果：
  1. 三组调用（包括 `after()` 瞬态异常重绘场景）均在状态变化后立即收敛（远早于 `timeoutMs`），返回 `{ ok: true, label, before, after, elapsedMs }` 且 `before !== after`。
  2. `logger` 收到合法 `[QA_STEP] {...}` JSON 行，包含 `action: "act"`、`label`、`url` 与含 `before=... -> after=...` 的 `detail`。
  3. 报告层将该 `[QA_STEP]` 解析到 `reproSteps`，HTML 渲染中文动作标签「交互验证」与 `.step-act-act` 徽章。
- 验证方式与证据：Node 单测 + 报告集成断言；保留返回值、日志行与 HTML 渲染片段。

#### TC-11：`actAndObserve` 超时无变化必红、假绿真值拦截、元素缺失/页面关闭立退与参数校验

- 关联需求：[PRD AC-03](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03、BR-03
- 前提与数据：准备 5 组反例：① `act()` 成功执行但状态始终不变（`before === after`）；② `assertDelta` 返回非 `true`/非 `undefined` 的边界值（依次测 `false`、`0`、`null`、`''`、`{ ok: false }`）；③ `before()` 或 `act()` 内部抛出定位失败异常（如 `Error: Locator not found: button[data-filter]`）；④ `after()` 抛出页面已关闭致命错误（`Target page, context or browser has been closed`，且 `page.url()` 同步抛错）；⑤ 缺失必填参数（缺 `label`/`before`/`act`/`assertDelta` 或 `after` 非函数）。
- 操作步骤：
  1. 分别执行上述 5 组 `actAndObserve` 调用并记录耗时、捕获的异常与 `[QA_STEP]` 日志。
- 预期结果：
  1. 场景 ① 在 `timeoutMs` 到期后必抛出 `ACT_AND_OBSERVE_NO_DELTA`，错误信息包含 `label`、超时时间与 `before=... -> after=...` 状态快照，同时写入带 `FAILED:` 前缀的 `[QA_STEP]` 日志。
  2. 场景 ② 收敛真值严格限定为 `verdict === true || verdict === undefined`：`0`/`null`/`''` 等非 `true` 返回值绝不假绿，全部超时抛出 `ACT_AND_OBSERVE_NO_DELTA`。
  3. 场景 ③ `before()` / `act()` 抛错时先输出带 `FAILED:` 的 `[QA_STEP]` 日志，再**立即**原样透传原始错误（耗时远小于 `timeoutMs`，绝不静默跳过或吞错）。
  4. 场景 ④ 命中页面关闭类致命错误后**立即**中止轮询（耗时远小于 `timeoutMs`），`safeUrl(page)` 不触发二次异常并按预期抛错退出。
  5. 场景 ⑤ 立即抛出 `ACT_AND_OBSERVE_INVALID_ARGS`。
- 验证方式与证据：Node 自动化单测；保留错误码、错误消息、日志行与耗时断言。

#### TC-12：`scaffold-suite` 自动同步 `shared/act-and-observe.mjs` 且外部套件仓可直接导入

- 关联需求：[PRD AC-03](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03
- 前提与数据：空白临时目录 `<tmpSuites>`。
- 操作步骤：
  1. 执行 `node lily/bin/lily-qa.mjs scaffold-suite --out <tmpSuites> --app main-site --profile main-site`。
  2. 再增量追加一个非主站应用：`node lily/bin/lily-qa.mjs scaffold-suite --out <tmpSuites> --app ops-admin --profile admin`。
  3. 检查 `<tmpSuites>/shared/act-and-observe.mjs` 与 `<tmpSuites>/shared/main-site/KIT_VERSION.json`，并在 Node 中通过 `file://` URL 动态 `import` 同步后的模块执行一次 `actAndObserve`。
- 预期结果：
  1. `<tmpSuites>/shared/act-and-observe.mjs` 存在且与源码一致。
  2. `KIT_VERSION.json` 的 `files` 清单包含 `act-and-observe.mjs`（按既有相对路径规范 `../act-and-observe.mjs`）。
  3. 同步后的模块在外部套件仓零外部依赖可直接 `import` 并正常执行。
- 验证方式与证据：CLI + 动态导入自动化测试；保留文件存在性与导入调用结果。
- 清理：删除 `<tmpSuites>`。

---

### 3.4 Playwright 原生 `annotations` 告警面板与报告覆盖徽章（AC-04）

#### TC-13：双分支原生 `qa-warning` 告警提取聚合、覆盖对账徽章（PASS/缺口双态）与三端对齐 + XSS 防护

- 关联需求：[PRD AC-04](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-04
- 前提与数据：准备两类 Playwright JSON 输入（分别覆盖 `pwJson.suites` 嵌套分支与 `pwJson.tests` 扁平分支），包含：① 用例 1 的 `test.annotations` 与 `lastResult.annotations` 含同内容重复 `{ type: 'qa-warning', description: '/es-mx/ 首页缺少可见 <h1>' }`（单测内去重）；② 用例 2 也报同文案 `qa-warning`（跨用例按 `(type, description)` 聚合，`count: 2`）；③ 大小写变体 `{ type: 'QA-ADVISORY', description: '建议补充 </script><img onerror=alert(1)>' }` 与恶意 URL `javascript:alert(1)`；④ 普通非告警注解 `{ type: 'tag', description: '@smoke' }`（不应混入告警区）。另准备 2 份 `coverage.json`：A（`ok: true`，100% 覆盖）与 B（`ok: false`，含 `missingTasks`、`packedTasks`、`uncoveredRoutes` 与 XSS 标题文本）。
- 操作步骤：
  1. 分别用 `suites` 分支与 `tests` 分支输入，并搭配 `coverage.json` A 与 B，执行 `node lily/bin/lily-qa.mjs report --input <pw.json> --coverage <cov.json> --out <outDir>`。
  2. 解析产出的 `index.html`（含 `#qa-report-data` 与 `#qa-ai-packet` JSON 脚本块）与 `triage-summary.json`。
- 预期结果：
  1. 双分支均正确提取并过滤非告警注解：仅产出 2 条聚合告警（`qa-warning` `count === 2` 含两条所属 `tests`，`qa-advisory` `count === 1`），`tag` 注解被忽略，单测内重复告警不翻倍计数。
  2. HTML 报告渲染导航栏「非阻断告警」计数胶囊与 `#sec-warnings` 独立告警面板（展示聚合告警文本、命中数与所属用例标题）；顶栏展示覆盖对账徽章（A 显示 PASS 态与应覆/实覆比例，B 显示缺口态并在 `#sec-coverage` 展示缺失/打包/未覆盖路由明细）。
  3. `triage-summary.json`、`#qa-ai-packet` 与 `#qa-report-data` 三者的 `warnings` 与 `coverage` 结构与数值完全一致。
  4. 全量安全转义（`escapeXml`/`safeNum`/`safeExternalUrl`）：告警与覆盖文案中的 `</script><img onerror=alert(1)>` 被转义、无 `href="javascript:`/`src="javascript:` 渲染，且 `#qa-report-data` 与 `#qa-ai-packet` 均能被 `JSON.parse` 无错解析。
- 验证方式与证据：CLI + HTML/JSON 断言测试；保留解析后的结构比对结果。
- 清理：删除临时报告目录 `<outDir>`。

#### TC-14：无告警且不传 `--coverage` 时的完全向后兼容

- 关联需求：[PRD AC-04](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-04、BR-05
- 前提与数据：不含任何 `annotations` 的标准 Playwright JSON（全绿或含普通失败），调用 `lily-qa report` 时**不传** `--coverage`。
- 操作步骤：
  1. 执行 `node lily/bin/lily-qa.mjs report --input <plain-pw.json> --out <outDir>`。
- 预期结果：
  1. 命令成功退出（`exitCode = 0`），HTML 报告不渲染空告警面板（无 `#sec-warnings` 空卡片）且不渲染覆盖对账徽章或空 `#sec-coverage` 区块。
  2. `triage-summary.json` 与 `#qa-ai-packet` 保持向后兼容（`summary.warningCount === 0`、`warnings: []`、`coverage: null` 或省略，且既有字段无缺失）。
- 验证方式与证据：CLI + 报告回归测试；保留 HTML 区块检查与 JSON 快照断言。
- 清理：删除 `<outDir>`。

---

### 3.5 零规则堆叠、行为变异反证与 Skill 门禁（AC-05）

#### TC-15：零规则堆叠硬校验与双路径行为变异反证（故障态必红 → 修复态必绿）

- 关联需求：[PRD AC-05](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03、FR-05、BR-03
- 前提与数据：完成本 Feature 代码改动后的本地仓库，以及 1 份在 `test()` 内使用 `actAndObserve`（内部 `assertDelta` 调用 `expect(...)`）的示例 `.spec.ts`。
- 操作步骤：
  1. **零规则堆叠核验**：在仓库根目录执行 `git diff -- lily/src/verify-spec.mjs`，并对使用 `actAndObserve` 的示例 `.spec.ts` 执行 `lily-qa verify-spec`。
  2. **变异反证 A（交互假绿反证）**：在测试夹具中构造一个筛选按钮点击后「故意不更新列表（故障态）」的场景运行 `actAndObserve`，记录结果；随后恢复点击联动更新列表（修复态）再次运行同一断言。
  3. **变异反证 B（覆盖偷懒反证）**：对 1:1 全绿样例分别注入 2 种偷懒变异（删除 1 条 `test()`；把 2 个叶子 ID 合并进同 1 个 `test()`）运行 `lily-qa check-coverage`，记录结果；恢复 1:1 映射后再次运行。
- 预期结果：
  1. `git diff -- lily/src/verify-spec.mjs` 输出完全为空（0 新增正则规则）；且按推荐写法编写的 `actAndObserve` 示例 spec 通过 `verify-spec`（`ok: true`）。
  2. 变异反证 A：故障态 `actAndObserve` 确定性失败（红灯，报 `ACT_AND_OBSERVE_NO_DELTA`）；修复态确定性通过（绿灯）。
  3. 变异反证 B：两种偷懒变异态 `check-coverage` 均确定性失败（`exitCode = 1`）；恢复后确定性通过（`exitCode = 0`）。
- 验证方式与证据：命令执行输出 + 自动化变异单测；保留 `git diff` 空输出与红→绿双态日志。

#### TC-16：Skill 三级门禁固化、9 个 Skill Token 预算与 References 合规校验

- 关联需求：[PRD AC-05](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-05、BR-05
- 前提与数据：更新后的 `lily/skills/lily-qa-{plan,gen,auto}/SKILL.md`、`lily/references/coverage-confirmation-protocol.md` 与 `lily/references/test-verification-gate.md`。
- 操作步骤：
  1. 检查 `lily-qa-plan`、`lily-qa-gen`、`lily-qa-auto` 三个 Skill 正文，核对是否包含「功能点确认 → 5 类用例确认（含 `na + naReason`）→ 1 叶子 = 1 `test()` → `check-coverage` 1:1 对账」、「`actAndObserve`」、「原生 `annotations`」与「行为变异反证」要点。
  2. 检查 `lily/references/coverage-confirmation-protocol.md` 存在、无 YAML frontmatter，包含 `--listed`（`playwright test --list --reporter=json`）、`actAndObserve` 内使用 `expect(...)` 兼容零改动 `verify-spec.mjs` 以及超大站点脑图拆图/布局指引；且 `lily/references/test-verification-gate.md` 包含 Gate 7 `check-coverage` 说明且无 frontmatter。
  3. 运行 `node --test lily/test/skills-contract.test.mjs`。
- 预期结果：
  1. 3 个 Skill 完整覆盖三级确认、机械对账与原语协议，且全部 9 个 `lily-qa-*` Skill 均满足 `<= 120` 行、`<= 5120` 字节、`disable-model-invocation: true`、盲测禁读 `TEST_PLAN*.md`、零 `gstack-skill-load`、零 `agent-tech-diagram`。
  2. `verifyReferencesManifest`（含 `UPSTREAM.json` sha256）与零 frontmatter 校验 100% 通过。
- 验证方式与证据：自动化测试 + 文档人工核验；保留 9 个 Skill 实测行数/字节数与 `skills-contract.test.mjs` 输出。

---

### 3.6 全量回归与多 IDE 同步端到端闭环（AC-06）

#### TC-17：全量单测回归、沙箱 `sync`/`doctor` 与独立 Runtime CLI 端到端链路

- 关联需求：[PRD AC-06](../spec/PRD.md#7-验收标准acceptance-criteria)、BR-05
- 前提与数据：清除所有 LLM API Key 环境变量（确保执行期 0 LLM）；创建隔离沙箱 Home `<tmpHome>`（预置模拟 `.lily-sdd/` 与自定义 `lily-qa-custom`）与临时套件目录 `<tmpSuites>`。
- 操作步骤：
  1. 在仓库根目录执行 `npm run lily:test`。
  2. 在隔离沙箱执行 `node lily/bin/lily-qa.mjs init --tools antigravity,claudecode,codex,dsh --home <tmpHome>`，随后执行 `sync --home <tmpHome>` 与 `doctor --home <tmpHome>`。
  3. 直接使用同步后的独立运行时 CLI（`<tmpHome>/.lily-qa/runtime/bin/lily-qa.mjs`）串跑完整闭环：`mindmap` → `scaffold-suite` → `check-coverage --out <cov.json>` → `report --coverage <cov.json>`。
  4. 校验 `<tmpHome>/.lily-sdd/` 与 `lily-qa-custom` 未被修改，且 `<tmpHome>/.lily-qa/references/coverage-confirmation-protocol.md` 已同步就绪。
- 预期结果：
  1. `npm run lily:test` 全部测试套 0 失败、0 跳过。
  2. `init` / `sync` / `doctor` 均返回 `ok: true` 且 `exitCode = 0`；无 `lily-sdd` 变更，无外部非受管 Skill 泄漏。
  3. 独立 runtime CLI 成功执行全部 4 个子命令并产出完整 `mindmap.{svg,png,html}`、`shared/act-and-observe.mjs`、`coverage.json`、`index.html`、`triage-summary.json`，全程 0 LLM 调用。
- 验证方式与证据：真实命令串跑；保留各步命令、cwd、退出码及产物清单。
- 清理：删除 `<tmpHome>` 与 `<tmpSuites>`（不在验收阶段污染真实 `$HOME`；真实宿主 `lily-qa sync` 仅在明确授权发布同步时执行）。

## 4. 契约确认记录与已关闭缺口

以下 6 项在初版测试规划中识别的契约边界已在 Round 1 架构评审后的 [TECH_DESIGN.md](../design/TECH_DESIGN.md) 中全部明确并同步至上述用例（当前**无阻塞待确认项**）：

| 编号 | 原识别缺口 | 已锁定契约（同步来源：`TECH_DESIGN.md` Round 1 修订版） | 对应更新用例 |
|---|---|---|---|
| Q-01 | `actAndObserve` 与零改动 `verify-spec.mjs` 兼容性 | 在 `coverage-confirmation-protocol.md` 与 Skill 中约定 `assertDelta` 内调用 `expect(...)`（或对返回值 `expect(res.ok).toBe(true)`）；同时收紧收敛真值为 `verdict === true \|\| verdict === undefined`（拦截 `0`/`null`/`''` 假绿），无需修改 `verify-spec.mjs` | TC-10, TC-11, TC-15, TC-16 |
| Q-02 | `--results` 对 `failed` 与多 project 结果口径 | 同一叶子在多 project 下只要至少 1 条实际执行（`passed` 或 `failed`）即不计 `unexecutedTasks`；`executionStatus` 优先级为 `failed > passed > skipped > unexecuted` | TC-09 |
| Q-03 | 动态数据驱动外循环静态解析边界 | 不堆叠脆弱外循环解析正则：新增 `--listed <pw-list.json>` 消费 Playwright 原生 `--list --reporter=json`，`--specs` 仅解析字面量标题并报告 `dynamicTestTitlesDetected`，主源优先级 `--results > --listed > --specs` | TC-03, TC-06 |
| Q-04 | `--routes` 输入格式与防偷懒后门口径 | `.json` 支持 `string[]` / `{ routes }` / `Array<{ path\|route\|url }>`，`.txt` 忽略空行与 `#` 注释；路径压缩 `// → /`；仅统计 `verdict === 'covered'` active 叶子与合法 `na` 叶子路由，严禁计入 `feature.routes` 与 `missing` 叶子 | TC-07 |
| Q-05 | `actAndObserve` 轮询中 `after()` 瞬态抛错容错 | `after()` 纳入轮询 `try/catch` 容忍 DOM 重绘瞬态异常，页面/上下文关闭类错误立退；`before()`/`act()` 失败仍输出 `FAILED` `[QA_STEP]` 并原样立即抛错 | TC-10, TC-11 |
| Q-06 | 深层子树 5 类汇总与全树 ID 查重 | `feature` 节点递归收集整棵子树所有叶子核对 5 类；全树显式节点 ID 查重产出 `duplicateNodeIds` / `duplicateNodeIdCount`；点分 ID 边界正则排除 `.` | TC-04, TC-05, TC-08 |

## 5. 执行状态

- 当前仅完成测试计划编写与 Round 1 修订契约同步，**尚未执行业务验收**（全部用例 TC-01 ~ TC-17 状态：`未执行`）。
- 验收执行前置条件：实施切片 S1 ~ S6 落地完成，本机具备 Node 22+ 环境（无需浏览器外网或 LLM API Key）。
