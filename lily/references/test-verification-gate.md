# 自动化测试正确性校验门禁（防假绿 & 评测集验证协议）

> 内部参考文档（供 `/lily-qa-gen`、`/lily-qa-audit` 与主站黄金评测集校验按需读取）。

## 为什么必须“测试测试本身”？

AI 生成的自动化代码最常见风险不是语法报错，而是**假绿（False Positive Pass）**：断言太弱、未等水合、把 0-product 空列表误判成 200 通过、或被错误 mock 绕过了真实链路。

## 七重确定性自校验门禁

1. **Gate 1 · 零 Token 静态规范校验（必过）**
   - 运行：`node "${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs" verify-spec <specFileOrDir>`
   - 自动拦截：`waitForTimeout`/`sleep`、`.only`/`.skip` 残留、无 `expect(` 的空断言用例、脆 CSS `nth-child`/深层路径/XPath、测试代码中混入 LLM SDK 调用。
   - 在套件仓运行 `npx tsc --noEmit` 确保 TypeScript 类型零报错。

2. **Gate 2 · 先红后绿 / 故障注入反证（核心防假绿）**
   - **Bug 回归用例**：必须在未修复基线（或通过 `page.route` 局部注入 500/404/脏字段/`noindex`/空数据）跑一次确认**必红（Red on broken）**，恢复后跑**变绿（Green on fixed）**。
   - **守卫/断言夹具**：必须同时包含正例与反例单测（好页面全绿、已知故障样本 100% 检出红灯）。

3. **Gate 3 · 真实环境连续 3 遍抗抖动验证（必过）**
   - 运行：`npx playwright test <specFile> --repeat-each=3`
   - 必须 3/3 连续全绿，且核对追踪到的真实网络请求非空（未静默跳过）。

4. **Gate 4 · Value Card + Trace 证据核验**
   - 每条新 `.spec.ts` 保留 `// Value: protects=...; fails_when=...; why_new=...` 头部说明；
   - 复杂交互用例可带 `--trace on` 抽检 1 次，确认点击目标、页面截图、网络回执与业务预期完全一致。

5. **Gate 5 · 主站黄金评测集回归（Eval Benchmark）**
   - 使用主站真实好样本（多语种首页/分类/详情/搜索/博客/AB 桶）+ 历史真实缺陷模式样本（301→404、脏维度键、假 200 坏图、首屏 `loading="lazy"`、数组参数注入）作为评测集，定期验证精确率（零误报）与召回率（必检出）。

6. **Gate 6 · 录屏视觉可观测性规范（滚屏 + 路由地址栏 + 红框高亮真点击）**
   - **禁止停在首屏扫完即退**：长页面巡检必须通过分段滚屏（`0% → 35% → 70% → 100%`，显式驱动 `document.scrollingElement` 步进落位而非易被后续步骤打断的 `behavior: 'smooth'`）驱动 `loading="lazy"` 图片加载与吸顶/底部布局审计（`auditPageWithScroll`），避免漏检首屏以下坏图和滚动后布局错位。
   - **无头录屏必须带模拟地址栏（`shared/qa-visual-hud.mjs`）**：无头浏览器不录制地址栏，通过 `attachQaHudListener` 在视口底部绘制 `pointer-events:none; data-lily-qa-hud` 模拟地址栏（实时展示当前 URL、HTTP 状态码与操作进度；`responsive-audit.mjs` 自动忽略该层不误报遮挡）。
   - **死链/导航必须真实点击复现且帧时长可读**：后台低并发 `GET` 扫描命中 404/5xx 后，必须在失败断言前调用 `visualHighlightAndClickLink`——滚动居中目标链接、绘制 4px 亮红框 + 红色圆点准星 + 防贴边自动对齐的目标路由气泡（停帧 ≥1.2s 确保视频可见）、真实点击跳入 404 页并在红底 `HTTP 404` 地址栏停帧 ≥1.4s；核心列表→详情（分类→PDP、搜索→PDP、博客列表→文章）也优先真实点击跳转而非仅 `page.goto`。

7. **Gate 7 · 覆盖 1:1 机械对账 & 零规则堆叠防假绿（必过）**
   - **1:1 覆盖对账**：写完 `.spec.ts` 后必须运行 `lily-qa check-coverage --mindmap <qa-mindmap.json> --specs <dir> [--listed pw-list.json | --results playwright-results.json] [--routes <routes>] --strict-types`，确认 `missingTasks / phantomDone / packedTasks / uncoveredRoutes / incompleteFeatureTypes / unexecutedTasks / duplicateNodeIds` 全部为 0（退出码 `0`）。
   - **零规则堆叠防假绿**：不在 `verify-spec.mjs` 堆叠脆弱正则；交互类用例统一使用 `shared/act-and-observe.mjs`（前置状态 → 无静默跳过动作 → 轮询验证状态差），并配合 Gate 2 故障注入变异反证（破坏状态变化或目标元素确认必红 → 恢复确认必绿）；非阻断 P1/SEO 提示必须写入 `testInfo.annotations.push({ type: 'qa-warning', description })`，严禁吞进 `console.log`。
