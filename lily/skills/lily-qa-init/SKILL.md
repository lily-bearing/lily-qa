---
name: "lily-qa-init"
description: "为业务仓库写入 .lily-qa.json，或在统一业务自动化用例库中注册新应用（main-site/admin/auth-platform/ai-service）与存活哨兵。"
disable-model-invocation: true
---

# /lily-qa-init — 项目接入与存活哨兵初始化

> 硬红线：① 严禁读取 `**/TEST_PLAN*.md` 与 `*/test/**`；② 仅在业务仓写 `.lily-qa.json`，绝不向业务仓写入 IDE Skill 目录，绝不触碰 `.lily-sdd.json` 或 `lily-specs/`。

## Step 1：确认接入参数

确认 4 项最小输入（缺项向用户确认）：
- `app`：应用标识（如 `main-site`、`ops-admin`、`lily-auth-amp`、`lily-ai-service`）
- `profile`：`main-site` | `admin` | `auth-platform` | `ai-service`（按需读 `${LILY_QA_HOME:-$HOME/.lily-qa}/references/app-profiles.md`）
- `suiteMode`：`central`（默认，全公司唯一 `lily-qa-suites`）或 `local`（单仓 `./qa`）
- `suiteRepoPath`：统一用例库本地路径

## Step 2：调用确定性脚手架（0 Token）

```bash
QA_CLI="${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs"
# 1) 在统一用例库注册/增量追加应用 + 同步自包含公共夹具 + 生成存活哨兵
node "$QA_CLI" scaffold-suite --out <suiteRepoPath> --app <app> --profile <profile> --repos <repoId>
# 2) 为当前业务仓写入隔离的 .lily-qa.json（默认带 denySpecGlobs 屏蔽 TEST_PLAN*.md）
node "$QA_CLI" init --project "$(pwd)" --app <app> --profile <profile> --suite-repo <suiteRepoPath>
# 3) 执行隔离体检
node "$QA_CLI" doctor --project "$(pwd)"
```

## Step 3：老项目最小兜底

若为历史老项目：核对生成的 `suites/<app>/qa-impact-map.json` 映射规则与 `smoke/alive.spec.ts` 存活哨兵，跑通一次冒烟即完成接入，后续按童子军规则随代码改动增量补齐。
