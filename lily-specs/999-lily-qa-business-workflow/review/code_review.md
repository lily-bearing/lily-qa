# 代码评审报告 — Feature `999-lily-qa-business-workflow`

> 评审对象：`/Users/sondge/git/lily-ops/lily-qa`（`lily/` 全量实现 + `package.json` 2 处声明） | 评审角色：`code-review`（独立评审）

[返回需求简报](../BRIEF.md) | [技术方案](../design/TECH_DESIGN.md)

## Round 1 评审结论（2026-12-28）

- **初评结论**：修改后重新审查（1 项 P0 + 7 项 P1 + 5 项 P2 建议）
- **核心肯定**：上游目录隔离扎实；9 个 Skill 均满足 ≤ 120 行低 Token 与盲测红线；QASkills 6 篇参考库去 frontmatter 与 `sha256` 完整；`four-way` 几何偏移与 `tier0` 白名单落地到位。

### 发现与修复追踪表

| 编号 | 级别 | 发现摘要 | 修复与回归补测落点 |
|---|---|---|---|
| P0-1 | P0 | 通过已安装运行时 `~/.lily-qa/runtime/bin/lily-qa.mjs` 执行 `init --project` 触发 `MISSING_SOURCE_SKILL` 且 `copyDirClean` 存在自删风险 | **已修复**：`installer.mjs` 增补 `projectOnly` 快速路径与 `realSrc === realDest` 保护，支持从已安装 runtime 复用 `qaHome/{skills,references}` 刷新软链；`isolation-installer.test.mjs` 新增端到端 CLI 回归 |
| P1-1 | P1 | 不带 `--tools` 执行 `sync`/`init --project` 会静默卸载非默认 IDE（如 `cursor`） | **已修复**：`options.tools == null` 时继承 `prevState.tools`；补测验证 `cursor` 完好保留 |
| P1-2 | P1 | CLI `--home` 仅覆盖 `qaHome` 未隔离 `userHome`，易污染真实 `$HOME` | **已修复**：`lily-qa.mjs` 将 `--home <dir>` 明确映射为沙箱 `userHome`（自动派生 `<dir>/.lily-qa`），另支持 `--qa-home <dir>` 显式覆写 |
| P1-3 | P1 | `mindmap` 外部 `--layout` 未校验且 `html.mjs` 裸用 `JSON.stringify` 存 `</script>` 注入风险 | **已修复**：`mindmap/index.mjs` 强校验 `VALID_LAYOUTS`，`html.mjs` 改用 `safeJsonForHtml` 并补 `img.onerror` 释放 URL；补测验证 |
| P1-4 | P1 | `inspectSvgSafety` 全文匹配 `on*=`/`javascript:` 误杀 `<text>` 内正常 QA 文案（如 `?only=1`/`onerror=alert(1)`） | **已修复**：`mindmap/svg.mjs` 仅剥离 `<text>` 纯文本内容后检查属性/URI/CSS 规则，同时全量检查危险标签；补测验证 |
| P1-5 | P1 | `gtm.js` 被 `204` 拦截会扼杀 GA4 发包；未锚定域名查询串可绕过只读守卫；烟测模板未生效 `__trackId` Cookie 与 UA | **已修复**：`tracking.mjs` 锚定 `URL.hostname+pathname`、默认仅拦数据信标（`blockTagLoaders` 可选）、`assertTrackingEvents` 精确校验 `URLSearchParams`；`playwright-fixtures.mjs` 从 `baseUrl` 自动注入 Cookie；`scaffold.mjs` 模板补齐 `userAgent` 与 `baseUrl` |
| P1-6 | P1 | 0 条用例执行（`tests: []`）时报告伪造绿色 `PASS 100%` | **已修复**：`report/index.mjs` + `renderer.mjs` 对 `total === 0` 输出 `passRate: null`、`NO TESTS (0)` 告警徽章与提示；补测验证 |
| P1-7 | P1 | `NON_PROD_CANONICAL` 误杀路径 `pre.`；吸顶浮层误报遮挡自身按钮；`auditRedirectChain` 漏判未终结 `301` 与 `/es-mx-fake`；`admin`/`auth-platform` 缺 `auth.setup.ts` | **已修复**：`seo-media.mjs` 全部收紧边界；`scaffold.mjs` 校验 `app` 标识符并为 `admin`/`auth-platform` 自动生成 `auth.setup.ts` |
| P2 | P2 | `verify-spec` 注释误报与同文件多用例单假绿掩盖；`fingerprint` `unexpected` 状态映射；`installer` `basename` 校验与非主站环境 URL | **已同步修复并补测** |

## Round 2 复核结论（2026-12-28）

- **最终结论**：**建议合并（Approved）**
- **复核依据**：全部 P0-1、P1-1 ~ P1-7 及 P2 项均已实质闭环并通过回归验证，顺手补回 `main-site-kit.test.mjs` 的 `FLOATING_OVERLAY_OCCLUSION` 正向断言并同步 `TEST_PLAN.md` 冒烟路径；`npm run lily:test` 14/14 全绿，上游 `gstack` 文件零污染。
