---
name: "lily-qa-run"
description: "唯一用例库本地统一执行与零 LLM 报告：按 test/staging/prod 单环境独立运行、prod 强制 main 分支自动合流与冲突分治、产出 HTML 报告。"
disable-model-invocation: true
---

# /lily-qa-run — 本地单环境执行与零 LLM 出报

> 硬红线：① 严禁读 `**/TEST_PLAN*.md` 与 `*/test/**`；② 进哪个环境只跑哪个环境，不自动跨环境串联；③ `prod` 强制 `main` 分支且启用只读守卫 + 埋点 `204` 零污染。

## Step 1：跨平台定位运行时与全局唯一用例库（macOS / Linux / Windows，0 Token）

按 `os.homedir()` 定位 `<QA_CLI>`（`~/.lily-qa/runtime/bin/lily-qa.mjs` 或 `lily-cli` 安装目录的 `lily-qa/runtime/bin/lily-qa.mjs`，Windows 下 `~` 即 `%USERPROFILE%`）：
```bash
node "<QA_CLI>" config get   # 未配置时先询问执行人目录（默认 ~/.lily-qa/suites/lily-qa-suits）并持久化
```

## Step 2：按单环境本地执行（全部收敛在 CLI）

- **测试 / 预发环境**（在需求分支 `qa/<reqId>` 独立运行，产物自动隔离到 `*-test` / `*-staging`）：
  ```bash
  node "$QA_CLI" suite run --app <app> --env <test|staging> --mode <smoke|core|form|full|all> [--req <reqId>] [--grep <pat>] [--base-url <url>]
  # 验证通过后及时推隔离分支防本地忘推：
  node "$QA_CLI" suite save
  ```
- **生产环境**（强制在 `main` 分支执行；业务上线后加 `--auto-merge --auto-commit` 自动合流 `main` + 打 `req/<reqId>` Tag）：
  ```bash
  node "$QA_CLI" suite run --app <app> --env prod --mode <smoke|core> [--auto-merge --auto-commit]
  ```
- **防忘合巡检**：需要补合其他已上线但忘合的 `qa/*` 分支时，先跑 `node "$QA_CLI" suite reconcile`。
- **冲突处理（退出码 `3`）**：白名单纯叠加文件自动并集；代码/同 Key 互斥冲突已自动回滚保护 `main`，加 `--keep-conflict` 展示 `hunks` 给执行人确认合并并过 `verify-spec` 后重跑。

## Step 3：零 LLM 报告与如实汇报

```bash
node "$QA_CLI" report --input <resultsJson> --out <reportOutDir> --app <app> --env <env> --branch <branch> --commit <sha> [--mindmap <json>] [--coverage <json>] [--upload-media failed --omit-local-videos]
```
汇报真实通过率、P0/P1 去重指纹、报告与录屏链接；失败引导 `/lily-qa-triage`，严禁虚报通过。
