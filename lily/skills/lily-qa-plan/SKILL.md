---
name: "lily-qa-plan"
description: "独立盲测 Planner：基于需求/路由/diff 产出两步确认矩阵（功能点清单→每功能点5类用例），以 qa-mindmap.json 为单一真源渲染思维导图。"
disable-model-invocation: true
---

# /lily-qa-plan — 独立盲测规划与两步确认脑图（Planner）

> 硬红线：① **严禁读取** `**/TEST_PLAN*.md`、`lily-specs/*/test/**`、`mai-specs/*/test/**`；② 不堆叠碎片规则，只用通用不变量与 5 类完备模型；③ 绝不手写 SVG/HTML 坐标，脑图由内置 CLI 渲染。

## Step 1：跨平台双运行时定位与影响面（0 Token）

按 `os.homedir()` 定位 `<QA_CLI>`（`~/.lily-qa/runtime/bin/lily-qa.mjs` 或 `lily-cli` 客户端技能目录下的 `lily-qa/runtime/bin/lily-qa.mjs`，Windows 下 `~` 即 `%USERPROFILE%`）：
```bash
node "<QA_CLI>" impact --app <app> --repo <repoId> --git-diff <baseRef>
```

## Step 2：按需懒加载参考（严控 Token）

- 仅读取 `impact` 推荐的 1~3 篇参考文档（优先 `~/.lily-qa/references/`，回退 `lily-qa/references/`）；全量/复杂规划必读 `coverage-confirmation-protocol.md`。

## Step 3：两步强制确认（防少写/偷懒）

1. **Stage 1 · 功能点清单确认**：结合需求、`TECH_DESIGN.md`、`git diff` 与真实路由/页面清点（必要时轻量浏览器探路），列出全部功能点（`FP-01..N`，`nodeKind: "feature"`）及覆盖路由，**停下来等负责人确认**。
2. **Stage 2 · 逐功能点 5 类用例确认**：对每个已确认功能点，逐一检查 5 类通用类型（`positive` / `boundary` / `interaction` / `security_tracking` / `layout_seo`）；确不适用项必须显式标 `status: "na"` + `naReason`（禁止静默省略）。每条叶子赋唯一稳定 ID（如 `FP-01.T1`）与关联 `routes`，**停下来等负责人确认全量用例**。

## Step 4：落盘单一真源 `qa-mindmap.json` 并渲染脑图

```bash
node "<QA_CLI>" mindmap <qa-mindmap.json> --out <outDir> --layout <auto|four-way|tree-right>
```
交付脑图三件套与已确认的叶子用例清单，交 `/lily-qa-gen` 按 1:1 落地并机械对账。
