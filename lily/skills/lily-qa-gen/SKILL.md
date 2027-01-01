---
name: "lily-qa-gen"
description: "浏览器实测 Generator：按已确认 qa-mindmap.json 1:1 生成零 LLM Playwright .spec.ts，写完自动执行、自动判别伪阳性并自愈修复（严禁弱化真 Bug），过 check-coverage 机械对账。"
disable-model-invocation: true
---

# /lily-qa-gen — 浏览器实测生成、自动执行与伪阳性自愈（Generator）

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② `.spec.ts` 必须 **0 LLM**、0 `waitForTimeout`、**1 叶子/1 页面 = 1 独立 `test()`**；③ **真 Bug / 存量脏数据严禁改弱断言修绿**，仅允许自动修复伪阳性。

## Step 1：定位双运行时与按需加载规范（兼容 `lily-cli` 与 `lily-qa sync`）

- 按 `os.homedir()` 定位 `<QA_CLI>`（`~/.lily-qa/runtime/bin/lily-qa.mjs` 或 `lily-cli` 安装目录 `~/.gemini/config/skills` / `~/.claude/skills` / `~/.codex/skills` / `~/.agents/skills` 下的 `lily-qa/runtime/bin/lily-qa.mjs`，对应同级 `references/` 目录）；按需读 `coverage-confirmation-protocol.md` 与 `test-verification-gate.md`，复用套件仓 `shared/` 夹具。

## Step 2：边踩真实页面边按 1:1 编写 `.spec.ts`

1. 踩真实页面核对语义定位器（`getByRole`/`getByLabel`/`getByTestId`）、真实路由、Network 回执与埋点 `204`。
2. 每条激活叶子 = 1 条独立 `test()`（标题含叶子 ID，循环放 `test()` 外层）；状态变更交互统一用 `actAndObserve`（严禁 `if (count > 0)` 跳过）；非阻断 P1 告警写 `testInfo.annotations.push({ type: 'qa-warning', description })`。
3. 文件头附 `// Value: protects=...; fails_when=...; why_new=...`。

## Step 3：写完立刻自动执行 → 伪阳性自愈 & 伪阴性反证闭环（最多 3 轮）

1. **静态与 1:1 覆盖门禁**：运行 `node "<QA_CLI>" verify-spec <target>`、`npx tsc --noEmit` 与 `node "<QA_CLI>" check-coverage --mindmap <json> --specs <dir> --strict-types`（必须退出码 `0`）。
2. **自动本地执行**：无需等用户手敲命令，直接运行 `node "<QA_CLI>" suite run --app <app> --env <test|staging> --spec <specFile>`，有失败立即跑 `node "<QA_CLI>" report` 生成 `triage-summary.json`。
3. **自动判别伪阳性（假红）vs 真实 Bug**：
   - **伪阳性（用例自身缺陷 → 自动修复并重跑，最多 3 轮）**：非真实路径、脆定位器/合法 UI 改版、缺异步等待（改用 `expect.poll`/`actAndObserve`）、设备参数漏配。修复后复跑该 `.spec.ts` 并复过 `verify-spec` + `check-coverage`。
   - **真实 Bug / 存量脏数据（严禁修绿！）**：真实 404 死链、5xx、裂图（`naturalWidth=0`）、未解析模板 `{{}}`、安全越权、真实视口横向溢出 → 保留失败用例并上报，绝不删除或弱化断言。
4. **防伪阴性（假绿/漏报）自检与自动加固**：
   - 核查是否存在静默跳过（`if (count > 0)`）、只判 `200` 不判业务结果、空数组过滤写错字段名（如 `i.code` 误写替代 `i.type`）等假绿隐患；
   - 对核心 P0 用例做**行为变异反证**：临时注入故障（破坏条件/改无效值）跑 1 次必须**变红**；若注入故障仍绿即判定**伪阴性**，自动加固断言直至“故障态必红 → 恢复态必绿”。
5. **防抖与保存**：伪阳性与伪阴性均清零后对新增用例跑 `--repeat-each=2`，更新脑图 `status: "done"`，并执行 `node "<QA_CLI>" suite save` 推至隔离需求分支。
