# Playwright E2E 核心实践（精选内化自 QASkills.sh `playwright-e2e`）

> 内部参考文档（仅由 `/lily-qa-gen` / `/lily-qa-audit` 按需读取，非宿主 Skill）。

## 定位器优先级（从高到低）

1. `page.getByRole('button', { name: /submit/i })` — ARIA 语义角色与可访问名称（最抗 UI 改版）
2. `page.getByLabel(...)` / `page.getByPlaceholder(...)` — 表单控件语义绑定
3. `page.getByTestId(...)` — 显式稳定的测试锚点
4. `page.getByText(...)` — 稳定业务文本
5. **严禁**：深层结构 CSS（`div > div > span:nth-child(3)`）、动态哈希类名、脆 XPath

## 确定性等待与断言

- 始终使用 Web-first 自动重试断言：`await expect(locator).toBeVisible()`、`toHaveText()`、`toHaveURL()`、`toHaveCount()`。
- **严禁 `page.waitForTimeout(ms)`**：网络请求用 `await Promise.all([page.waitForResponse(...), trigger.click()])`，DOM 变更用 `expect(locator).toBeVisible()`。
- 关键写操作/提交必须**断言真实回执**（API 响应状态 + 页面持久化状态），杜绝“前台弹窗提示成功但后台丢单”。

## 用例独立性与结构

- 遵循 AAA（Arrange / Act / Assert），一条 `test()` 验证一个清晰业务契约。
- 共享前置操作抽为 Fixture（如 `attachMainSiteGuards`、`storageState`），避免跨用例共享可变全局状态。
- 写操作测试使用唯一前缀（如 `qa_<timestamp>_`）并在 `afterEach` / `finally` 强制清理测试数据。
- 文件顶部保留极简 `Value:` 注释：`// Value: protects=<契约>; fails_when=<何种回归会挂>; why_new=<为何不与既有重叠>`。
