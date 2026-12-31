---
name: "lily-qa"
description: "LILY QA 独立业务自动化测试工作流总入口：识别仓库上下文、推荐档位（tier0/simple/complex）并路由到对应手动 Skill。"
disable-model-invocation: true
---

# /lily-qa — 独立 QA 工作流总入口

> 硬红线：① 严禁读取任何 `**/TEST_PLAN*.md`、`lily-specs/*/test/**`、`mai-specs/*/test/**`；② 严禁读写 `~/.lily-sdd` 或 `.lily-sdd.json`；③ 严控低 Token，按需懒加载参考文档。

## 确定性前置（0 Token）

1. 检查当前仓库是否存在 `.lily-qa.json` 与已安装运行时：
   ```bash
   QA_CLI="${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs"
   node "$QA_CLI" status --project "$(pwd)"
   ```
2. 若已接入且存在改动，先运行确定性影响面与三档分流（自动过滤 `TEST_PLAN*.md`）：
   ```bash
   node "$QA_CLI" impact --suite-repo <suiteRepoPath> --app <app> --repo <repoId> --git-diff HEAD
   ```

## 路由决策

| 场景 | 推荐手动 Skill |
|---|---|
| 项目尚未接入 `.lily-qa.json` 或需在统一用例库新增应用 | `/lily-qa-init` |
| 改完代码希望一键走完（影响面 → 脑图 → 实测生成 → 执行 → 诊断） | `/lily-qa-auto` |
| 仅规划独立盲测场景矩阵并产出四周发散思维导图 | `/lily-qa-plan` |
| 边踩真实页面边生成/更新零 LLM Playwright `.spec.ts` 代码 | `/lily-qa-gen` |
| 执行回归测试并产出 `reports.lily-bearing.com` 风格零 LLM HTML 报告 | `/lily-qa-run` |
| 读取报告去重摘要做 Healer 复现归因、提单与可选左移建议 | `/lily-qa-triage` |
| 执行专项巡检（如主站只读/404/301/埋点/SEO/维度基线） | `/lily-qa-patrol` |
| 校验自动化用例质量、清理低价值断言与 Flaky 治抖 | `/lily-qa-audit` |

按 `impact` 返回的 `recommendedTier`（`tier0` / `simple` / `complex`）提示用户可执行的最小步骤，等待用户确认后继续。
