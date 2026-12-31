# 技术方案评审报告：Feature 998 QA 用例防偷懒与覆盖对账机制

> 评审对象：[TECH_DESIGN.md](../design/TECH_DESIGN.md) · [TECH_DESIGN.html](../design/TECH_DESIGN.html)
> 需求基线：[PRD.md](../spec/PRD.md)（AC-01 ~ AC-06）· [BRIEF.md](../BRIEF.md)
> 源码基线：`lily/bin/lily-qa.mjs`、`lily/src/mindmap/{schema,svg,html,layout,index}.mjs`、`lily/src/scaffold.mjs`、`lily/src/report/{fingerprint,index,renderer}.mjs`、`lily/src/verify-spec.mjs`、`lily/src/installer.mjs`、`lily/src/sync-refs.mjs`、`lily/skills/lily-qa-{plan,gen,auto}/SKILL.md`、`lily/test/skills-contract.test.mjs`
> 评审视角：首席架构师独立评审（MVP + 零规则堆叠）

## 1. 总体结论与依据（Round 1）

- **评审结论**：**需要修改（Revise Before Implementation）**
- **核验结论摘要**：
  1. **方向与 MVP 契合度高**：用「单一真源 `qa-mindmap.json` + 机械 1:1 对账 + 通用 `actAndObserve` 原语 + Playwright 原生 `annotations`」替代脆弱正则堆叠，严格保持 `lily/src/verify-spec.mjs` 零修改（满足 BR-03 / AC-05），没有引入额外数据库、服务或外部依赖。
  2. **Skill 预算与隔离约束满足条件充分**：实测 3 份待改 Skill 现状为 `lily-qa-plan`（35 行）、`lily-qa-gen`（30 行）、`lily-qa-auto`（32 行），均远低于 `SKILL_TOKEN_LIMITS`（≤120 行、≤5120 字节）；`lily/src/sync-refs.mjs` 仅校验 `CURATED_QASKILLS`（6 个 `references/qaskills/*.md`）的 sha256，因此新增本地 `lily/references/coverage-confirmation-protocol.md`（零 frontmatter、零外部脑图 skill 引用）与修改 `test-verification-gate.md` 不会破坏 `UPSTREAM.json` 校验。
  3. **存在 1 项 P0 阻断缺口与 5 项 P1 重要缺陷**：`check-coverage.mjs` 的静态对账核心规则被省略且「外循环 vs 内循环」方案存在绕过/误报风险，有把规则堆叠从 `verify-spec.mjs` 转移到 `check-coverage.mjs` 的趋势；此外 `actAndObserve` 与报告层 `annotations` 存在明确的边界与安全缺口，需在实施前补齐契约并复评。

## 2. 需求与验收 → 设计 → 验证映射

| AC | 需求要点 | 设计覆盖位置 | 评审状态 |
|---|---|---|---|
| AC-01 | Mindmap Schema 扩展（`na`/`naReason`/`caseType`/`nodeKind`/`routes`、`MAX_NODES=1200`）与旧版兼容 | `TECH_DESIGN.md` §2.1、S1 | 基本通过（P2-2 提示超大画布导出边界） |
| AC-02 | `check-coverage` 1:1 对账正反例（缺项/虚标/打包/路由/5类/未执行） | `TECH_DESIGN.md` §2.2、§3.1、S2 | **阻断（P0-1, P1-1, P1-2, P1-3）** |
| AC-03 | `actAndObserve` 通用原语与 `scaffold.mjs` 自动同步 | `TECH_DESIGN.md` §3.2、§3.4、S3 | **需修正（P1-4, P2-1）** |
| AC-04 | Playwright 原生 `annotations` 告警面板、覆盖徽章与旧版兼容 | `TECH_DESIGN.md` §2.3、§3.3、S4 | **需修正（P1-5, P2-1）** |
| AC-05 | `verify-spec.mjs` 零新增规则 + 变异反证 + Skill `AC-02`/`AC-03` 门禁 | `TECH_DESIGN.md` §3.4、S5 | 通过（受 P0-1 零规则堆叠一致性影响） |
| AC-06 | `npm run lily:test`、`lily-qa sync`、`lily-qa doctor`、0 LLM | `TECH_DESIGN.md` §4、S6 | 待实施后实测验证 |

## 3. 关键发现（按优先级排序）

### [P0-1] `check-coverage.mjs` 静态扫描“外循环 vs 内循环”隐藏核心规则，且易形成绕过漏洞或新的脆弱正则堆叠

- **证据**：`TECH_DESIGN.md` §3.1 省略核心算法；粗切片会把常量数组归入前一个 `test()`。
- **可执行修正动作**：统一以 `test()` 标题作为 1:1 ID 归属真源；静态 `--specs` 仅解析字面量标题与括号配对反打包；动态循环统一通过 Playwright 原生 `npx playwright test --list --reporter=json`（`--listed`）或 `--results` 展开；补齐核心示意代码。

### [P1-1] ID 边界匹配正则漏排点号 `.`

- **可执行修正动作**：改为 `(?<![A-Za-z0-9_.-])${escapeRegex(id)}(?!(?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-]))`。

### [P1-2] `--routes` 汇总口径存在防偷懒后门，且缺少输入契约与斜杠归一化细节

- **可执行修正动作**：仅统计已覆盖 `active` 叶子（`verdict === 'covered'`）+ 合法 `na` 叶子路由；合并连续 `/`；明定 `.json` / `.txt` 格式。

### [P1-3] `--specs` + `--results` 合并语义、多 Project 同 ID 映射与 5 类子树边界未定稿

- **可执行修正动作**：至少传 `--specs`/`--listed`/`--results` 其一；主源优先级 `--results > --listed > --specs`，`--specs` 补充静态反打包；多 project 只要 ≥1 条实际执行就不计 `unexecutedTasks`；`feature` 递归收集全子树叶子；全树显式 ID 查重。

### [P1-4] `actAndObserve` 瞬态异常打断轮询、失败漏记 `[QA_STEP]` 及弱返回值假绿

- **可执行修正动作**：校验 `typeof after === 'function'`；`before`/`act` 失败先记失败 `[QA_STEP]` 再原样 `throw`；`after()` 移入轮询容错（页面关闭类错误立退）；收敛条件收紧为 `verdict === true || verdict === undefined`；`page.url()` 加 `try/catch`。

### [P1-5] 报告层 `annotations` 去重键、扁平 `pwJson.tests` 分支与 HTML XSS 防线

- **可执行修正动作**：两条解析分支均提取并单测内按 `(type.toLowerCase(), description.trim())` 去重；汇总层按 `(type, description)` 聚合带 `count`/`tests[]`/`files[]`/`sampleUrls[]`；全字段过 `escapeXml`/`safeNum`/`safeExternalUrl`。

### [P2-1 & P2-2] CLI `strFlag`、`KIT_VERSION.json` 键名、`.step-act-act` 样式与超大单图提示

- **可执行修正动作**：实施切片同步对齐并在参考文档提示超大型站点分域拆图。

---

## 4. Round 2 复评结论与闭环核验

- **复评结论**：**通过（Approved for Implementation）**
- **复评基线**：[TECH_DESIGN.md](../design/TECH_DESIGN.md)（修订版）· [TECH_DESIGN.html](../design/TECH_DESIGN.html)（修订版）
- **逐项闭环记录**：
  - **P0-1（已解决）**：锁定仅匹配 `test()` 标题，引入 Playwright 原生 `--listed`（`npx playwright test --list --reporter=json`）与 `--results` 承接动态数据驱动测试，静态 `--specs` 仅解析字面量标题与括号配对区间并输出 `dynamicTestTitlesDetected`。
  - **P1-1（已解决）**：`buildIdMatcher` 修订为 `(?<![A-Za-z0-9_.-])${escapeRegex(id)}(?!(?:[A-Za-z0-9_-]|\\.[A-Za-z0-9_-]))`。
  - **P1-2（已解决）**：`--routes` 仅汇总 `verdict === 'covered'` 的 `active` 叶子与合法 `na` 叶子路由，`normalizeRoutePath` 合并连续 `/`，并明确 `.json` / `.txt` 输入格式。
  - **P1-3（已解决）**：锁定缺参抛 `MISSING_ARG`、主源优先级 `--results > --listed > --specs`、多 project `executionStatus` 归并、`feature` 全子树递归 5 类收集与全树显式 ID 查重（`duplicateNodeIds`）。
  - **P1-4（已解决）**：`actAndObserve` 补齐 `after` 类型校验、`before()`/`act()` 失败记 `[QA_STEP]` 后原样 `throw`、`after()` 移入轮询容错（遇关闭类致命错立退）、收紧收敛真值为 `verdict === true || verdict === undefined`、`safeUrl(page)` 兜底。
  - **P1-5（已解决）**：`extractPlaywrightResults` 双分支提取并单测内去重 `annotations`，`extractQaWarnings` 按 `(type, description)` 聚合，锁定 `#sec-warnings` 与 `#sec-coverage` 全量 XSS 转义防线。
  - **P2-1 & P2-2（已解决）**：CLI `strFlag()`、`KIT_VERSION.json` 键名、`.step-act-act` 样式、超大单图提示及 HTML 同步全部到位。
- **实施期微调落实**：`--results` 空 `results: []` 显式判为 `unexecuted`；`actAndObserve` 校验 `!label.trim()` 并使用 `[\s\S]*`。
