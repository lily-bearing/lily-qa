# PRD：QA 用例防偷懒与覆盖对账机制

> Feature：998 | Profile：standard | 状态：draft | 负责人：FengShangjie
> 需求来源：当前会话明确确认的防偷懒与三级确认闭环需求 | 模板来源：standard（沿用本项目 `lily-specs/999` 标准 PRD 结构；项目尚无本地 `_templates/`）

[返回需求简报](../BRIEF.md)

## 1. 背景与目标（Why）

- **背景/痛点**：
  1. **用例缺漏与偷懒压缩**：在 `www.lily-bearing.com` 首次全站自动化实战中，主站实际包含 145+ 静态页面模板、多语种路由、44 个分类与博客/搜索/详情链路，但模型倾向把多页面与多检查点压缩成少量粗粒度测试，甚至把几十个路由塞进同一个 `test()` 循环，导致单页失败阻断后续页面、视频无法精准定位、覆盖率虚高。
  2. **缺乏“先确认、后生成、再逐项核对”的硬门禁**：模型常跳过人工确认直接写代码，或者口头声称覆盖全面却漏掉边界/异常/安全埋点/视觉响应式等关键类型，事后难以逐条核对。
  3. **弱交互假绿（Fake-Green）**：在下拉筛选、分页、询盘弹窗、表单联动等场景中，模型习惯写 `if (count > 0) click()` 后只断言 `200` 或页面可见，元素缺失或点击无效时测试照样绿灯；而如果靠堆叠几十条脆弱的静态正则规则（Rule Stacking），维护成本高且容易误伤。
  4. **非阻断告警被 `console.log` 吞没**：如 `/es-mx/` 与 `/de-de/` 首页缺少可见 `<h1>` 等 P1 SEO 告警只打在 stdout 中，HTML 报告和 `triage-summary.json` 里不可见，研发和 AI 分诊容易漏看。
- **目标**：
  1. **以零规则堆叠的第一性原理**，在 `lily-qa` 中建立**「功能点确认 → 每功能点 5 类用例确认 → 写完测试逐项 1:1 机械对账」**闭环，从流程与机械校验双端根治漏测与偷懒。
  2. 提供**单个通用交互原语 `actAndObserve`** 与**行为变异反证**替代正则规则堆叠，根治 `if (count > 0)` 静默跳过与弱交互假绿。
  3. 对齐 **Playwright 原生能力**（1 页面/1 叶子 = 1 独立 `test()`、`testInfo.annotations` 非阻断告警面板、报告头部覆盖对账徽章），做到人眼与 AI 一眼看清覆盖缺口与非阻断风险。
- **成功指标**：
  - `lily-qa check-coverage` 对 100% 缺漏、虚标 `done`、多任务打包进同一 `test()`、未覆盖路由、缺失 5 类用例交代的负面样例均确定性返回非零退出码（`exitCode = 1`），正常 1:1 映射样例 100% 通过。
  - `shared/act-and-observe.mjs` 在元素缺失、点击无状态变化时必红，在异步状态变化收敛时必绿，并自动输出 `[QA_STEP]` 轨迹。
  - Playwright 原生 `annotations`（`type: 'qa-warning'`）100% 进入 HTML 报告专属告警区、`#qa-ai-packet` 与 `triage-summary.json`。
  - `verify-spec.mjs` **零新增脆弱正则规则**；全部 9 个 `lily-qa-*` Skill 保持在 `SKILL_TOKEN_LIMITS`（≤ 120 行、≤ 5 KB）内，既有单测与隔离测试 100% 保持绿灯。

## 2. 用户与场景（Who / When）

| 用户故事 ID | 目标用户 | 触发场景 | 用户故事：作为…我希望…以便… | 关联需求 |
|---|---|---|---|---|
| US-01 | 业务研发 / 测试负责人 | 启动新项目或全站自动化规划（`/lily-qa-plan` / `/lily-qa-auto`） | 作为负责人，我希望 AI 先列出完整**功能点清单**（对照真实路由/页面清点）让我确认，再针对**每个功能点展开 5 类用例**让我逐项确认，不适用项必须写明 `N/A + 理由`，避免 AI 偷懒少写用例 | FR-01, FR-05 |
| US-02 | 业务研发 / QA 审阅人 | AI 写完 `.spec.ts` 自动化代码后验收 | 作为审阅人，我希望用确定性 CLI（`lily-qa check-coverage`）把确认后的每一条叶子用例与真实可执行的 Playwright `test()` 逐项 1:1 对账，自动揪出漏写、虚标完成、或把多条用例塞进一个 `test()` 的偷懒行为 | FR-02, FR-04 |
| US-03 | 自动化用例作者 / Generator | 编写筛选、分页、弹窗、Tab、搜索、表单等交互用例 | 作为用例作者，我希望调用一个通用的 `actAndObserve` 原语（读前置状态 → 无静默跳过执行动作 → 断言状态增量变化 + 自动记步），不必记一堆零散规则就能防止假绿 | FR-03 |
| US-04 | 研发 / 负责人查阅报告 | 跑完回归查看 HTML 报告与 AI 诊断包 | 作为报告读者，我希望在报告顶部看到覆盖对账徽章（已覆/应覆/缺口），并在独立板块看到 Playwright 原生 `qa-warning` 非阻断告警（如缺 `<h1>`），不再翻 stdout 日志 | FR-04 |

## 3. 总体业务流程

### BF-01：三级门禁闭环（功能点确认 → 全类型用例确认 → 1:1 机械对账）

```mermaid
flowchart LR
    A["清点真实路由/代码/需求"] --> B["Stage 1：输出功能点清单<br/>(FP-01..N) + 路由覆盖对照"]
    B --> C{"人工确认功能点?"}
    C -->|补充/删改| B
    C -->|确认通过| D["Stage 2：逐功能点检查 5 类用例<br/>写入 qa-mindmap.json<br/>(不适用须标 na + naReason)"]
    D --> E{"人工确认全量用例?"}
    E -->|补充/调整| D
    E -->|确认通过| F["Stage 3：1 叶子 = 1 test() 编写 .spec.ts<br/>交互用 actAndObserve · 非阻断用 annotations"]
    F --> G["确定性门禁校验<br/>verify-spec + check-coverage + 变异反证"]
    G --> H{"check-coverage<br/>1:1 全对齐?"}
    H -->|缺漏/打包/虚标| F
    H -->|100% 对齐| I["执行 Playwright + lily-qa report<br/>展示覆盖徽章 + 非阻断告警面板"]
```

**流程说明**：
- **唯一真源（Single Source of Truth）**：复用 `qa-mindmap.json` 作为功能点与用例清单唯一真源，不引入第二套平行任务文件；`mindmap` 渲染引擎继续无损产出 `SVG / PNG / HTML`。
- **机械对账取代口头承诺**：AI 不能自称“已全部覆盖”，必须通过 `lily-qa check-coverage` 产出逐项核对清单并退出码为 `0`。

## 4. 功能需求（What）

### 4.1 新增与增强需求

| 需求编号 | 触发条件 | 输入 | 预期行为 | 输出/结果 | 关联规则 |
|---|---|---|---|---|---|
| FR-01 | 规划或更新测试范围（`/lily-qa-plan`、`/lily-qa-auto`、`qa-mindmap.json` 校验） | `qa-mindmap.json`（含 `root → 功能点节点 → 叶子用例节点`） | 扩展 `qa-mindmap.json` Schema 向后兼容支持可选元数据：`status` 新增 `'na'`（不适用）；节点支持可选 `caseType`（`positive` / `boundary` / `interaction` / `security_tracking` / `layout_seo`）、`naReason`（`status === 'na'` 时必填理由）、`route`（可选路由路径或路由数组）及 `nodeKind`（`'feature'` / `'case'`）。旧版不带这些字段的 `qa-mindmap.json` 100% 兼容 | `validateMindmapModel` 保留规范化字段；`mindmap` 渲染支持 `na` 灰态徽章且不破坏现有布局与交互 HTML | BR-01, BR-05 |
| FR-02 | 执行 `lily-qa check-coverage` CLI | `--mindmap <qa-mindmap.json>`、`--specs <dirOrFile>`（或 `--results <playwright.json>`）、可选 `--routes <routes.json\|txt>`、可选 `--strict-types`（校验每个功能点覆盖全部 5 类）、可选 `--out <coverage.json>` | 确定性解析 `qa-mindmap.json` 所有叶子节点，提取每个真实 `test()` 声明（或结果）中引用的用例 ID，执行 1:1 机械对账，检测 5 类偷懒缺陷：① `missingTasks`（非 `na` 叶子未在任何 `test()` 中出现）；② `phantomDone`（标 `status: "done"` 但无对应 `test()`）；③ `packedTasks`（多个叶子 ID 被塞进同一个 `test()`，破坏 1 叶子/1 页面 = 1 `test()` 独立性）；④ `uncoveredRoutes`（传入 `--routes` 时，清单中存在未被任何节点/用例覆盖的路由）；⑤ `incompleteFeatureTypes`（开启 `--strict-types` 或功能点带 `nodeKind: "feature"` 时，某功能点未完整交代全部 5 种类型，即既无有效用例也无 `status: "na" + naReason`）。同时支持可选 `--results <playwright.json>` 交叉验证运行结果，禁止未跑或 skipped 冒充通过 | 标准 JSON 对账报告 + 逐项核对表（`items: [{ id, featureId, label, caseType, status, matchedTest, file, verdict }]`）+ 汇总统计；任一阻断缺陷存在时退出码 `1`，全部对齐时退出码 `0` | BR-01, BR-02, BR-04 |
| FR-03 | 在业务 `.spec.ts` 中编写状态变更类交互测试，或运行 `lily-qa scaffold-suite` | `page`、`{ label, before, act, assertDelta, timeoutMs, intervalMs }` | 提供唯一通用交互原语 `lily/src/act-and-observe.mjs` 并由 `scaffold.mjs` 自动同步至套件仓 `shared/act-and-observe.mjs`。执行流程：① 调用 `before()` 读取前置可观测态；② 直接执行 `act()`（不提供静默跳过机制，定位不到直接失败）；③ 在 `timeoutMs` 内轮询读取 `after()` 并通过 `assertDelta(before, after)` 验证真实增量变化（无需 `waitForTimeout`）；④ 自动输出结构化 `[QA_STEP]` JSON 日志（含动作名、前后摘要与 URL）供报告复现步骤直接消费 | 交互未生效或目标缺失时必抛出带 `before`/`after` 快照的明确断言错误；成功时返回 `{ before, after, elapsedMs }` 并写入 `[QA_STEP]` | BR-03, BR-04 |
| FR-04 | 运行 `lily-qa report` 生成 HTML 报告与 `triage-summary.json` | Playwright JSON（含原生 `testInfo.annotations`）、可选 `--coverage <coverage.json>` | ① 在 `fingerprint.mjs` 中提取 Playwright 原生 `annotations`（兼容 `test.annotations` 与 `result.annotations`）中 `type === 'qa-warning'` 的告警条目；② 在 `renderer.mjs` 中新增专属**「⚠️ 非阻断告警」**面板与导航计数，同时写入 `triage-summary.json` 与 `#qa-ai-packet` 的 `warnings` 字段；③ 当提供 `--coverage <coverage.json>` 时，在报告头部与概览区展示**覆盖对账徽章**（通过/缺口数、应覆/实覆比例、N/A 数），并输出至 `triage-summary.json` 与 `#qa-ai-packet` 的 `coverage` 字段 | 报告同时呈现「阻断故障（P0/P1）」「非阻断告警（Annotations）」「覆盖对账（1:1 Checkoff）」三层完整质量视图 | BR-05 |
| FR-05 | 研发调用 `/lily-qa-plan`、`/lily-qa-gen`、`/lily-qa-auto` | 需求/路由/源码/变更 diff | 将**两步强制确认协议**（Step 1 功能点清单确认 → Step 2 每功能点 5 类用例确认 → Step 3 编写 1:1 测试并跑 `check-coverage` 逐项核对）、`actAndObserve` 原语、1 页面 = 1 `test()` 与原生 `testInfo.annotations`、以及行为变异反证（Gate 2）精炼写入上述 3 个 Skill，并把详细说明下沉至 `lily/references/coverage-confirmation-protocol.md` 与 `lily/references/test-verification-gate.md` | 9 个 Skill 全部 ≤ 120 行、≤ 5 KB；`lily-qa sync` 同步全局 IDE 成功；`verify-spec.mjs` 零新增脆弱正则规则 | BR-03, BR-05 |

## 5. 业务规则与约束（Rules）

| 规则 ID | 约束内容 | 关联需求 |
|---|---|---|
| BR-01 | **单一真源（Single Source of Truth）**：功能点与用例任务直接复用 `qa-mindmap.json`，不新增平行的 `tasks.json` 或手工 Markdown 勾选表，避免双源漂移 | FR-01, FR-02 |
| BR-02 | **5 大通用用例类型完备性**：任何功能点在 Step 2 展开时必须逐一检查 5 类通用维度：`positive`（正向主流程）、`boundary`（边界与异常）、`interaction`（交互与状态联动）、`security_tracking`（安全/权限/埋点零污染）、`layout_seo`（视觉/响应式/SEO）。若某类对当前功能点确实不适用，**必须显式建叶子标记 `status: "na"` 并填写 `naReason`**，禁止静默省略 | FR-01, FR-02, FR-05 |
| BR-03 | **零规则堆叠（No Rule Stacking）**：严禁在 `verify-spec.mjs` 中新增碎片化的正则 Lint 规则，严禁为每个页面造窄口径断言封装；防弱交互只靠单一通用原语 `actAndObserve` + 行为级变异反证（注入故障必红 → 恢复必绿） | FR-03, FR-05 |
| BR-04 | **1 叶子 = 1 独立 `test()` 粒度**：每个激活的用例叶子必须有自己独立的 Playwright `test()`，禁止把多个叶子 ID 或多个巡检页面合并进单个 `test()` 循环，确保录屏、重试、耗时与 `sampleUrls` 精准隔离 | FR-02, FR-05 |
| BR-05 | **严格向后兼容与零污染**：旧版 `qa-mindmap.json`、旧版 `lily-qa report`（不传 `--coverage`、无 `annotations`）、全部既有 20+ 单测、Skill Token 预算（`AC-02`）及 `lily/references/` 零 frontmatter 约束（`AC-03`）必须 100% 保持兼容；执行期继续严格 **0 LLM** | FR-01, FR-04, FR-05 |

## 6. 范围与边界（Scope）

- **包含**：
  - `lily/src/mindmap/schema.mjs` & `lily/src/mindmap/{svg,html,layout}.mjs`（兼容 `na` 状态与可选用例元数据）
  - `lily/src/check-coverage.mjs` + `lily/bin/lily-qa.mjs` 新增 `check-coverage` 命令与 `report --coverage` 参数
  - `lily/src/act-and-observe.mjs` + `lily/src/scaffold.mjs` 自动同步到 `shared/act-and-observe.mjs`
  - `lily/src/report/{fingerprint,index,renderer}.mjs`（Playwright 原生 `qa-warning` 告警提取/渲染 + 覆盖对账徽章）
  - `lily/skills/lily-qa-{plan,gen,auto}/SKILL.md` + `lily/references/coverage-confirmation-protocol.md` + `lily/references/test-verification-gate.md`
  - 全量单元测试、正反例变异验证及 `lily-qa sync` 同步
- **不包含**：
  - 不在 `verify-spec.mjs` 中新增正则 Lint 规则
  - 不改动 `lily-php-service` / `lily-site` 任何业务源码或工作区
  - 本 Feature 交付本身不包含远端 `git push` 或 `reports.lily-bearing.com` 线上发布

## 7. 验收标准（Acceptance Criteria）

| AC 编号 | 验收维度 | 可判定验收条件（全部需实测通过） | 关联需求 |
|---|---|---|---|
| **AC-01** | Mindmap Schema 与 5 类元数据兼容 | `validateMindmapModel` 接受含 `nodeKind`、`caseType`（5 类枚举）、`status: "na"` + `naReason`、`route` 的新版 `qa-mindmap.json`；当 `status === "na"` 且缺 `naReason` 时明确抛错；当 `caseType` 非法时明确抛错；旧版不含扩展字段的 JSON 100% 兼容且 `renderMindmap` 正常输出无重叠 `SVG / PNG / HTML` | FR-01, BR-01, BR-02, BR-05 |
| **AC-02** | `check-coverage` 1:1 机械对账（正例 + 全部反例） | 运行 `lily-qa check-coverage`：① 完整 1:1 映射样例返回 `ok: true`、`exitCode = 0` 并输出逐项对账表；② 漏写 1 条叶子 → `missingTasks` 非空且 `exitCode = 1`；③ 标 `done` 但无对应 `test()` → `phantomDone` 非空且 `exitCode = 1`；④ 把 2 个叶子 ID 塞进同 1 个 `test()` → `packedTasks` 非空且 `exitCode = 1`；⑤ 传入 `--routes` 且漏 1 条路由 → `uncoveredRoutes` 非空且 `exitCode = 1`；⑥ 开启 `--strict-types` 且某功能点漏某类型且未标 `na` → `incompleteFeatureTypes` 非空且 `exitCode = 1`；⑦ 传入 `--results` 且某已匹配用例实际为 `skipped` 或缺失执行记录 → `unexecutedTasks` 非空且 `exitCode = 1` | FR-02, BR-02, BR-04 |
| **AC-03** | 通用交互原语 `actAndObserve` 与脚手架同步 | `actAndObserve` 单测验证：① 状态异步变化满足 `assertDelta` 时返回 `{ before, after, elapsedMs }` 且输出合法 `[QA_STEP]` JSON 日志；② `act()` 触发后状态未变化或 `assertDelta` 失败时在超时后抛错（含 `before`/`after` 诊断）；③ `act()` 自身抛错（如元素不存在）立即失败绝不静默跳过；④ `scaffoldSuite` 自动同步 `shared/act-and-observe.mjs` 且 `KIT_VERSION.json` 包含该文件 | FR-03, BR-03 |
| **AC-04** | Playwright 原生 `annotations` 告警面板与报告覆盖徽章 | `buildQaReport` 解析含 `annotations: [{ type: 'qa-warning', description: '...' }]` 的 Playwright JSON 并传入 `--coverage`：① HTML 报告渲染「非阻断告警」面板（含精确文本与用例标题）与覆盖对账徽章；② `triage-summary.json` 与 `#qa-ai-packet` 同时包含结构化 `warnings` 与 `coverage`；③ 不传 `--coverage` 且无告警时，报告保持完全兼容且不渲染空面板 | FR-04, BR-05 |
| **AC-05** | 零规则堆叠 + 行为变异反证 + Skill 门禁 | ① `git diff lily/src/verify-spec.mjs` 确认未新增任何脆弱静态正则规则；② 单元测试包含至少 1 组变异反证（故障态 `actAndObserve` / `check-coverage` 必红，修复态必绿）；③ `lily-qa-plan` / `lily-qa-gen` / `lily-qa-auto` 明确固化“功能点确认 → 5 类用例确认 → `check-coverage` 1:1 核对”流程且全部 9 个 Skill 通过 `AC-02` Token 预算校验与 `AC-03` references 零 frontmatter 校验 | FR-05, BR-03, BR-05 |
| **AC-06** | 全量回归与多 IDE 同步验收 | `npm run lily:test` 全部通过（0 失败），`node lily/bin/lily-qa.mjs sync` 成功同步全部目标 IDE 宿主且 `lily-qa doctor` 通过，执行期 0 LLM 调用 | BR-05 |
