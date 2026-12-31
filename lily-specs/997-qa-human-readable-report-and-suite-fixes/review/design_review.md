# 设计评审报告：Feature 997（QA 报告人话诊断与套件防漏报修复）

> Feature：997 | 评审对象：[design/TECH_DESIGN.md](../design/TECH_DESIGN.md)（对照 [BRIEF.md](../BRIEF.md) 与真实代码基线）
> 评审角色：独立资深架构师（遵循 `lily-review-design` MVP 评审规范）
> 评审日期：2026-12-31

---

## 1. 总体结论与依据

### 结论：**有条件通过（Conditional Pass）**

- **架构与边界评估**：
  - **MVP 边界清晰**：全部改动紧扣 394 条实测暴露的报告可读性与 5 项具体套件缺陷，未引入新依赖、新抽象层或推测性能力。
  - **零规则堆叠与 Zero-LLM 原则坚守到位**：`lily/src/verify-spec.mjs` 保持 0 改动；`formatHumanDiagnosis(fp)` 为纯确定性函数，无运行态 LLM 调用，可 100% 单元测试覆盖。
  - **人机双读契约合理**：主视图面向产品/研发 3 秒可读，原始 Diff / 堆栈 / 指纹收敛进折叠栏与 `#qa-report-data` / `triage-summary.json`。
- **通过条件与待决确认**：

| 编号 | 必须满足的条件 | 验证方式 | 负责人 |
|---|---|---|---|
| C-01 | 修复 `fp15-16` 缺失 `isMobile` 与 `fp02`/`fp15-16` 错写 `stops`→`scrollStops`，并在失败消息中携带 `[${i.type}]` | 核对 diff + 线上实跑 15 条响应式用例确认移动端 `isMobile=true` 生效 | 实施人 / FengShangjie |
| C-02 | 收紧 `fingerprint.mjs` 裂图正则（兼容无 `id` `<img>`）与软 404 正则（词边界 + 排除安全鉴权拦截）；`formatHumanDiagnosis` 以 `fp.message` 为主判定并兼容字符串数组死链 | `report-builder.test.mjs` 新增边界单测全部绿灯 | 实施人 |
| C-03 | `goto + click` 归并容忍重定向链状态差异；裸 origin 过滤保留 EN 首页 `https://domain/`；顺手修复 `qa-visual-hud.mjs:238` `targetPath` 未定义 Bug | `report-builder.test.mjs` 新增 301→404 归并、EN 首页 URL 保留、多条 `[404 LIST]` 去重单测 | 实施人 |
| C-04 | 明确迁移 `report-builder.test.mjs:455` 对 `.fp-msg` 的既有断言；`formatHumanDiagnosis` 仅输出纯文本经 `escapeXml` 渲染；`shortMessage` 在 `index.mjs:259` 截断前计算 | `npm run lily:test` 全绿 + XSS 样本验证无原始 HTML 注入 | 实施人 |
| C-05 | 通过文件拷贝而非 `scaffold-suite` 同步 `qa-visual-hud.mjs`；`brokenImgs`/`dirty` 保持内联 `expect()` 满足 `verify-spec`；`FP-06.B01` 竞品号先等异步搜索落定再断言 `.sk-zero-grid` | `git diff playwright.config.ts` 仅含预期变更 + `verify-spec` 0 错 0 警 + 线上实测 `FP-06.B01` | 实施人 / FengShangjie |

---

## 2. 详细评审发现（按优先级排序）

### P0（阻断）
无。

### P1（重要 — 实施阶段必须修正）
1. **[P1-1] 响应式审计遗漏 `isMobile` 且 `stops` 参数名错写**：`fp15-16` 必须为移动/窄屏视口传 `isMobile: true`，并将 `stops` 改为 `scrollStops`（同步修 `fp02-navigation.spec.ts:142`），失败消息透传 `[${i.type}] ${i.message}`。
2. **[P1-2] 裂图/软 404 正则与主判边界**：裂图正则需兼容无 `id` 的 `img(alt=..., src=...)`；软 404 需词边界并排除安全/预览/鉴权拦截（防权限绕过误降级 P1）；`formatHumanDiagnosis` 必须以 `fp.message` 为主判并兼容 `["404 https://..."]` 字符串数组死链。
3. **[P1-3] `reproSteps` 归并、URL 清洗与 `qa-visual-hud.mjs:238` 既有 Bug**：`goto + click` 按归一化 URL 归并容忍重定向链状态差；裸 origin 过滤仅剥离 `^https?:\/\/[^/]+$` 严禁误删 EN 首页 `https://domain/`；URL 清洗剥离尾 `\` 和 `}`；修复 `qa-visual-hud.mjs:238` `targetPath` → `pathToMatch`。
4. **[P1-4] 既有单测兼容、`shortMessage` 截断前计算与 XSS 护栏**：同步更新 `report-builder.test.mjs:455` 断言并保留 `formatHumanError` 导出；在 `index.mjs` 截断 260 字符前计算 `shortMessage`；诊断文案严格纯文本经 `escapeXml` 渲染并入 `data-search`。
5. **[P1-5] 套件落地 3 处陷阱**：通过直接拷贝同步 `shared/qa-visual-hud.mjs`（勿跑 `scaffold-suite` 覆写 `playwright.config.ts`，同时升级 `scaffold.mjs` 模板）；保持内联 `expect()` 满足 `verify-spec`；`FP-06.B01` 等待搜索结果/零结果容器落定后再断言 `.sk-zero-grid` 禁回显竞品号。

### P2（建议）
1. **[P2-1]** 修复 `helpers.ts:238` `updateQaHud` 错传 `actionText` → `action` 并补 `tone: 'error'`。
2. **[P2-2]** 录屏画廊（`#sec-recordings`）状态标签一并中文化为「通过 / 失败 / 跳过」。
3. **[P2-3]** `package.json` 的 `report:site` 采用可移植相对路径 `node ../lily-qa/lily/bin/lily-qa.mjs`。
