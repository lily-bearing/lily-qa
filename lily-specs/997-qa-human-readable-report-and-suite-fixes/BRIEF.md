# 997: QA 报告人话诊断与套件防漏报修复

| 项 | 值 |
|---|---|
| Phase | done |
| Profile | standard |
| 优先级 | P0 |
| 负责人 | FengShangjie |
| 目标日期 | 2026-12-31 |
| 涉及子系统 | lily/src/report/{fingerprint,renderer,index}.mjs,lily/src/qa-visual-hud.mjs,lily-qa-suites/suites/www.lily-bearing.com/,lily-qa-suites/package.json |

## 一句话描述

解决自动化报告“非测试人员看不懂原始代码 Diff”以及套件 Review 暴露的 5 项真实缺陷（多视口响应式 `i.code` 误写导致 15 条检查假绿、裂图误判 P0、复现步骤重复与脏 URL、明细表技术腔、竞品目录号红线未断言及多项目结果互覆盖），让每个跑出的问题 3 秒读懂且分级准确。

## 背景

在完成 Feature 998 与 `www.lily-bearing.com` 394 条全站用例实测后，对框架报告与测试套件的全面 Review 发现：
1. 故障卡片红框仍直接展示原始 Playwright `expect(received).toEqual(expected)` diff 代码，产品/研发需肉眼解析才能理解业务问题；
2. `FP-16.L01` / `FP-02.L01` 过滤响应式审计结果时误用 `i.code`（实际字段为 `i.type`），导致 15 条非全屏/移动端溢出检查全部空数组假绿；
3. 裂图断言未带语义前缀导致被误判为 `P0 代码缺陷`（应为 `P1 存量数据/媒体`）；
4. 复现步骤存在点击重复与顺序倒置，`sampleUrls` 携带 JSON 反斜杠与裸域名；
5. `FP-06.B01` 竞品目录号红线未写实测断言，且 `www.lily-bearing.com` 与 `lily-ai-service` 共用同一份 `playwright-results.json` 会互覆盖。

## 关键决策

- **确定性 0-LLM 人话诊断层**：在 `lily/src/report/renderer.mjs` 新增纯函数 `formatHumanDiagnosis(fp)`，基于报错内容与 `reproSteps` 确定性生成「问题结论 / 业务影响 / 处理建议」三要素展示，原始 `expect` diff、脚本路径、指纹与堆栈全部收敛进折叠栏与 `#qa-report-data`。
- **分级与取证精准化**：修正 `fingerprint.mjs` 对裂图（`P1 legacy_data`）与软 404（`P1 seo_perf`）的识别，清洗 `sampleUrls` 尾部反斜杠与裸域名，消除 `click` 与 `goto` 顺序倒置及 `[404 LIST]` 重复步骤。
- **套件 5 项缺陷真修复（零规则堆叠）**：`lily/src/verify-spec.mjs` 保持 0 改动；修复 `i.type` 响应式假绿、补齐裂图/脏字中文断言说明、补齐竞品目录号零回显红线、在 `package.json` 隔离 `www.lily-bearing.com` 与 `lily-ai-service` 结果路径。

## 编排记录

- **编排入口**：`/lily-auto-design`（用户明确授权直接设计→评审→实现→复评→实测验收）
- **有效需求与 AC 来源**：无独立 PRD，需求、范围与 AC-01 ~ AC-06 持久化于 [design/TECH_DESIGN.md](design/TECH_DESIGN.md)「需求依据与验收」章节。
- **选定阶段**：`lily-create-design`（含 HTML 审阅版）→ `lily-review-design` → `lily-implement-code` → `lily-review-code` → 线上实测验收。

## 上下文索引

- [技术方案](design/TECH_DESIGN.md)（有效需求依据与 AC-01 ~ AC-06，[HTML 审阅版](design/TECH_DESIGN.html)）
- [设计评审报告](review/design_review.md)
- [代码评审报告](review/code_review.md)
