---
name: "lily-qa-triage"
description: "Healer 复现诊断与提单辅助：低 Token 读取去重摘要 JSON，真浏览器复现定性，严格守住真 Bug 禁修绿红线，并可产出供人工审阅的质量左移建议。"
disable-model-invocation: true
---

# /lily-qa-triage — Healer 复现归因与提单辅助

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② **真 Bug / 存量脏数据严禁改弱断言修绿**；③ 质量左移建议仅只读输出，严禁自动写 `lily-sdd` 任何文件。

## Step 1：低 Token 读取去重诊断现场

- 优先读取报告目录下的紧凑 `triage-summary.json`（严禁整段粘贴万行原始日志）；若用户给的是 `reports.lily-bearing.com` 链接，用 `report.mjs read` 拉取内嵌 `#qa-report-data` JSON。
- 按 `P0 → P1 → P2` 逐条处理独立指纹卡（不重复分析同指纹下的重复报错）。

## Step 2：浏览器现场复现与四分法定性

使用 `@playwright/cli`（或 `gstack browse` / 宿主浏览器）访问 `sampleUrls` 复现现场，结合当前代码与 `git diff` 归入唯一终判类别：
1. **`code_bug`（本次或存量代码缺陷）**：**禁止修改/弱化断言**；定位源码根因文件与行号，输出修复建议或 Meegle/飞书 Bug 单文案（含指纹、影响面、复现步骤）。
2. **`legacy_data`（存量脏数据/坏图/推荐死链）**：**禁止删断言**；汇总为数据清洗清单与数据修复单。
3. **`legit_ui_change`（已确认的合法页面改版导致定位器变化）**：仅在确认预期变更真实合法后，给出最小 `.spec.ts` 定位器更新补丁并重跑验证。
4. **`flaky_test`（时序/等待/状态污染导致的脆弱用例）**：按需读 `references/qaskills/flaky-test-doctor.md`，去 `waitForTimeout` 改 Web-first 断言并 `--repeat-each=3` 复跑验证。

## Step 3：可选质量左移建议（进化 `lily-sdd`）

若本次发现属于**跨项目反复复发的通用工程缺陷**，在答复末尾附 1 段简短「Shift-Left 候选教训」（触发条件 + 防呆检查点），仅供负责人人工审阅后决定是否合入 `lily-sdd`。
