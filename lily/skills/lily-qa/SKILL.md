---
name: "lily-qa"
description: "LILY QA 独立业务自动化总入口：自动发现全局唯一用例库、双运行时（lily-cli / lily-qa sync）兼容、影响面分流与本地执行路由。"
disable-model-invocation: true
---

# /lily-qa — 独立 QA 工作流总入口

> 硬红线：① 严禁读 `**/TEST_PLAN*.md` 与 `*/test/**`；② 严禁触碰 `~/.lily-sdd` 或 `.lily-sdd.json`；③ 唯一用例库全本地执行，全部操作收敛在本套 Skill 与 CLI。

## Step 1：跨平台定位运行时与全局唯一用例库（macOS / Linux / Windows，0 Token）

用 Node 跨平台定位 `QA_CLI`（兼容 `lily-qa sync` 与 `lily-cli skills install`，以及 Windows `%USERPROFILE%`）：
```bash
QA_CLI=$(node -e "const fs=require('fs'),os=require('os'),p=require('path'),h=os.homedir();const c=[process.env.LILY_QA_HOME?p.join(process.env.LILY_QA_HOME,'runtime/bin/lily-qa.mjs'):'',p.join(h,'.lily-qa/runtime/bin/lily-qa.mjs'),p.join(h,'.gemini/config/skills/lily-qa/runtime/bin/lily-qa.mjs'),p.join(h,'.claude/skills/lily-qa/runtime/bin/lily-qa.mjs'),p.join(h,'.codex/skills/lily-qa/runtime/bin/lily-qa.mjs'),p.join(h,'.agents/skills/lily-qa/runtime/bin/lily-qa.mjs')].find(x=>x&&fs.existsSync(x));if(!c)process.exit(1);console.log(c)")
node "$QA_CLI" config get
```

- 若 `needsUserPrompt: true`（首次使用）：向执行人确认唯一用例库本地路径（默认 `defaultSuiteRepoPath` 即 `~/.lily-qa/suites/lily-qa-suits`）及仓库地址（默认 `lily-bearing/lily-qa-suits`），随后执行一次写入全局：
  ```bash
  node "$QA_CLI" config set-suite-repo [<path>] [--url <gitUrl>] --clone-if-missing
  ```
- 若当前业务仓尚未登记或不知道目标域名，转 `/lily-qa-init` 询问域名（`test`/`staging`/`prod`）与业务仓库后注册。

## Step 2：改动影响面分流与路由

```bash
node "$QA_CLI" impact --app <app> --repo <repoId> --git-diff HEAD
```

| 场景 | 手动 Skill |
|---|---|
| 首次接入新项目（询问域名与仓库并注册到唯一用例库） | `/lily-qa-init` |
| 需求开发到上线全闭环（拉取建分支 → 写/跑用例 → 合流 `main`） | `/lily-qa-auto` |
| 单环境本地执行（`test` / `staging` / `prod` 强制 `main`）与出报 | `/lily-qa-run` |
| 规划两步确认用例脑图 / 生成 1:1 用例代码 | `/lily-qa-plan` / `/lily-qa-gen` |
| 故障分诊 / 主站巡检 / 用例质量治理 | `/lily-qa-triage` / `/lily-qa-patrol` / `/lily-qa-audit` |
