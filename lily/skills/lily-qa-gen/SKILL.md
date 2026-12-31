---
name: "lily-qa-gen"
description: "浏览器实测 Generator：按已确认的 qa-mindmap.json 逐项 1:1 生成零 LLM Playwright .spec.ts，强制 actAndObserve、原生告警与 check-coverage 对账。"
disable-model-invocation: true
---

# /lily-qa-gen — 浏览器实测与 1:1 零 LLM 用例生成（Generator）

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② 生成 `.spec.ts` 必须 **0 LLM**、0 `waitForTimeout`、**1 叶子/1 页面 = 1 独立 `test()`**；③ 未通过 `verify-spec` + `check-coverage` 1:1 对账 + 变异反证不得标 `done`。

## Step 1：按需加载规范（低 Token）

- 按需读取 `references/coverage-confirmation-protocol.md`、`references/test-verification-gate.md` 及对应 UI/API 参考；复用套件仓 `shared/` 夹具（`main-site/playwright-fixtures.mjs`、`qa-visual-hud.mjs`、`act-and-observe.mjs`）。

## Step 2：边踩真实页面边按 1:1 编写 `.spec.ts`

1. 按 `references/playwright-cli.md` 踩真实页面核对语义定位器（`getByRole`/`getByLabel`/`getByTestId`）、Network 回执、404 与埋点 `204`。
2. **反打包与防假绿**：每条激活叶子必须对应 1 条独立 `test()`（标题携带叶子 ID，如 `[FP-01.T1] ...`；数据驱动循环必须写在 `test()` 外层）；状态变更类交互统一用 `shared/act-and-observe.mjs`（`before → act → assertDelta`，严禁 `if (count > 0)` 静默跳过）；非阻断 P1/SEO 提示必须写入 `testInfo.annotations.push({ type: 'qa-warning', description })`，严禁吞进 `console.log`。
3. 落盘到 `suites/<app>/<suite>/*.spec.ts`，文件头附 `// Value: protects=...; fails_when=...; why_new=...`。

## Step 3：确定性自校验门禁（零规则堆叠 + 1:1 机械对账）

1. **静态校验**：运行 `lily-qa verify-spec <target>`（0 报错）与 `npx tsc --noEmit`。
2. **1:1 覆盖对账（必过）**：动态循环先 `npx playwright test --list --reporter=json > artifacts/pw-list.json`，再跑：
   ```bash
   QA_CLI="${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs"
   node "$QA_CLI" check-coverage --mindmap <qa-mindmap.json> --specs <dir> --listed artifacts/pw-list.json --strict-types --out artifacts/coverage.json
   ```
   缺漏、虚标 `done`、打包或 5 类不全均须补齐至退出码 `0`。
3. **变异反证 & 抗抖动**：关键 P0 用例至少做 1 次故障注入确认**必红 → 恢复必绿**；运行 `npx playwright test <specFile> --repeat-each=3`。

## Step 4：更新脑图状态并携带覆盖对账出报

将已验证通过的叶子更新为 `status: "done"`，刷新 `mindmap`，执行完毕后再用 `--results` 重跑 `check-coverage` 并传给 `lily-qa report --coverage`。
