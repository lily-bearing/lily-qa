# 代码评审报告：Feature 997（QA 报告人话诊断与套件防漏报修复）

> Feature：997 | 评审对象：Feature 997 实现变更（对照 [BRIEF.md](../BRIEF.md)、[design/TECH_DESIGN.md](../design/TECH_DESIGN.md) 与 [review/design_review.md](design_review.md)）
> 评审角色：独立资深软件架构师（遵循 `lily-review-code` 规范）
> 评审日期：2026-12-31

---

## 最终结论（Round 2 复评）：**建议合并（Approved）**

经 Round 1 逐行代码审查发现的 3 项 P1（`renderer.mjs` 5xx/安全边界过宽正则、`FP-06.B01` 可见性与分支假绿、`fingerprint.mjs` 双跳重定向链归并）及 3 项 P2（SEO 词边界与 `"404 https://` 定级、脏字文案与中文标点清洗、`/sr/` 视口异步等待），以及实测新增的 `LILY_QA_OUTPUT_DIR` 隔离与相对路径 `sampleUrls` 去重补丁，均已修复、经单测锁定回归并通过 Round 2 逐行源码复核，无剩余阻断项。

---

## Round 1 → Round 2 逐项关闭复核表

| 编号 | 复核位置 | 状态 | 复核依据 |
|---|---|---|---|
| **P1-1** | [renderer.mjs](../../../lily/src/report/renderer.mjs#L93-L114) | ✅ 已关闭 | 5xx 正则收紧为带 HTTP/状态码/引号数组前缀语境；安全边界正则收紧为显式安全上下文，反例 `CAD Preview` 裂图与 `/products/502/` 死链均不再误诊，已由 `CR-P1-1A`、`CR-P1-1B` 锁定。 |
| **P1-2** | `lily-qa-suites/suites/www.lily-bearing.com/patrol/fp06-search.spec.ts` | ✅ 已关闭 | `waitForSearchReady` 改为 `.first().isVisible()` 检测可见态；移除无兜底静默 `if`，无论走零结果恢复区还是走商品列表均有强断言。 |
| **P1-3** | [fingerprint.mjs](../../../lily/src/report/fingerprint.mjs#L221-L241)、[fingerprint.mjs](../../../lily/src/report/fingerprint.mjs#L362-L393) | ✅ 已关闭 | 前瞻窗口扩至 `i + 4` 且跳过中间 `goto` 支持多跳 `301→404→click` 归并保留 404 状态码；`clickedNormalizedUrls` 同步收录解析后的 `step.target`，消除重定向后 `[404 LIST]` 重复步骤；已由 `CR-P1-3` 覆盖。 |
| **P2-1** | [fingerprint.mjs](../../../lily/src/report/fingerprint.mjs#L40-L66) | ✅ 已关闭 | `isDeadLink404` 提前返回 `code_bug`、SEO 关键词补 `\b` 词边界、`suggestSeverity` P0 增补 `"\s*404\s+https?:\/\/`，`/blog/canonical-guide/` 404 死链稳定保持 `code_bug` + P0。 |
| **P2-2** | [renderer.mjs](../../../lily/src/report/renderer.mjs#L83)、[index.mjs](../../../lily/src/report/index.mjs#L266) | ✅ 已关闭 | 脏字正则改为 `存在脏字|未解析模板` 精确匹配套件文案；URL 提取排除中文标点；`index.mjs` 向 `formatShortError` 透传 `t.urls`。 |
| **P2-3** | `lily-qa-suites/suites/www.lily-bearing.com/patrol/fp15-16-shop-infra-viewports.spec.ts` | ✅ 已关闭 | `/sr/` 视口用例在 `auditPageWithScroll` 前先 `waitForSearchReady` 等待可见结果或 `#sk-zero` 渲染完成。 |
| **新增隔离与清洗** | `playwright.config.ts`、`scaffold.mjs`、`package.json`、`fingerprint.mjs` | ✅ 通过 | `LILY_QA_OUTPUT_DIR=test-results-ai` 彻底消除 AI 套件清理主站 `test-results/` 录屏隐患；`absPathSet` 滤除已被同路径绝对 URL 覆盖的相对路径，不误伤根路径 `/` 或独立相对路径。 |

---

## 验收与宿主验证证据

- `cd /Users/sondge/git/lily-ops/lily-qa && npm run lily:test`：**28/28 PASS**（含 `CR-P1-1A` / `CR-P1-1B` / `CR-P1-3` 全部回归断言）。
- `cd /Users/sondge/git/lily-ops/lily-qa && node lily/bin/lily-qa.mjs sync`：**27/27 synced**。
- `git diff --stat -- lily/src/verify-spec.mjs`：**0 行改动**（坚守零规则堆叠）。
- 线上核心回归、多视口响应式实测与 R2 录屏报告验证由实测验收步骤收口。
