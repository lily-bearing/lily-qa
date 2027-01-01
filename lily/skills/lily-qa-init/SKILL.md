---
name: "lily-qa-init"
description: "配置全局唯一用例库路径（首次询问并持久化，支持默认目录自动拉取），并为新项目询问域名与业务仓库后完成注册与存活哨兵初始化。"
disable-model-invocation: true
---

# /lily-qa-init — 全局用例库配置与新项目接入

> 硬红线：① 严禁读 `**/TEST_PLAN*.md` 与 `*/test/**`；② 仅在业务仓写 `.lily-qa.json`，绝不触碰 `.lily-sdd.json` 或 `lily-specs/`。

## Step 1：确认全局唯一用例库（兼容 macOS/Linux/Windows，仅首次询问）

`QA_CLI` 按顺序查找 `~/.lily-qa/runtime/bin/lily-qa.mjs` 或 `lily-cli` 安装目录（`~/.gemini/config/skills`、`~/.codex/skills`、`~/.agents/skills` 下的 `lily-qa/runtime/bin/lily-qa.mjs`，Windows 下 `~` 即 `%USERPROFILE%`）：
```bash
node "<QA_CLI>" config get
```
- 若 `configured: false`：询问执行人用例库本地目录（不指定则默认 `~/.lily-qa/suites/lily-qa-suits`）及仓库地址（可由对方提供，默认 `https://github.com/lily-bearing/lily-qa-suits.git`），执行一次持久化：
  ```bash
  node "$QA_CLI" config set-suite-repo [<path>] [--url <gitUrl>] --clone-if-missing
  ```

## Step 2：新项目补齐未知信息（域名 + 业务仓库）

注册新应用前，若缺失以下任一项则主动向用户询问（已知项直接复用不重复问）：
- `app` 与 `profile`（`main-site` | `admin` | `auth-platform` | `ai-service`）
- 各环境域名：`--test-url`（测试）、`--staging-url`（预发）、`--prod-url`（生产）
- 关联业务代码仓库列表（`--repos <csv>`，供改动影响面与定时合流追踪）

## Step 3：确定性注册与校验（0 Token）

```bash
node "$QA_CLI" scaffold-suite --app <app> --profile <profile> --repos <csv> \
  [--test-url <u1>] [--staging-url <u2>] [--prod-url <u3>]
node "$QA_CLI" init --project "$(pwd)" --app <app> --profile <profile>
node "$QA_CLI" doctor --project "$(pwd)"
```
- 老项目首次接入后应先补齐初始化全量用例规划（转 `/lily-qa-plan`），后续随改动增量演进。
