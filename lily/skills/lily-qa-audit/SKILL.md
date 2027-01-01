---
name: "lily-qa-audit"
description: "自动化用例体检与 Flaky 治抖：结合价值门禁与去抖原则扫描低价值/假绿/脆弱用例，报告为主、经确认后批量加固。"
disable-model-invocation: true
---

# /lily-qa-audit — 用例质量审计与 Flaky 治抖（薄编排）

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② 审计阶段默认只读报告，仅在用户确认后批量修改用例；③ 严禁为追求全绿而删除有效回归断言。

## Step 1：按需加载审计参考

仅按需读取 `references/qaskills/flaky-test-doctor.md` 与 `references/test-verification-gate.md`（优先 `~/.lily-qa/references/`，回退 `lily-cli` 安装的 `lily-qa/references/`）。

## Step 2：确定性扫描高危异味（0 Token）

扫描目标 `suites/<app>/` 目录下的 `.spec.ts`，优先标记：
1. **硬等待**：`waitForTimeout(`、`sleep(`；
2. **空断言/假绿**：无有效 `expect(`、`.skip(` / `.only(` 残留、永真断言；
3. **脆弱定位器**：深层 CSS 路径（`div > div > span:nth-child`）、动态生成类名、裸 XPath；
4. **状态污染**：写操作用例缺少唯一前缀或 `afterEach` 清理、用例间共享可变状态；
5. **重复冗余**：多个文件重复测同一页面基础 200 而未合入 table-driven 用例。

## Step 3：四问价值评估与批量加固

对每条候选按四问评估（保护什么契约 / 什么回归让它挂 / 是否已有覆盖 / 是否依赖测试专用缝隙），输出分级审计表（保留 / 加固 / 合并 / 退休）。经用户确认后执行修改，并以 `npx playwright test <files> --repeat-each=3` 复跑验证。
