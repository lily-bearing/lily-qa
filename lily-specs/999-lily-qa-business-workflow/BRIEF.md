# 999: LILY QA 独立业务自动化测试工作流

| 项 | 值 |
|---|---|
| Phase | done |
| Profile | standard |
| 优先级 | P0 |
| 负责人 | FengShangjie |
| 目标日期 | 待填 |
| 涉及子系统 | lily-cli,lily-skills,qaskills-refs,mindmap,playwright-kit,report-builder,suite-template |

## 一句话描述

基于 gstack 二次改造构建与 lily-sdd 物理隔离的多 IDE 独立 QA 自动化工作流，集成 QASkills.sh 内部参考库、Playwright Test Agents 三段式浏览器实测闭环、内置四周发散用例思维导图、主站只读/AB/埋点/SEO 底座及 reports.lily-bearing.com 风格零 LLM 报告器

## 背景

团队无专职测试且多语言并存，需全员共享一套不与 lily-sdd 串用的独立 QA 工作流，支持低 Token 消耗、真浏览器实测固化零 LLM Playwright 代码、多仓库统一业务用例库架构及主站优先巡检落地

## 关键决策

- 采用「`lily-qa` 工具工作流仓 + `lily-qa-suites` 统一业务自动化用例库」双仓架构，业务仓通过 `.lily-qa.json` 映射关联，并兼容 `local` 模式。
- 与 `lily-sdd` 实行四重物理隔离（`~/.lily-qa`、`.lily-qa.json`、`lily-qa-*` 手动触发、盲测禁读 `TEST_PLAN*.md`），`QASkills.sh` 与 `@playwright/cli` 仅作剥离 frontmatter 的内部参考文档。
- 用例思维导图完全内置在 `lily-qa/lily/mindmap/`，零外部 `agent-tech-diagram` Skill 引用，零浏览器纯 Node 渲染全展开 SVG/PNG 与离线交互 HTML。
- 全链路坚持低 Token 预算与执行期零 LLM，融合 Playwright Test Agents 三段式（含 Healer 真 Bug 禁修绿红线）。

## 上下文索引

- [素材索引](context/_INDEX.md)
- [产品需求文档（有效需求与 AC 唯一维护源）](spec/PRD.md)
- [技术方案](design/TECH_DESIGN.md)
- [设计评审报告](review/design_review.md)
- [业务测试计划](test/TEST_PLAN.md)
- [代码评审报告](review/code_review.md)
- [开发文档站点（法·术·器）](../../lily/docs/index.html)
