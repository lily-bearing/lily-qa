# 998: QA 用例防偷懒与覆盖对账机制

| 项 | 值 |
|---|---|
| Phase | done |
| Profile | standard |
| 优先级 | P0 |
| 负责人 | FengShangjie |
| 目标日期 | 待填 |
| 涉及子系统 | lily/bin/lily-qa.mjs,lily/src/check-coverage.mjs,lily/src/act-and-observe.mjs,lily/src/scaffold.mjs,lily/src/report/,lily/skills/lily-qa-*/SKILL.md |

## 一句话描述

以极简机制（零规则堆叠）消除大模型生成测试用例缺漏、把多用例揉成一个 test、或写假绿弱交互断言的问题：建立功能点→5类用例二级确认、check-coverage 1:1 机械对账、通用 actAndObserve 交互原语、Playwright 原生 annotations 告警面板与变异防线。

## 背景

在 www.lily-bearing.com 首次全站自动化实战中发现：模型倾向把 145+ 页面压缩成少而粗的测试，把多条任务合并进同一个 test() 循环，用 if(count>0) 跳过交互断言，并把 P1 SEO 告警吞进 console.log。需要用不堆叠脆弱正则规则的第一性原理方案彻底解决。

## 关键决策

- **零规则堆叠**：`lily/src/verify-spec.mjs` 保持 0 修改，不新增脆弱正则规则；用单一通用交互原语 `shared/act-and-observe.mjs` + Gate 2 变异反证根治弱交互假绿。
- **单一真源 + 原生展开**：复用 `qa-mindmap.json` 承载「功能点 → 5 类用例（含显式 `na + naReason`）」，动态数据驱动用例由 Playwright 原生 `--list --reporter=json`（`--listed`）与 `--results` 展开，由 `lily-qa check-coverage` 执行 1:1 机械对账。
- **Playwright 原生对齐**：强制 1 叶子/1 页面 = 1 独立 `test()`，报告层双分支聚合 `testInfo.annotations`（`qa-warning`/`qa-advisory`）并渲染「非阻断告警」面板与覆盖对账徽章。

## 上下文索引

- [素材索引](context/_INDEX.md)
- [产品需求文档（PRD）](spec/PRD.md)（有效需求与 AC 唯一维护源：AC-01 ~ AC-06）
- [技术方案](design/TECH_DESIGN.md)（[HTML 审阅版](design/TECH_DESIGN.html)）
- [设计评审报告](review/design_review.md)
- [业务测试计划](test/TEST_PLAN.md)
- [代码评审报告](review/code_review.md)
