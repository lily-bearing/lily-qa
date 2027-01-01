---
name: "lily-qa-auto"
description: "改动驱动一键本地 QA 闭环：自动拉取唯一用例库建需求分支、两步确认生成 1:1 用例、写完自动执行并自愈修复伪阳性（真 Bug 禁修绿）、安全推分支及上线自动合流 main。"
disable-model-invocation: true
---

# /lily-qa-auto — 改动驱动一键本地 QA 闭环

> 硬红线：① 严禁读 `**/TEST_PLAN*.md` 与 `*/test/**`；② 严禁触碰 `lily-sdd`；③ 唯一用例库全本地执行，生产强制跑 `main` 分支；④ **真 Bug 严禁弱化断言修绿**。

## Step 1：跨平台定位全局用例库 + 需求分支与影响面（0 Token）

按 `os.homedir()` 定位 `<QA_CLI>`（`~/.lily-qa/runtime/bin/lily-qa.mjs` 或 `lily-cli` 安装目录的 `lily-qa/runtime/bin/lily-qa.mjs`，兼容 macOS/Linux/Windows）：
```bash
node "<QA_CLI>" config get   # 未配置先按 /lily-qa-init 询问路径/仓库并持久化
node "<QA_CLI>" suite start --req <reqId> --source-cwd "<当前业务仓目录>"
node "<QA_CLI>" impact --app <app> --repo <repoId> --git-diff <baseRef> --tier auto
```

## Step 2：生成、自动执行与伪阳性/伪阴性双自检修复（最多 3 轮）

- **`tier0`**：纯文档/离线脚本，免跑浏览器。
- **`simple` / `complex`**：`complex` 先经 `/lily-qa-plan` 两步确认（功能点清单 → 每点 5 类用例，`na + naReason`）写 `qa-mindmap.json`；再按 `/lily-qa-gen` 1:1 写 `.spec.ts` 并过 `verify-spec` + `check-coverage`（退出码 `0`）。
- **写完立刻自动执行 + 双向自愈**：写完用例立即执行 `suite run --app <app> --env <test|staging> --spec <file>`：
  - **伪阳性（假红）**：脆选择器、非真实路径、缺异步等待、合法 UI 改版、漏配设备参数 → **自动修复用例并重跑**（最多 3 轮，禁 `waitForTimeout`）；
  - **伪阴性（假绿）**：对关键 P0 用例检查空条件/错字段过滤并做行为变异反证（故障态必红 → 恢复态必绿），若注入故障仍绿即**自动加固断言**消除漏报；
  - **真实业务 Bug / 存量脏数据**（404 死链、5xx、裂图、溢出、越权）→ **保留失败绝不修绿**，转 `/lily-qa-triage` 出故障单。
- **防本地忘推**：验证收敛后执行 `node "$QA_CLI" suite save`，把改动推送到隔离的 `origin/qa/<reqId>`。

## Step 3：代码上线后自动合流 `main` + 冲突分治 + 生产回归

- 上线后跑生产执行 `node "$QA_CLI" suite run --app <app> --env prod --auto-merge --auto-commit`（自动合入 `main` + 打 `req/<reqId>` Tag；定时或随时可跑 `suite reconcile` 自动补合已上线业务仓对应的 `qa/*` 分支）。
- 冲突退出码 `3`（`MERGE_CONFLICT`）：白名单纯叠加自动并集；代码/同 Key 互斥已自动回滚保护 `main` 并输出 `hunks`，带 `--keep-conflict` 确认解决并过 `verify-spec` 后再跑生产。
