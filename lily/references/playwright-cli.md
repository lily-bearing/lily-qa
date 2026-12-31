# Playwright Test Agents 三段式与 `@playwright/cli` 省 Token 指南

> 内部参考文档（仅由 `/lily-qa-plan` / `/lily-qa-gen` / `/lily-qa-triage` 按需读取，非宿主 Skill）。

## 一、三层自适应浏览器驱动（按 Token 与效率优先）

1. **`@playwright/cli`（首选轻量探路与快照）**：通过命令行按需抓取轻量 ARIA Accessibility Snapshot、Console 与 Network，避免把整页 HTML 和全套 MCP Schema 塞进上下文，比常规 MCP 省 60%~80% Token。
   - 常用动作示例：`npx @playwright/cli open <url>` → `snapshot`（抓精简语义树）→ `click <ref>` / `fill <ref> <val>` → `console` / `network` → `close`。
2. **`gstack browse`（可选高速持久化引擎）**：仅当本地已编译 `browse/dist/browse` 时启用，适合连续多页高密度踩点与巡检；无 `bun` 或未编译时自动跳过，不形成阻塞依赖。
3. **宿主内置浏览器（如 Antigravity Browser）**：当需要可视化观察布局细节或需要人工介入登录/排查时使用。

## 二、Planner → Generator → Healer 三段式协作协议

- **Planner（`/lily-qa-plan`）**：轻量探路确认真实页面路由与交互元素 → 结合需求/`TECH_DESIGN.md`/diff（禁读 `TEST_PLAN*.md`）与通用不变量 → 输出紧凑 `qa-mindmap.json` 并调用内置 CLI 渲染思维导图三件套。
- **Generator（`/lily-qa-gen`）**：边踩真实页面边核验语义定位器与真实回执 → 落盘零 LLM 标准 Playwright `.spec.ts` → 通过 `lily-qa verify-spec` 静态门禁 + 反证防假绿 + `--repeat-each=3` 复跑。
- **Healer（`/lily-qa-triage`）**：低 Token 读取 `triage-summary.json` → 浏览器复现现场 → **先定性再行动**：`code_bug` / `legacy_data` 严禁修绿断言，仅 `legit_ui_change` / `flaky_test` 才产出最小用例修复补丁并复跑验证。
