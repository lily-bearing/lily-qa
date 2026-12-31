# 代码评审报告：Feature 998 QA 用例防偷懒与覆盖对账机制

> Feature：`998-qa-coverage-and-anti-laziness` | Profile：standard | 评审轮次：Round 1
> 评审对象：`/Users/sondge/git/lily-ops/lily-qa`（Feature 998 当前工作区真实源码与单测）
> 契约基线：[BRIEF.md](../BRIEF.md) · [PRD.md](../spec/PRD.md)（AC-01 ~ AC-06）· [TECH_DESIGN.md](../design/TECH_DESIGN.md) · [design_review.md](../review/design_review.md)（Round 1/2）· [TEST_PLAN.md](../test/TEST_PLAN.md)
> 评审角色：资深软件架构师独立代码评审（只读审查，未修改任何源码或测试）

## 1. 总体结论（Round 1）

- **合并建议**：**修改后重新审查（Request Changes）**
- **关键发现汇总**：
  - **P1-1（阻断）** `lily/src/check-coverage.mjs:192-227`：`collectTreeStructure` 仅传单个 `nearestFeature`，在 `--strict-types` 下「L1 分组 → L2 `feature` → L3 叶子」及嵌套 `feature` 场景外层 `leaves` 为空，100% 误报缺失 5 类。
  - **P1-2（阻断）** `lily/src/check-coverage.mjs:420-431`：`--results` 模式下 0 命中的活跃叶子未记入 `unexecutedTasks`（且与 `--specs` 联用时被误报为 `missingTasks`），违背 PRD AC-02 ⑦、设计 §3.1 与 TC-09。
  - **P1-3（阻断）** `lily/src/check-coverage.mjs:468-478`：0 叶子空脑图返回 `ok: true, coverageRate: 100, exitCode: 0`，存在防偷懒门禁空洞。
  - **P1-4（重要）** `lily/src/mindmap/schema.mjs:48` & `lily/src/check-coverage.mjs:177-190, 336`：`schema.mjs` 未对 `raw.id` `.trim()`，且未检测显式 ID 与自动生成 `n_<count>` 碰撞。
  - **P2-1（建议）** `lily/src/check-coverage.mjs`：`--specs` + `--results` 打包去重键统一、静态模式排除 `test.skip`/`test.fixme`、移除未使用的 `sourceSlice` 死代码。
  - **P2-2（建议）** `lily/test/coverage-and-primitives.test.mjs` 补齐 `TEST_PLAN.md` 边界与端到端回归单测；`test-verification-gate.md` 标题更新为「七重确定性自校验门禁」。

---

## 2. Round 2 复评结论与闭环核验

- **复评结论**：**建议合并（Approved）**
- **逐项关闭复核**：
  - **P1-1（已关闭）**：`collectTreeStructure` 改为维护祖先特征栈 `ancestorFeatures`，叶子同时推入所有祖先特征 `leaves` 并保留最近特征作为 `featureId`/`featureLabel`；已由 4 层 `DOM-01 → FP-02 → GRP-CORE → 5类叶子` 单测验证。
  - **P1-2（已关闭）**：`--results` 模式 0 命中活跃叶子一律记入 `unexecutedTasks`；联用 `--specs` 且源码存在时判为 `verdict: 'unexecuted'` 不误报 `missingTasks`/`phantomDone`；多 project `failed > passed > skipped > unexecuted` 归并已验证。
  - **P1-3（已关闭）**：`emptyMindmap = leaves.length === 0`，空脑图返回 `ok: false`、`coverageRate: null`、CLI 退出码 `1`。
  - **P1-4（已关闭）**：`schema.mjs` 先 `.trim()` `raw.id`，`check-coverage.mjs` 对规范化 `model.root` 全树查重，精准拦截显式 `"n_2"` 与自动 `n_2` 碰撞。
  - **P2-1 & P2-2（已关闭）**：打包去重键统一为 `${title}|${sortedTaskIds}`、排除静态 `test.skip`/`test.fixme`、移除死代码 `sourceSlice`、更新「七重确定性自校验门禁」、补齐全部边界/XSS/沙箱端到端单测。
- **实跑验证证据**：
  - `npm run lily:test`：**26/26 PASS, 0 FAIL, 0 SKIP**
  - `git diff --stat -- lily/src/verify-spec.mjs`：**0 行变更**
  - `lily-qa sync`（27/27 `ok: true`）+ `doctor`（4/4 `ok: true`）+ 独立沙箱零 LLM 端到端闭环通过
  - Mindmap `png: true` 产出 `mindmap.{svg,png,html}`，零重叠且安全门禁通过
