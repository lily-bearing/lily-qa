---
name: "lily-qa-run"
description: "确定性回归执行与零 LLM 报告生成：按环境（dev/pre/prod 只读）执行 Playwright，指纹去重并产出 reports.lily-bearing.com 风格 HTML 报告。"
disable-model-invocation: true
---

# /lily-qa-run — 确定性执行与报告生成（0 LLM）

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② `prod` 环境强制只读守卫与埋点 `204` 零污染；③ 执行与出报全程 0 LLM 调用。

## Step 1：确定执行范围与环境

- 明确 `app`、`env`（`dev` | `pre` | `prod`）、`suiteRepoPath` 与目标套件（若未指定，先跑 `impact` 计算受影响套件）。
- 核对环境变量：`QA_ENV=<env>`、`QA_BASE_URL=<envUrl>`；`prod` 环境确保 `readonlyEnvs` 生效。

## Step 2：执行确定性 Playwright 套件

```bash
cd <suiteRepoPath>
QA_ENV=<env> QA_BASE_URL=<envUrl> npx playwright test --project=<app> <matchedSuiteDirsOrTags>
```
- 保证 Playwright 输出 JSON 产物（默认 `artifacts/playwright-results.json`）。

## Step 3：指纹去重与报告站风格 HTML 生成（0 Token）

```bash
QA_CLI="${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs"
node "$QA_CLI" report \
  --input <suiteRepoPath>/artifacts/playwright-results.json \
  --out <reportOutDir> \
  --app <app> --env <env> --branch <branch> --commit <sha> \
  [--dimensions <dimAudit.json>] [--mindmap <qa-mindmap.json>]
```

## Step 4：汇报真实结果

输出通过率、P0/P1 去重指纹数、`index.html`、`triage-summary.json` 及脑图路径；严禁在未实际执行或存在失败时宣称通过。若有失败，引导调用 `/lily-qa-triage`。
