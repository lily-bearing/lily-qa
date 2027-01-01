---
name: "lily-qa-patrol"
description: "轻量专项巡检编排：基于项目配置的评测集/样本集执行只读巡检（404/301链、坏图、埋点204、SEO/CWV、维度基线差异）并生成零 LLM 报告。"
disable-model-invocation: true
---

# /lily-qa-patrol — 专项只读巡检（薄编排）

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② 线上巡检强制只读守卫、内部排除 `trackId` 与埋点 `204` 零污染；③ 巡检规则与样本从项目配置读取，不在本 Skill 硬编码业务清单。

## Step 1：加载项目巡检配置

- 读取 `.lily-qa.json` 与 `suites/<app>/fixtures/`（如主站 `main-site-sample.json` 黄金评测样本集）；若需核对主站规则契约，按需读 `references/main-site-rules.md`。
- 确认巡检维度子集（默认全跑核心冒烟；可按需选 `links-301-404`、`seo-cwv`、`tracking-204`、`ab-buckets`、`dimension-diff`）。

## Step 2：复用 `/lily-qa-run` 执行零 LLM 巡检

1. 调用套件仓对应巡检脚本/Playwright 标签（`QA_ENV=prod` 默认启用 `attachMainSiteGuards`）。
2. 如启用维度特征池巡检，调用 `diffCategorySchemas()` 对比历史基线，自动标记新增 `schema_hash` 为 `NEW` 与 6 类异常形态。
3. 通过 `<QA_CLI>`（`~/.lily-qa/runtime/bin/lily-qa.mjs` 或 `lily-cli` 安装的 `lily-qa/runtime/bin/lily-qa.mjs`）执行 `node "<QA_CLI>" report` 生成含维度表与指纹去重的 HTML 报告与 `triage-summary.json`。

## Step 3：输出巡检结论

只汇报真实执行到的样本覆盖数、P0/P1 指纹数、新增 `NEW` 模板与 404/301 异常清单；未执行的维度显式标注 `N/A`。
