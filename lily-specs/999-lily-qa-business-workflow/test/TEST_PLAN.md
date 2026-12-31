# 业务测试计划 — Feature `999-lily-qa-business-workflow`

> Feature：999 | 有效需求源：[PRD.md](../spec/PRD.md) | 技术方案：[TECH_DESIGN.md](../design/TECH_DESIGN.md) | 设计评审：[design_review.md](../review/design_review.md)

[返回需求简报](../BRIEF.md)

## 1. 测试范围与验证策略

- **验证目标**：覆盖 `PRD.md` 全部验收标准（`AC-01` ~ `AC-07`）与架构评审锁死的全部高危边界（全局单作用域、多宿主共享目录引用计数、父目录软链折叠、运行时与用例库夹具自包含、SVG 安全门禁、统一路由优先级、`four-way` 零重叠、`tier0` 白名单、`denySpecGlobs` 硬过滤）。
- **自动化入口**：`npm run lily:test`（底层 `node --test lily/test/*.test.mjs`），全量纯 Node 22+ 离线可运行、零外部网络与零 LLM 依赖。

## 2. 验收用例矩阵

| 用例 ID | 关联 AC / 规则 | 场景与前置条件 | 操作与预期可观察结果 | 验证方式 |
|---|---|---|---|---|
| TC-01 | AC-01, BR-01 | 隔离沙箱 Home 预置 `~/.lily-sdd`、`.lily-sdd.json`、`lily-specs/`、`~/.agents/skills/lily-sdd` 与 `~/.claude/skills -> ~/.agents/skills` 父目录软链 + 用户自定义 `lily-qa-custom` | 执行 `init --tools antigravity,claudecode,codex,dsh,cursor --project <proj>` → `sync` → `doctor` → `status` → 部分同步移除 `dsh` → `uninstall --yes`：<br>1) 9 个 Skill 均装配到全局目录，`~/.lily-qa/runtime/bin/lily-qa.mjs` 可直接运行；<br>2) `--project` 仅创建 `.lily-qa.json`，不触碰项目 IDE 目录；<br>3) `codex`/`dsh`/软链折叠目录通过物理路径去重+`owners[]` 零自冲突，移除 `dsh` 时 `codex` 链接保持完好；<br>4) 原有 `lily-sdd` 文件、链接及用户 `lily-qa-custom` 字节级零改动；<br>5) 目标已被非受管文件占用时返回退出码 `2` 且保留原文件；<br>6) `uninstall` 仅卸载 9 元受管条目与 `~/.lily-qa`。 | `isolation-installer.test.mjs` |
| TC-02 | AC-02, NFR-01, BR-02, BR-04 | 仓库全部 9 个 `lily/skills/lily-qa*/SKILL.md` | 静态契约断言：9 个 Skill 全部存在；均含 `disable-model-invocation: true`；正文 ≤ 120 行且 ≤ 5 KB；零 `gstack-skill-load`；全部 9 个均含禁读 `TEST_PLAN*.md` 盲测红线；`lily-qa-triage` 含 Healer 真 Bug 禁修绿与左移建议说明；全仓 `lily/` 零引用 `agent-tech-diagram`。 | `skills-contract.test.mjs` |
| TC-03 | AC-03, BR-03 | `lily/references/` 与安装完成后的沙箱宿主目录 | 断言 6 篇精选 QASkills + `playwright-cli.md` + `main-site-rules.md` + `app-profiles.md` + `UPSTREAM.json` 完整存在；无任何文件命名为 `SKILL.md` 或携带 YAML frontmatter；`sync-refs` 的 `stripFrontmatter()` 仅剥离文件开头 frontmatter 且保留正文 `---` 分隔线；宿主 Skill 目录零 QASkills / `@playwright/cli` 注册项。 | `skills-contract.test.mjs` |
| TC-04 | AC-04, BR-05, NFR-03 | 36 节点 / 5 一级分支的 `qa-mindmap.json`（含 `P0`/`P1`/`P2`、`done`/`wip`/`risk`、语义图标、URL 文本节点及 `collapsed: true`） | 执行 `lily-qa mindmap`：<br>1) ≤ 2s 产出 `mindmap.svg`、`mindmap.png`、`mindmap.html`；<br>2) `mindmap.svg` 全展开（含原 `collapsed: true` 子节点）、保留合法 `xmlns` 与 URL 文本、通过 `inspectSvgSafety` 且所有节点 AABB 包围盒两两零重叠；<br>3) `inspectSvgSafety` 拒绝 `<script>`、`<foreignObject>`、`onload=`、外部 `href="https://..."`；<br>4) `mindmap.png` 通过 8 字节 PNG 魔数与 IHDR 宽高 > 0 校验；<br>5) `mindmap.html` 无外链 CDN、含 4 种布局切换/搜索/折叠/一键导出 PNG 且内嵌 JS 通过 `node --check` 语法校验，内嵌 JSON 正确转义 `</script>`。 | `mindmap.test.mjs` |
| TC-05 | AC-05, BR-07, BR-09 | 空白临时目录 + 模拟多仓 `changedFiles` | 执行 `scaffold-suite`（`main-site`）再增量追加 `admin`、`auth-platform`、`ai-service`：<br>1) 生成 `app-registry.json`、`playwright.config.ts`、`shared/main-site/*.mjs`（自包含可 import）及各应用目录；<br>2) `impact` 硬过滤 `lily-specs/001/test/TEST_PLAN.md` 返回 `redactedSpecCount=1` 且不泄出路径；<br>3) `docs/readme.md` 命中白名单 → `tier0`；业务 SQL 迁移文件不得判 `tier0`；单页小改 → `simple`；跨模块/详情+路由/未映射新文件 → `complex` 并给出准确 7 维不变量 ID 与 `fallbackTriggered: true`。 | `scaffold-impact.test.mjs` |
| TC-06 | AC-06, BR-08, NFR-02 | 主站零 LLM 公共夹具模块 + 模拟 Playwright `page.route` | 验证：<br>1) 统一路由分发器优先将 GA4/Bucketeer `POST`/`OPTIONS` 拦截返回带 CORS 头的 `204`（不被 `prod` 只读守卫误杀），同时阻断业务写 `POST /api/quote`；<br>2) `validateTrackId` 拒绝 `lily.qa.test`、无前缀/非法时间戳，放行 `lily.179326691100001`；`createAbProfile` 覆盖 `patrol`/`variantA`/`variantB`/`crawler`；<br>3) Tracking 断言捕获漏报、同页重报与丢失 `gclid`/`utm_source`；<br>4) SEO/CWV/坏图检查捕获 `noindex`、首屏 `loading="lazy"`、假 200 坏图（`naturalWidth===0`）、>500KB 大图及 4 类 404；<br>5) `diffCategorySchemas` 识别 `dim_orphan_key`（`"0029176086533"`）与新增 `schema_hash` 标出 `NEW`。 | `main-site-kit.test.mjs` |
| TC-07 | AC-07, FR-08, NFR-02 | 含 19 条多类型/重复失败（含 `</script>` XSS 负向文本）的模拟 Playwright JSON + 维度巡检数据 + 思维导图 JSON | 执行 `lily-qa report`（无 LLM API Key）：<br>1) 指纹去重将 19 条报错聚合为独立指纹卡，页面路由 404 归 `code_bug` 而非误归 `legacy_data`；<br>2) `index.html` 含 `reports.lily-bearing.com` 视觉变量、可被 `JSON.parse` 完整解析的 `#qa-report-data` 且无 `</script>` 注入断裂；<br>3) 报告目录同步包含 `mindmap.html` 并在 `index.html` 中提供跳转入口；<br>4) 产出紧凑 `triage-summary.json`（堆栈截断 ≤ 400 字符）。 | `report-builder.test.mjs` |

## 3. 端到端实跑验收清单

在全部 `npm run lily:test` 全绿后，额外通过真实命令行执行一次端到端冒烟验证（隔离临时目录，不污染用户真实 `~/.lily-sdd`）：
1. `node lily/bin/lily-qa.mjs init --tools antigravity,claudecode,codex,dsh --home <tmpHome> --project <tmpProj>`
2. `node <tmpHome>/.lily-qa/runtime/bin/lily-qa.mjs doctor --home <tmpHome> --project <tmpProj>`
3. `node <tmpHome>/.lily-qa/runtime/bin/lily-qa.mjs scaffold-suite --out <tmpSuites> --app main-site --profile main-site --repos lily-php-service,lily-site`
4. `node <tmpHome>/.lily-qa/runtime/bin/lily-qa.mjs mindmap <sampleMindmapJson> --out <tmpOut>`（确认 SVG/PNG/HTML 均生成）
5. `node <tmpHome>/.lily-qa/runtime/bin/lily-qa.mjs report ...`（确认 `index.html`、`triage-summary.json`、`mindmap.html` 均生成）
