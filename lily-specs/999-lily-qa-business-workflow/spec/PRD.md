# PRD：LILY QA 独立业务自动化测试工作流

> Feature：999 | Profile：standard | 状态：draft | 负责人：FengShangjie
> 需求来源：当前会话确认的需求全景与约束 | 模板来源：standard（参考 `lily-sdd` 标准 PRD 结构；目标项目尚无本地 `_templates/`）

[返回需求简报](../BRIEF.md)

## 1. 背景与目标（Why）

- **背景/痛点**：
  1. 研发团队无专职 QA，技术栈跨 PHP（`lily-php-service`）、Qwik/Node（`lily-site`）、Java（`lily-searcher-service` / `lily-auth-amp` / `lily-ai-service`）、Vue/React（`lily-ops`），且业务需求多以飞书单据或代码变更为主、缺乏重型 PRD。
  2. 现有 `lily-sdd` 专注研发交付流（含开发视角单测计划），若将 QA 自动化直接塞进 `lily-sdd`，会导致同源漏测（QA 直接照抄开发自测项）、Skill 触发串用和上下游上下文污染。
  3. 开源 `gstack` 原生 Skill 体积大、Token 消耗高，且自带 `office-hours / autoplan / plan-* / review / ship` 等与 `lily-sdd` 冲突的流程 Skill。
  4. 主站（`www.lily-bearing.com`，444,981 SKU / 2,173 子类 / 5 语种）为只读站点，存在维度脏数据、404/坏图、GA4 埋点污染风险、SEO/CWV 退化及 Bucketeer AB 分流校验等强业务诉求；同时内部后台（`lily-ops`）、鉴权平台（`lily-auth-amp`）与 AI RAG 服务（`lily-ai-service`）也需要统一框架承接。
- **目标**：
  1. 基于已 fork 的 `lily-qa`（`garrytan/gstack v1.116.0`），参考 `lily-sdd` 多 IDE 分发模式，打造一套**与 `lily-sdd` 100% 物理与上下文隔离**的全员共享独立 QA 自动化工作流。
  2. 以**低 Token 消耗**为硬约束，融合 **Playwright Test Agents 三段式闭环（Planner/Generator/Healer）+ `@playwright/cli` + `QASkills.sh` 内部参考库 + 全内置四周发散用例思维导图**，让每个研发改完代码即可通过真实浏览器实测并固化**零 LLM 的标准 Playwright `.spec.ts` 代码**。
  3. 确立「`lily-qa` 工具工作流仓 + `lily-qa-suites` 统一业务自动化用例库」架构，Phase 1 优先落地全量工具底座、主站（`main-site`）公共夹具与 `reports.lily-bearing.com` 风格报告生成器，并预留 `admin` / `auth-platform` / `ai-service` Profile 扩展能力。
- **成功指标**：
  - 全量 `lily-qa-*` Skill 文件均满足精简低 Token 预算（每份 SKILL.md 正文 ≤ 120 行，无 `gstack` 冗长 preamble）。
  - 在同时安装了 `lily-sdd` 的临时多 IDE 宿主目录中安装/同步 `lily-qa`，`lily-sdd` 所有文件与配置零变更、零覆盖、零 QASkills/`@playwright/cli` 全局 Skill 泄漏。
  - 思维导图引擎零外部 Skill 依赖（不引用 `agent-tech-diagram`），纯 Node 零浏览器产出全展开 SVG + 高清 PNG + 单文件离线交互 HTML。
  - 执行期（Playwright 巡检、维度特征聚合、指纹去重、HTML 报告生成）严格 **0 LLM 调用**。

## 2. 用户与场景（Who / When）

| 用户故事 ID | 目标用户 | 触发场景 | 用户故事：作为…我希望…以便… | 关联需求 |
|---|---|---|---|---|
| US-01 | 全体研发工程师 | 首次在本机/IDE 接入 QA 工作流 | 作为研发，我希望一条命令把 `lily-qa` 安装到我使用的 IDE（Antigravity/Claude/Codex/Cursor 等）且完全不干扰 `lily-sdd`，以便随时手动调用 QA 流程 | FR-01, FR-02 |
| US-02 | 业务研发 | 改完代码准备提测/发版 | 作为研发，我希望在业务仓敲 `/lily-qa-auto`（或分步 `plan → gen → run`），先看到可视化测试用例思维导图，再由浏览器实测生成/更新标准 Playwright 代码并跑出报告，以便不靠专职 QA 也能守住质量 | FR-02, FR-04, FR-05 |
| US-03 | 主站研发/负责人 | 主站发版前后或日常巡检 | 作为主站研发，我希望开箱即用主站只读守卫、15 位 `lily.` `__trackId`、AB 锁桶、GA4 `204` 零污染拦截、SEO/CWV、坏图与维度特征差异检测，以便安全巡检 40w SKU 且不污染线上数据 | FR-07, FR-08 |
| US-04 | 研发排查故障 | 收到测试报告失败通知 | 作为研发，我希望将 `reports.lily-bearing.com` 风格的报告（内嵌 JSON 现场）交给 `/lily-qa-triage` 做按指纹去重的低 Token 复现诊断，区分代码真 Bug 与存量数据/脆用例，绝不把真 Bug 偷偷修绿 | FR-04, FR-08 |
| US-05 | 团队负责人/架构师 | 新增后台/鉴权/AI 业务系统 | 作为团队负责人，我希望全公司只维护 1 个统一业务自动化代码库（按 `suites/<app>/` 分目录），通过 `/lily-qa-init` 一键注册新应用（`main-site` / `admin` / `auth-platform` / `ai-service`），以便多仓库统一管理与后续接入 Spug/K8s | FR-06 |

## 3. 总体业务流程

### BF-01：研发改动驱动的独立 QA 闭环（`/lily-qa-auto`）

**参与者与起止**：业务研发在任意业务仓（如 `lily-php-service` / `lily-site` / `lily-ops`）手动触发 `/lily-qa-auto`（或分步执行原子 Skill），至产出零 LLM `.spec.ts` 用例、用例思维导图及 `reports.lily-bearing.com` 风格诊断报告结束。

```mermaid
flowchart LR
    A["手动触发 /lily-qa-auto"] --> B["确定性脚本算 diff 影响面<br/>(0 Token)"]
    B --> C["/lily-qa-plan 盲测规划<br/>轻量浏览器探路 + QASkills 参考<br/>(禁读 TEST_PLAN.md)"]
    C --> D["内置引擎渲染用例思维导图<br/>(SVG + PNG + 离线交互 HTML)"]
    D --> E["/lily-qa-gen 边踩真实页面<br/>边固化零 LLM .spec.ts"]
    E --> F["/lily-qa-run 零 LLM 执行<br/>+ 指纹去重 + 报告站风格 HTML"]
    F --> G{"是否全部通过"}
    G -->|通过| H["交付报告 + 脑图 + 用例代码"]
    G -->|失败| I["/lily-qa-triage Healer 复现归因<br/>真Bug提单 / 仅合法改版修用例"]
```

**流程说明**：全流程由脚本承担影响面计算、脑图渲染、用例执行、指纹去重与报告生成（0 Token），大模型仅在规划、边踩边写、去重后诊断三个高价值节点按需加载最小参考文档；全程强制遵守 BR-01（隔离 `lily-sdd`）、BR-02（盲测禁读 `TEST_PLAN*.md`）与 BR-04（Healer 禁修绿真 Bug）。

## 4. 功能需求（What）

### 4.1 新增需求

| 需求编号 | 触发条件 | 输入 | 预期行为 | 输出/结果 | 关联需求编号 |
|---|---|---|---|---|---|
| FR-01 | 研发执行 `lily-qa` CLI（`init` / `sync` / `status` / `doctor` / `uninstall`） | 目标宿主列表（`antigravity`, `claudecode`, `codex`, `cursor`, `copilot`, `mcode`, `qoder`, `qodercn`, `dsh`）、全局/项目路径 | 将 9 个 `lily-qa-*` Skill、内部参考库与运行时脚本安装到独立路径（`~/.lily-qa` + 各宿主仅限 `lily-qa-*` 条目）；通过受管状态文件追踪自有资产；执行安装前后隔离自检，剔除与 `lily-sdd` 冲突的 `gstack` SDD Skill | 各 IDE 可发现 9 个手动 `lily-qa-*` Skill；`~/.lily-sdd`、`.lily-sdd.json`、`lily-specs/` 及已有 `lily-sdd` 链接零改动 | BR-01, BR-06 |
| FR-02 | 研发手动调用 9 个 `lily-qa-*` Skill 之一 | 当前仓库上下文、用户指定的需求/diff/环境/报告路径、档位（`--tier auto\|tier0\|simple\|complex`） | 提供 9 个高度通用的精简手动 Skill：`lily-qa`（总入口）、`lily-qa-auto`（一键闭环）、`lily-qa-init`（接入与哨兵）、`lily-qa-plan`（盲测规划+脑图）、`lily-qa-gen`（浏览器实测生成代码+脑图）、`lily-qa-run`（执行与报告）、`lily-qa-triage`（Healer 诊断提单+可选左移建议）、`lily-qa-patrol`（专项巡检）、`lily-qa-audit`（低价值与 Flaky 体检）；Skill 只承载通用方法论（7 大通用不变量 + 3 档分流），绝不堆叠碎片化业务个案规则 | 所有 Skill 强制 `disable-model-invocation: true`、正文 ≤ 120 行、按需懒加载参考库，不引入 `gstack` 冗长 preamble | FR-01, NFR-01 |
| FR-03 | 研发手动触发 `/lily-qa-plan` / `gen` / `audit`；或维护者运行离线同步脚本 | 当前任务类型（UI/API/负向/边界/状态机/Flaky）；或维护者执行 `sync-refs` | 将精选的 6 篇 `QASkills.sh` 方法论（`playwright-e2e`、`playwright-api`、`negative-test-generator`、`boundary-value-generator`、`state-machine-test-generator`、`flaky-test-doctor`）与 `@playwright/cli` 操作指南剥离 `SKILL.md` frontmatter，以纯 `.md` 固化在 `lily/references/` 并维护 `UPSTREAM.json` | 宿主 Skill 目录中**零** QASkills / `@playwright/cli` 注册项；平时跑 `lily-sdd` 完全不可见，仅 `lily-qa-*` 按需读取 | BR-01, BR-03 |
| FR-04 | 执行 `/lily-qa-plan`、`gen`、`triage` 时需要浏览器交互与复现 | 目标 URL/页面、改动 diff、需求或设计契约（严禁含 `TEST_PLAN*.md`） | 实现 Planner（轻量探路）→ Generator（边踩真实页面验证语义定位器与断言再落盘 `.spec.ts`）→ Healer（跑挂复现归因）；浏览器驱动按 `@playwright/cli`（省 Token 快照）→ `gstack browse`（持久化无头会话）→ 宿主内置浏览器自适应路由 | 输出可重复执行的确定性 `.spec.ts`；Healer 明确区分代码真 Bug/存量数据/合法改版，绝不对真 Bug 弱化断言 | BR-02, BR-04, NFR-01 |
| FR-05 | `/lily-qa-plan` 或 `/lily-qa-gen` 产出用例矩阵，或直接调用 `lily-qa mindmap` CLI | 紧凑结构化 `qa-mindmap.json`（标题、布局、分支、语义图标、优先级 `P0/P1/P2` 与状态 `done/wip/risk` 徽章） | 使用完全内置于 `lily-qa/lily/mindmap/` 的零外部依赖渲染器（**严禁引用或调用 `agent-tech-diagram` Skill**），支持 `auto` / `four-way`（四周发散）/ `balanced` / `tree-right` / `top-down` 4 种布局与本地语义图标，纯 Node 零浏览器渲染 | 原子产出同代三件套：`mindmap.svg`（强制全展开、零 `<script>`）、`mindmap.png`（全展开高清栅格图）、`mindmap.html`（单文件 100% 离线交互查看器：折叠展开、布局切换、搜索自动展开、快捷键、一键导出全展开 PNG） | BR-05, NFR-01, NFR-03 |
| FR-06 | 执行 `lily-qa scaffold-suite` 或 `/lily-qa-init` 初始化统一用例库或接入新业务仓 | 目标目录、应用名、Profile（`main-site` / `admin` / `auth-platform` / `ai-service`）、关联业务仓库列表 | 生成统一业务自动化代码库骨架（`app-registry.json`、`playwright.config.ts`、`shared/`、`suites/<app>/qa-impact-map.json` 与冒烟哨兵），并在业务仓生成极简 `.lily-qa.json`（含 `suiteMode: central\|local`、`denySpecGlobs`）；提供确定性 `impact` 路由脚本按 `git diff` 计算受影响用例集，并基于确定性风险信号自动判定需求档位（`tier0` 非 Web 数据脚本 / `simple` 单点轻量 / `complex` 高风险深度）与命中通用验证维度 | 全公司可在一个统一用例库内无限水平扩展主站、后台、AMP、AI 服务目录；改业务仓代码自动映射对应测试集并给出确定性档位建议 | BR-02, BR-07, BR-09 |
| FR-07 | 主站（`main-site`）用例执行或专项巡检 | 目标环境（`dev` / `pre` / `prod`）、样本集/SKU 配置、AB 桶配置 | 提供可复用的主站零 LLM Playwright 公共夹具与断言库：只读方法守卫（`prod` 阻断非安全写请求）、15 位 `lily.` `__trackId` 校验与 Cookie 注入、Bucketeer AB 锁桶 + 非 Headless UA 覆写、GA4/GTM/Ads/Bucketeer `/events` `204` 拦截与事件/防重报/UTM 断言、4 类 404 + 坏图/假 200/超大图检查、SEO（`noindex`/`canonical`/`hreflang`）与 CWV 反模式检查、40w SKU 维度 `schema_hash` 聚类与 `NEW` 新维度差异检测 | 主站 `.spec.ts` 开箱即用所有 LILY 专属规则，线上巡检零数据污染、可稳定锁桶、可识别新增产品线维度模板 | BR-08, NFR-02 |
| FR-08 | 测试执行完成或运行 `lily-qa report` CLI | Playwright JSON 执行结果、维度巡检摘要、可选 `mindmap.json` / `mindmap.html`、元信息（app/env/branch/commit） | 按确定性错误指纹去重聚合失败项，渲染视觉风格与 `reports.lily-bearing.com` 一致的单目录/单文件 HTML 报告，内嵌 `<script type="application/json" id="qa-report-data">` 完整诊断现场，并集成用例思维导图入口；支持生成供 `/lily-qa-triage` 消费的紧凑去重摘要 JSON | 输出可直接发布到 `reports.lily-bearing.com` 的静态 HTML 报告目录；执行与出报 0 LLM 调用 | FR-05, NFR-01, NFR-02 |

### 4.2 变更需求

无（本项目为在干净 fork 的 `gstack v1.116.0` 上新增独立 `lily/` 业务工作流层，不修改上游核心逻辑）。

## 5. UI 视觉与交互（按需）

### UI-01：用例思维导图离线交互页（`mindmap.html`）与测试报告页（`index.html`）

**设计依据**：
- 测试报告页延续已验证的报告站风格原型（`/Users/sondge/.gemini/antigravity/scratch/qa-report-prototype/index.html`），视觉 Token 与 `reports.lily-bearing.com` 对齐（`--navy: #0f2942`、`--bg: #f4f7fb`、`--primary: #1d4ed8`、`--p0: #dc2626`、`--p1: #d97706`、`--ok: #059669`）。
- 用例思维导图对齐四周发散（`four-way`）16:9 紧凑阅读体验，采用自包含矢量渲染与离线交互工具栏（不依赖任何外部 CDN 或外部 Skill）。

| 页面区域/控件 | 新增/变更 | 功能与交互说明 | 关联需求 |
|---|---|---|---|
| 思维导图交互工具栏（`mindmap.html`） | 新增 | 提供布局切换（四周发散/双翼均衡/向右大纲/向下树）、关键词搜索（命中自动展开折叠祖先并高亮）、全部展开/折叠至 L1/L2、缩放平移/适应画布（快捷键 `E`/`1`/`2`/`3`/`F`/`/`）、一键导出全展开 PNG | FR-05 |
| 报告顶部总览与状态卡（`index.html`） | 新增 | 展示 app、env、branch/commit、通过率、P0/P1 阻断数、去重指纹数（`原始报错 N → 独立指纹 M`）、执行耗时与零 LLM 标识 | FR-08 |
| 报告指纹去重故障列表 & 诊断抽屉 | 新增 | 按指纹聚合折叠重复报错，展示影响范围、归因分类标签（代码缺陷/存量数据/SEO与性能/用例脆弱）、复现 URL 与原始片段；内嵌 `#qa-report-data` JSON 供本地 AI 直接拉取 | FR-08 |
| 报告内置用例覆盖脑图入口 | 新增 | 当本次运行携带 `mindmap.html` 时，报告页提供直接打开/切换用例覆盖思维导图的入口，呈现各节点 `P0/P1/P2` 与执行态 | FR-05, FR-08 |

**状态与反馈**：
- 全部通过：顶部绿色 `PASS` 徽章，展示各维度绿灯摘要与性能/维度基线计数。
- 存在失败：按 `P0`（阻断）→ `P1`（高优）→ `P2`（提示）排序展示指纹卡，空数据/未跑专项明确显示 `N/A（未启用）`，不伪造 0 报错绿灯。
- 思维导图搜索无命中：工具栏提示 `未找到匹配节点`，不破坏当前视图。

## 6. 业务规则与约束（Rules）

| 规则 ID | 业务规则、状态流转、权限或数据约束 | 关联需求 |
|---|---|---|
| BR-01 | **四重硬隔离（绝不污染 `lily-sdd`）**：`lily-qa` 专属主目录 `~/.lily-qa`、项目配置 `.lily-qa.json`、项目状态 `.lily-qa/state.json`、Skill 前缀 `lily-qa-*`；严禁读写/删除 `~/.lily-sdd`、`.lily-sdd.json`、`.lily-sdd/` 或任何非 `lily-qa-*` 宿主 Skill；安装/同步前须校验受管归属，只允许修改由 `lily-qa` 创建的符号链接/文件 | FR-01, FR-02, FR-03 |
| BR-02 | **独立盲测红线**：所有 `lily-qa-*` Skill 及 `.lily-qa.json` 默认 `denySpecGlobs` 必须强制禁止读取 `**/TEST_PLAN*.md`、`lily-specs/*/test/**`、`mai-specs/*/test/**`；仅允许读取原始需求（飞书/Brief/PRD）、设计契约（`TECH_DESIGN.md`）、业务源码、`git diff` 与数据特征池 | FR-02, FR-04, FR-06 |
| BR-03 | **外部方法论零宿主暴露**：`QASkills.sh`（6 篇）与 `@playwright/cli` 指南只能以剥离 frontmatter 的普通 `.md` 存放在 `lily/references/`（安装后 `~/.lily-qa/references/`），严禁使用 `SKILL.md` 文件名，严禁安装到任何 IDE Skill 发现目录 | FR-03 |
| BR-04 | **Healer 真 Bug 禁修绿红线**：测试失败复现后，必须先定性为「业务代码缺陷 / 存量脏数据 / 合法改版导致定位器变化 / 脆弱等待」之一；前两类**严禁**通过删除/放宽断言使其通过，仅后两类允许生成用例修复补丁并复跑验证 | FR-04 |
| BR-05 | **思维导图完全自包含**：思维导图排版、图标、SVG/PNG 栅格化与离线交互 HTML 生成必须全部内建在 `lily-qa/lily/mindmap/` 内，**代码与 Skill 文案中均不得引用、探测或调用 `agent-tech-diagram` Skill**；默认静态 SVG/PNG 必须强制全展开且零 `<script>`/零外部链接，交互 HTML 须 100% 离线可用 | FR-05 |
| BR-06 | **上游可升级隔离**：所有 LILY 业务代码、Skill、参考库、测试与 CLI 集中在 `lily/`（CLI 入口为 `lily/bin/lily-qa.mjs`，以及 `package.json` 中 `bin["lily-qa"]` 与 `scripts["lily:test"]` 两处声明），不修改 `gstack` 上游核心实现、`bin/`、`VERSION` 与 `CHANGELOG.md`，保障后续可干净同步 `garrytan/gstack` | FR-01 |
| BR-07 | **统一用例库 + 多 Profile 兼容**：支持 `central`（默认，全公司唯一 `lily-qa-suites` 按 `suites/<app>/` 分目录）与 `local`（单仓 `qa/`）两种模式；App Profile 注册表完整定义 `main-site`、`admin`、`auth-platform`、`ai-service` 四类元数据与预设守卫，Phase 1 实现 `main-site` 全套可运行夹具并输出其余三类扩展骨架 | FR-06 |
| BR-08 | **主站只读安全与真实业务约束**：`prod` 环境默认开启只读守卫（拦截非白名单 `POST/PUT/PATCH/DELETE`）；`__trackId` 必须严格匹配 `/^(?:lily\.)?(\d{15}[a-z]?)$/` 且前 10 位为合法时间戳，默认使用 `lily.` 内部排除前缀（如 `lily.179326691100000` 常规巡检，`...001`/`...002` AB 锁桶）；AB 测试必须覆写非 Headless UA；GA4/GTM/Ads/Bucketeer `/events` 必须拦截返回 `204` 零污染 | FR-07 |
| BR-09 | **通用方法论优先 & 需求三档分流（严禁规则堆叠）**：① 9 个 Skill 只表达跨系统通用的 7 大验证不变量与 4 组 QASkills 通用边界簇，业务具体参数（域名、路由、样本、白名单）必须下沉到项目配置 `.lily-qa.json` 与 `suites/<app>/`；② `impact` 确定性判定三档：`tier0`（纯脚本/数据导出，不启浏览器）、`simple`（≤3 文件单模块无高风险信号，最多读 1 篇参考、增量补断言、脑图可选）、`complex`（跨模块/URL·SEO·多语言/搜索筛选/交易表单埋点/预览或权限隔离/状态机，强制 `four-way` 脑图 + 多维矩阵 + HTML 报告）；③ `/lily-qa-triage` 可输出供人工审核的“质量左移建议”以反哺 `lily-sdd`，但绝不自动写 `lily-sdd` 任何文件 | FR-02, FR-03, FR-06, NFR-01 |

| 非功能 ID | 性能、可靠性、安全或可访问性要求 | 适用条件与验证口径 |
|---|---|---|
| NFR-01 | **低 Token 预算**：每个 `lily-qa-*` `SKILL.md` 正文 ≤ 120 行、≤ 5 KB；不内联 `gstack` preamble；所有参考文档按需分片懒加载；确定性任务（影响面计算、脑图渲染、测试执行、指纹去重、报告生成）消耗 0 Token | 自动化单测校验全部 9 个 `SKILL.md` 行数/字节数及无 `gstack-skill-load` 冗余注入 |
| NFR-02 | **执行期零 LLM**：Playwright 测试执行、维度 `schema_hash` 差异检测、指纹去重及 HTML 报告生成全程不调用任何大模型 API | 代码静态检查 + 无 API Key 离线环境下完整跑通报告与巡检单测 |
| NFR-03 | **思维导图零浏览器高速渲染**：50~150 节点的 `qa-mindmap.json` 在纯 Node 环境（无 Chromium）下 ≤ 2s 完成 SVG + PNG + HTML 三件套输出，PNG 有效且非空 | 集成测试在无浏览器进程下实测计时并校验 SVG/PNG/HTML 合法性 |
| NFR-04 | **无隐私/密钥泄漏**：代码、默认样例、报告及脑图测试夹具中严禁包含真实密钥、个人隐私或内网生产凭据 | 静态扫描与评审检查 |
| NFR-05 | **跨平台与运行环境兼容**：CLI 与核心脚本基于 Node.js 22+ ESM（复用 `lily-qa` 既有依赖如 `sharp`、`playwright`），不引入重型平台服务端依赖 | 在 macOS 本机 Node 22+ 与 `bun` 环境实测通过 |

## 7. 范围与边界（Scope）

- **包含（Phase 1 本次交付）**：
  - `lily-qa` 独立 CLI（`init` / `sync` / `status` / `doctor` / `uninstall` / `scaffold-suite` / `impact` / `mindmap` / `report` / `sync-refs`）（FR-01, FR-05, FR-06, FR-08）
  - 9 个精简低 Token `lily-qa-*` 手动 Skill 及多 IDE 适配器（FR-01, FR-02, FR-04）
  - 精选 6 篇 `QASkills.sh` + `@playwright/cli` 去元数据内部参考库与维护同步脚本（FR-03）
  - 全内置四周发散用例思维导图引擎（SVG + PNG + 离线交互 HTML，零 `agent-tech-diagram` 引用）（FR-05）
  - 统一业务自动化用例库（`lily-qa-suites`）脚手架模板 + 4 类 App Profile 契约 + `git diff` 影响面路由器（FR-06）
  - 主站（`main-site`）零 LLM Playwright 公共夹具库（只读守卫、`lily.` `__trackId`、AB 锁桶、GA4 `204`、404/坏图、SEO/CWV 反模式、维度 `schema_hash` 与 `NEW` 差异检测）（FR-07）
  - `reports.lily-bearing.com` 风格零 LLM HTML 报告生成器（含指纹去重、内嵌 JSON 现场与脑图联动）（FR-08）
  - 完整自动化单元测试与临时宿主隔离集成验收（覆盖全部 AC）
- **不包含（留待 Phase 2 / Phase 3）**：
  - K8s 单 Pod `qa-runner` 镜像部署、Spug Webhook 服务端、`(app, env)` 并发取消调度器及飞书互动卡片/Meegle 自动提单后端服务（Phase 2）
  - 40w SKU 每日定时全量采样作业与 OSS 全量文件集合差对账定时任务（Phase 2）
  - `lily-ops` / `lily-auth-amp` / `lily-ai-service` 的真实环境联调业务用例与 `promptfoo` 执行流水线（Phase 3；但本次已完成 4 类 Profile 的配置 Schema 与脚手架预留）
  - 向远端 Git 推送或向 `reports.lily-bearing.com` 实际发布（除非用户另行明确授权）
- **依赖**：
  - Node.js 22+（本机已具备）及 `lily-qa` 仓库现有 `sharp` / `playwright` 依赖（需按需检查 `node_modules` 安装状态）。

## 8. 研发资源（按需）

| 资源 ID | 类型 | 实际链接/路径或本文位置 | 用途/关联需求 | 确认与核验状态 |
|---|---|---|---|---|
| RES-01 | 多 IDE 适配器参考 | `/Users/sondge/git/workspace/lily-sdd/src/tool-adapters.mjs` | 对齐团队 9 种 IDE 宿主路径约定（仅参考契约，不共享状态目录） | 已核验 |
| RES-02 | 主站测试基线 | `/Users/sondge/.gemini/antigravity/brain/7094a8f2-df70-4ec3-9e9c-73654f84c757/main-site-test-taxonomy.md` | 主站 44 大类、35 详情分支、12 列表路由、5 富文本、AB `Visitor.php` 校验规则真源 | 已核验 |
| RES-03 | 报告视觉原型 | `/Users/sondge/.gemini/antigravity/scratch/qa-report-prototype/index.html` | `reports.lily-bearing.com` 风格 Token 与 `#qa-report-data` JSON 契约参考 | 已核验 |
| RES-04 | QASkills 源规格 | `https://qaskills.sh/api/skills/*`（已前期核验） | 精选 6 篇 QA 方法论去元数据内化为 `lily/references/qaskills/*.md` | 已核验 |

### 业务枚举与预置数据

| 枚举/字段 | 值 | 显示名/含义 | 默认、排序、停用或空值规则 |
|---|---|---|---|
| `AppProfile` | `main-site` / `admin` / `auth-platform` / `ai-service` | 主站只读 / 内部后台 / 统一鉴权平台 / AI RAG 服务 | 默认 `main-site`；未知值拒绝并报错 |
| `QaTier` | `tier0` / `simple` / `complex` / `auto` | 非 Web 数据抽检 / 简单需求轻量 QA / 复杂需求深度 QA / 自动判定 | 默认 `auto`（由 `impact` 按确定性风险信号判定为前三者之一，人工可显式覆盖） |
| `SuiteMode` | `central` / `local` | 统一业务用例库 / 业务仓本地 `qa/` | 默认 `central` |
| `MindmapLayout` | `auto` / `four-way` / `balanced` / `tree-right` / `top-down` | 自动选型 / 四周发散 / 双翼均衡 / 向右大纲 / 向下树 | 默认 `auto`（分支 ≥ 4 或 3 分支且节点 ≥ 18 选 `four-way`） |
| `CasePriority` | `P0` / `P1` / `P2` | 阻断级 / 高优级 / 提示级 | 报告与脑图按 `P0 → P1 → P2` 排序 |
| `CaseStatus` | `done` / `wip` / `risk` / `pass` / `fail` | 已固化 / 待补 / 高风险 / 通过 / 失败 | 脑图状态徽章可选，缺省不渲染徽章 |
| `TriageCategory` | `code_bug` / `legacy_data` / `seo_perf` / `flaky_test` / `legit_ui_change` | 代码缺陷 / 存量脏数据 / SEO与性能 / 脆弱用例 / 合法改版 | 仅后两类允许 Healer 自动提议修改用例断言 |

## 9. 验收标准（Acceptance Criteria）

### AC-01：多 IDE 安装与 `lily-sdd` 零冲突物理隔离

**关联**：FR-01, BR-01, BR-06

- **Given**：一个临时构造的隔离 Home 目录与示例项目目录，内部已预置模拟的 `~/.lily-sdd`、`.lily-sdd.json`、`lily-specs/` 及各 IDE 目录下的 `lily-sdd` 受管 Skill 链接
- **When**：依次执行 `lily-qa init`、`lily-qa sync`、`lily-qa doctor`、`lily-qa status`、`lily-qa uninstall`（覆盖至少 `antigravity`、`claudecode`、`codex`、`cursor`）
- **Then**：
  1. 9 个 `lily-qa-*` Skill 被正确装配到目标 IDE 宿主目录，且 `~/.lily-qa` 与 `.lily-qa.json` 独立写入；
  2. 原有 `~/.lily-sdd`、`.lily-sdd.json`、`lily-specs/` 与所有 `lily-sdd` Skill 链接字节级零改动；
  3. 不安装任何 `gstack` SDD 冲突 Skill（`office-hours`、`autoplan`、`plan-*-review`、`review`、`ship`）；
  4. `uninstall` 仅清理 `lily-qa` 受管条目，保留第三方与 `lily-sdd` 资产。
- **验证方式**：自动化集成测试（临时沙箱目录执行完整生命周期 + 文件哈希/清单前后对比）。

### AC-02：9 个低 Token 手动 Skill 规范与盲测红线

**关联**：FR-02, FR-04, BR-02, BR-04, NFR-01

- **Given**：仓库中生成的全部 9 个 `lily-qa-*` Skill 文件
- **When**：执行静态与结构契约测试检查每个 `SKILL.md`
- **Then**：
  1. 全部 9 个 Skill 存在且 frontmatter 包含 `disable-model-invocation: true`；
  2. 每个 `SKILL.md` 正文 ≤ 120 行、≤ 5 KB，不包含 `gstack-skill-load` 重型 preamble；
  3. 全部 9 个 `lily-qa-*` Skill 均明确声明禁读 `TEST_PLAN*.md` 与 `*/test/**`；
  4. `lily-qa-triage` 明确声明 Healer「真 Bug / 存量脏数据禁修绿」红线；
  5. 全部 Skill 与代码零引用 `agent-tech-diagram`。
- **验证方式**：自动化单测全量扫描校验。

### AC-03：`QASkills.sh` 与 `@playwright/cli` 零宿主暴露

**关联**：FR-03, BR-01, BR-03

- **Given**：`lily/references/qaskills/` 与 `lily/references/playwright-cli.md` 及执行完 `lily-qa init` 的隔离沙箱
- **When**：扫描所有参考文档与全部 IDE 宿主 Skill 目录
- **Then**：
  1. 6 篇精选 QASkills 方法论（`playwright-e2e`、`playwright-api`、`negative-test-generator`、`boundary-value-generator`、`state-machine-test-generator`、`flaky-test-doctor`）与 `@playwright/cli` 指南均存在且 `UPSTREAM.json` 完整；
  2. 没有任何文件使用 `SKILL.md` 命名或携带 Agent Skill YAML frontmatter；
  3. 任何 IDE 宿主 Skill 目录中不存在 QASkills 或 `@playwright/cli` 注册项。
- **验证方式**：自动化单测 + 沙箱安装后全目录断言。

### AC-04：全内置用例思维导图三件套（零外部 Skill、零浏览器）

**关联**：FR-05, BR-05, NFR-03

- **Given**：一份包含 4+ 一级分支、30+ 测试用例节点、覆盖 `P0`/`P1`/`P2` 与 `done`/`wip`/`risk` 徽章、语义图标及初始 `collapsed: true` 的 `qa-mindmap.json`
- **When**：执行 `lily-qa mindmap <input.json> --out <outDir>`（无浏览器、无 `agent-tech-diagram` 环境）
- **Then**：
  1. 2 秒内成功输出 `mindmap.svg`、`mindmap.png`、`mindmap.html`；
  2. `mindmap.svg` 合法、强制全展开全部节点（忽略初始 `collapsed`）、包含 0 个 `<script>` 与 0 个外部 URL；
  3. `mindmap.png` 为有效 PNG 文件（文件头魔数 `\x89PNG` 且宽高 > 0）；
  4. `mindmap.html` 为单文件 100% 离线交互页面（无外链 script/css），内含布局切换（4 种）、关键词搜索、折叠展开与一键导出 PNG 逻辑且 JS 语法无误；
  5. 全局搜索仓库 `lily/` 目录对 `agent-tech-diagram` 零运行依赖引用。
- **验证方式**：自动化单测 + `node --check` 校验内嵌脚本 + PNG 头/尺寸校验。

### AC-05：统一业务用例库脚手架与影响面路由

**关联**：FR-06, BR-02, BR-07

- **Given**：空白临时目录与模拟业务仓 `git diff` 变更路径列表
- **When**：执行 `lily-qa scaffold-suite` 初始化统一用例库，追加 `admin` / `auth-platform` / `ai-service` 应用，再执行 `lily-qa impact` 匹配改动文件
- **Then**：
  1. 产出合法的 `app-registry.json`、`playwright.config.ts`、`suites/main-site/`（含 `qa-impact-map.json` 与哨兵用例）及新注册应用的目录骨架；
  2. 修改 `lily-php-service` 详情页文件精准路由到 `suites/main-site/pdp/`；修改 `lily-site` 博客路由到 `suites/main-site/blog/`；未命中任何规则的新页面路径返回 `unmapped` 告警并兜底触发 `smoke/`；
  3. `impact` 确定性输出 `recommendedTier`（仅严格白名单纯文档/离线抓取导出目录 → `tier0`，业务 SQL 迁移与未映射代码严禁降级 `tier0`；单模块 ≤3 业务源码文件无高危信号 → `simple`；跨模块或涉及路由/多语言/搜索/支付/鉴权/预览/埋点 → `complex`）与命中的 7 大通用不变量 ID，同时硬过滤 `denySpecGlobs` 绝不泄出 `TEST_PLAN*.md` 路径；
  4. 业务仓生成的 `.lily-qa.json` 默认带 `denySpecGlobs` 屏蔽 `TEST_PLAN*.md`。
- **验证方式**：自动化集成测试。

### AC-06：主站公共 Playwright 夹具核心规则验证（离线确定性）

**关联**：FR-07, BR-08, NFR-02

- **Given**：本地轻量 HTTP 测试桩（无须访问线上生产）与主站夹具模块
- **When**：运行主站夹具单元/契约测试覆盖：只读守卫、`__trackId` 校验与 AB 锁桶、GA4/GTM `204` 拦截、坏图/404/SEO/CWV 确定性检查、维度 `schema_hash` 聚类与 `NEW` 差异检测
- **Then**：
  1. `prod` 模式自动阻断非法 `POST/DELETE` 请求，放行白名单与 `GET/HEAD`；
  2. 非法 `__trackId`（如 `lily.qa.test`）被校验拒绝，合法 15 位 `lily.179326691100001` 通过并配合非 Headless UA 注入；
  3. GA4/GTM/Ads/Bucketeer `/events` 请求全部被拦截返回 `204` 并准确检出事件名、重报与缺失 UTM；
  4. 维度聚类准确识别 `dim_orphan_key`（如 `"0029176086533"` 脏数字键）并对相比基线新增的 `schema_hash` 标出 `NEW`；
  5. 确定性 SEO/CWV 检查准确捕获 `noindex`、首屏主图误加 `loading="lazy"`、假 200 坏图（`naturalWidth === 0`）。
- **验证方式**：自动化单元测试 + 本地 HTTP 桩 Playwright 实测（或纯逻辑 + Mock Route 实测，如实记录实际执行方式）。

### AC-07：`reports.lily-bearing.com` 风格零 LLM 报告生成与去重

**关联**：FR-08, FR-05, NFR-01, NFR-02

- **Given**：包含 19 条重复/多类失败用例的模拟 Playwright JSON 报告 + 维度巡检结果 + 可选思维导图产物
- **When**：执行 `lily-qa report`（无任何 LLM API Key）
- **Then**：
  1. 确定性指纹去重将同源失败聚合为独立候选指纹组（并记录原始条数 vs 去重后条数）；
  2. 生成的 `index.html` 采用 `reports.lily-bearing.com` 视觉规范，内嵌可被 `JSON.parse` 完整解析的 `<script type="application/json" id="qa-report-data">`；
  3. 若传入脑图，报告目录同时包含 `mindmap.html` 并在 `index.html` 中提供可点击入口；
  4. 同时输出紧凑的 `triage-summary.json` 供 `/lily-qa-triage` 低 Token 读取。
- **验证方式**：自动化单元测试 + JSON 解析与内嵌脚本语法检查。

## 待确认事项

无（所有关键业务边界、隔离红线、Skill 清单、低 Token 约束及内置思维导图不引用 `agent-tech-diagram` 均已在当前会话中确认）。

## 变更记录

| 日期 | 变更及依据 | 影响的编号/范围 |
|---|---|---|
| 2026-12-28 | 首版 PRD 创建，完整收口多轮需求对齐结论 | FR-01 ~ FR-08, BR-01 ~ BR-08, AC-01 ~ AC-07 |
| 2026-12-28 | 基于全量历史 BUG（417条）/ 需求（677条）/ Sentry 复盘，补齐 BR-09 通用化原则（7 大不变量、禁规则堆叠）、`tier0`/`simple`/`complex` 三档路由及质量左移单向建议出口 | FR-02, FR-06, BR-09, AC-05 |
