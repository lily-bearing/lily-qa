# 用例防偷懒三级确认、1:1 对账与通用交互原语协议

> 内部参考文档（供 `/lily-qa-plan`、`/lily-qa-gen`、`/lily-qa-auto` 按需读取，严禁添加 frontmatter）。

## 1. 三级强制确认与机械对账闭环（根治少写/漏写/偷懒打包）

复用 `qa-mindmap.json` 作为唯一真源，按以下 3 个严格顺序阶段推进：

### Stage 1：功能点清单确认（必须停下来让负责人确认）
- 先对照真实路由表/模板目录/需求文档清点**全部功能点**（`FP-01..FP-N`，节点标 `nodeKind: "feature"`），明确每个功能点覆盖的真实路由集合。
- **未获负责人确认功能点清单前，禁止直接展开或编写 `.spec.ts`**。

### Stage 2：逐功能点 5 类用例确认（必须停下来让负责人确认）
针对已确认的每一个功能点，必须逐一检查以下 5 类通用测试类型（`caseType`）：
1. `positive`（正向主流程）
2. `boundary`（边界与异常：空值、404、非法输入、极端长度）
3. `interaction`（交互与状态联动：筛选、分页、弹窗、Tab、表单联动）
4. `security_tracking`（安全、权限、只读守卫、埋点零污染）
5. `layout_seo`（多视口响应式布局、坏图、SEO `canonical`/`hreflang`/`H1`）

- 若某类型对当前功能点**确实不适用**，禁止静默跳过，必须显式建立叶子节点并设置 `"status": "na"` 与非空 `"naReason": "具体理由"`。
- 每条激活叶子必须具备唯一稳定 ID（如 `FP-01.T1`）与关联路由 `routes: ["/path/"]`。
- 超大型站点（>800 节点）建议按业务域拆分为多张脑图，或选用 `four-way` 布局以避免单图过大。
- **未获负责人确认全量用例清单前，禁止编写 `.spec.ts`**。

### Stage 3：1 叶子 = 1 独立 `test()` 编写与 `check-coverage` 机械核对
- **粒度硬红线**：每条激活叶子（以及每个独立巡检页面）必须对应 1 条独立 `test()`（标题携带唯一 ID，如 `[FP-01.T1] ...`）。严禁把多个叶子 ID 或多个巡检页面塞进同一个 `test()` 内循环；如用数组数据驱动，循环必须写在 `test()` **外层**：
  ```ts
  for (const c of CASES) {
    test(`[${c.id}] ${c.label}`, async ({ page }) => { ... });
  }
  ```
- **机械 1:1 对账命令**（任一缺口均以退出码 `1` 阻断）：
  ```bash
  QA_CLI="${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs"
  # 编写完成预检（如含动态循环，先零浏览器展开清单）：
  npx playwright test --list --reporter=json > artifacts/pw-list.json
  node "$QA_CLI" check-coverage --mindmap qa-mindmap.json --specs suites/<app> --listed artifacts/pw-list.json --routes routes.txt --strict-types --out artifacts/coverage.json

  # 执行完毕终检（同时核对运行态非 skipped）：
  node "$QA_CLI" check-coverage --mindmap qa-mindmap.json --specs suites/<app> --results artifacts/playwright-results.json --routes routes.txt --strict-types --out artifacts/coverage.json
  ```
- 对账生成的 `artifacts/coverage.json` 传给 `lily-qa report --coverage artifacts/coverage.json`，即可在 HTML 报告顶部和 AI 数据包中展示覆盖对账徽章。

## 2. 单一通用交互原语：`shared/act-and-observe.mjs`（零规则堆叠防假绿）

所有会引起页面状态变化的交互测试（点击筛选、翻页、切换 Tab、提交表单、打开弹窗），一律使用脚手架自动同步的 `shared/act-and-observe.mjs`：

```ts
import { actAndObserve } from '../../../shared/act-and-observe.mjs';

const res = await actAndObserve(page, {
  label: '点击分页第 2 页',
  before: () => page.url(),
  act: () => page.getByRole('link', { name: '2' }).click(),
  assertDelta: (beforeUrl, afterUrl) => {
    expect(afterUrl).not.toBe(beforeUrl);
  },
});
expect(res.ok).toBe(true);
```

- **禁止**用 `if (await loc.count() > 0) await loc.click()` 静默跳过元素缺失。
- `assertDelta` 内调用 `expect(...)`（或对 `res.ok` 做 `expect(res.ok).toBe(true)`），与零改动 `verify-spec.mjs` 无缝兼容。
- 无论成功或失败均自动输出 `[QA_STEP]` JSON，直接进入 HTML 报告复现步骤。

## 3. Playwright 原生非阻断告警：`testInfo.annotations`

对 P1/SEO 建议性发现（例如某语种页面缺少可见 `<h1>`），严禁仅用 `console.log` 打印，必须使用 Playwright 原生 API：

```ts
test('[FP-01.T5] /es-mx/ 首页 SEO 巡检', async ({ page }, testInfo) => {
  // ...
  if (visibleH1Count === 0) {
    testInfo.annotations.push({
      type: 'qa-warning',
      description: '/es-mx/ 首页缺少可见 <h1>（visibleH1Count=0）',
    });
  }
});
```

`lily-qa report` 会自动聚合去重并在 HTML 报告专属「⚠️ 非阻断告警」面板、`triage-summary.json` 及 `#qa-ai-packet` 中呈现。
