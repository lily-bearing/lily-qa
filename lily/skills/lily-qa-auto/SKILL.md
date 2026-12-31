---
name: "lily-qa-auto"
description: "改动驱动一键 QA 闭环：按 tier0/simple/complex 分档串起影响面分析、两步确认用例脑图、1:1 生成与机械对账、执行报告及 Healer 诊断。"
disable-model-invocation: true
---

# /lily-qa-auto — 改动驱动一键 QA 闭环

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② 严禁修改 `lily-sdd` 资产；③ 按 `recommendedTier` 严控 Token，确定性步骤全交 CLI。

## Step 1：确定性影响面与三档分流（0 Token）

```bash
QA_CLI="${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs"
node "$QA_CLI" impact --suite-repo <suiteRepoPath> --app <app> --repo <repoId> --git-diff <baseRef> --tier <auto|tier0|simple|complex>
```

## Step 2：按档位执行最小闭环

- **`tier0`（纯文档/离线脚本）**：不启动浏览器、不画重脑图；仅校验脚本产物后结束。
- **`simple`（≤3 业务文件无高危信号）**：
  1. 最多懒加载 `impact` 推荐的 **1 篇** `${LILY_QA_HOME:-$HOME/.lily-qa}/references/` 文档；
  2. 轻量踩点向既有 `.spec.ts` 增量补 1~3 条独立 `test()`（交互用 `actAndObserve`）；
  3. 运行受影响单文件（`--repeat-each=2`），失败时自动出 HTML 报告并进入 Step 3。
- **`complex`（跨模块、全站巡检或命中高危信号）**：
  1. **Planner（`/lily-qa-plan`）**：严格执行两步确认——先输出**功能点清单 + 真实路由**等负责人确认，再对**每个功能点展开 5 类用例**（不适用须标 `na + naReason`）写入 `qa-mindmap.json` 等负责人确认，渲染 `SVG + PNG + HTML`；
  2. **Generator（`/lily-qa-gen`）**：按 1 叶子/1 页面 = 1 独立 `test()` 编写 `.spec.ts`（交互用 `actAndObserve`，非阻断用 `testInfo.annotations`），通过 `verify-spec` + `check-coverage` 1:1 机械对账（退出码 `0`）+ 变异反证；
  3. **Runner（`/lily-qa-run`）**：跑受影响套件后用 `--results` 重跑 `check-coverage` 输出 `coverage.json`，调用 `lily-qa report --coverage coverage.json` 生成含故障指纹、非阻断告警与覆盖徽章的静态 HTML 与 `triage-summary.json`。

## Step 3：失败分诊（仅在失败时触发）

按 `/lily-qa-triage` 读取 `triage-summary.json` 复现定性：**业务真 Bug / 存量脏数据严禁弱化断言修绿**；仅合法改版或脆用例提议补丁并复跑验证。
