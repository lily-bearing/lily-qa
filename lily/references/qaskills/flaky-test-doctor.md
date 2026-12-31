# Flaky 用例治抖与审计规则（精选内化自 QASkills.sh `flaky-test-doctor` + 价值门禁）

> 内部参考文档（仅由 `/lily-qa-audit` / `/lily-qa-triage` 按需读取，非宿主 Skill）。

## 五大 Flaky 根因与确定性修复

| Flaky 异味 | 根因 | 确定性修复方案 |
|---|---|---|
| `page.waitForTimeout(N)` | 网络/CPU 抖动导致偶发超时或空等浪费时间 | 改用 `expect(locator).toBeVisible()` 或 `Promise.all([page.waitForResponse(...), action])` |
| 深层 CSS / 下标 `.nth(2)` | DOM 嵌套或排序微调即全线失效 | 改用 `getByRole` / `getByLabel` / `getByTestId` / 按业务文本过滤 |
| 断言先于水合完成 | SSR 静态壳已出但前端事件未绑定（Dead Click） | 等待交互就绪标志或使用 Playwright 自动重试点击与网络回执断言 |
| 用例间状态串扰 | 共享账号/购物车/未清理测试数据 | 独立 `BrowserContext`、写操作唯一前缀 + `afterEach` 清理 |
| 依赖不稳定外部第三方 | 生产埋点/慢第三方脚本拖死 `networkidle` | 拦截第三方埋点返回 `204` + CORS 头，用 `domcontentloaded` + 关键元素可见代替 `networkidle` |

## 治抖验收与低价值识别

- **连续复跑门禁**：修复后必须运行 `npx playwright test <file> --repeat-each=3` 3 遍全绿才算治抖完成。
- **严禁假修绿**：若失败源于真实业务 Bug 或存量脏数据，**禁止**通过放宽断言、加 `.skip()` 或延长 timeout 掩盖。
- **低价值测试信号**：无实质 `expect()`、只测 mock 返回 mock 本身、与既有表驱动测试完全重复、依赖测试专用导出缝隙。
