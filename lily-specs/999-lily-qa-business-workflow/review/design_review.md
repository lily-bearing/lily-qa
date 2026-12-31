# 架构设计评审报告 — Feature `999-lily-qa-business-workflow`

> 评审对象：[TECH_DESIGN.md](../design/TECH_DESIGN.md) | 有效需求源：[PRD.md](../spec/PRD.md) | 评审角色：`architecture-review`（独立评审）

[返回需求简报](../BRIEF.md)

## Round 1 评审结论（2026-12-28）

- **初评结论**：需要修改（3 项 P0 阻断 + 5 项 P1 重要缺口 + 3 项 P2 建议）
- **核心肯定**：上游 `gstack` 目录隔离扎实（`lily/` 不干扰 `discover-skills.ts` / `tsconfig.json`）；纯 Node 22+ ESM 零重依赖与 0-LLM 执行设计合理；主站 `Visitor.php` / `AbEvaluator.php` / `dim_orphan_key` 规则对齐真实源码。

### 发现与修订追踪表

| 编号 | 级别 | 问题摘要 | 修订落点与复核状态 |
|---|---|---|---|
| P0-1 | P0 | 全局/项目作用域未切分、多宿主共享目录无引用计数、父目录软链折叠自冲突、`startsWith('lily-qa')` 白名单过宽且缺 `lstat` | **已修订**：锁定 9 个 Skill 仅全局安装，`--project` 只管理 `.lily-qa.json`；按 `realpath(parentDir)+skillName` 去重与 `owners[]` 引用计数；严格 9 元 `MANAGED_SKILL_NAMES` 白名单 + `lstat`/`readlink` + 仅 `unlink`（`TECH_DESIGN.md` §2.1.1, §2.3.1, §2.4） |
| P0-2 | P0 | `~/.lily-qa` 漏装运行时代码导致 Skill 调用 CLI `MODULE_NOT_FOUND`；独立 `lily-qa-suites` 跨仓 `import` 主站夹具断链 | **已修订**：`init`/`sync` 同步复制 `lily/{bin,src,templates}` 到 `~/.lily-qa/runtime/`；`scaffold-suite`（含 `--sync-kit`）将主站夹具自包含同步到 `lily-qa-suites/shared/main-site/`（`TECH_DESIGN.md` §1.2, §2.1.2, §2.3.2, §2.3.5） |
| P0-3 | P0 | `inspectSvgSafety` 裸匹配 `/https?:\/\//i` 会 100% 误杀 `xmlns="http://www.w3.org/2000/svg"` 与节点文本 URL | **已修订**：改为精准拦截 `<script`/`<foreignObject`/`<image`/`<iframe`/`on*=`/`javascript:` 及外部 `href`/`src`/`url(...)` 属性，合法白名单放行 `xmlns` 与纯文本节点（`TECH_DESIGN.md` §2.3.4, §2.4） |
| P1-1 | P1 | Playwright `page.route` LIFO 顺序下只读守卫与 GA4/Bucketeer `POST` `204` 拦截冲突及 CORS 误报 | **已修订**：`playwright-fixtures.mjs` 使用单一路由分发器按固定优先级执行（Tracking 含 `OPTIONS` + CORS 头优先于只读守卫）（`TECH_DESIGN.md` §2.3.6） |
| P1-2 | P1 | `four-way` 四翼几何防重叠不变量不足，Node/HTML 双套布局易漂移 | **已修订**：锁定权重分配与四翼显式包围盒偏移不变量（测试断言所有节点 AABB 零重叠）；`html.mjs` 复用同源纯函数排版并转义 `<` → `\u003c`（`TECH_DESIGN.md` §2.3.4, §2.4） |
| P1-3 | P1 | `tier0` 宽泛匹配 SQL/脚本存在漏测风险；「7 大通用不变量」缺枚举契约表 | **已修订**：`tier0` 改为严格白名单显式命中（业务 SQL 迁移与未映射源码禁止降级 `tier0`）；在 `TECH_DESIGN.md` §2.1.1 补齐 7 大通用不变量契约表，并同步修订 `PRD.md` AC-05 |
| P1-4 | P1 | `impact.mjs` 缺 `denySpecGlobs` 代码硬过滤；AC-02 盲测校验遗漏其余 Skill | **已修订**：`impact.mjs` 硬过滤 `denySpecGlobs` 仅吐 `redactedSpecCount`；全部 9 个 Skill 均含盲测红线并由 `doctor` 全量检查，明确 Phase 1 不注入 IDE Hook 边界（`PRD.md` AC-02, `TECH_DESIGN.md` §2.3.1, §2.3.5） |
| P1-5 | P1 | `PRD.md` BR-06 路径 `bin/lily-qa.mjs` 与设计 `lily/bin/lily-qa.mjs` 不一致；`sync-refs` frontmatter 正则未锚定开头；上游 `./setup` 误执行风险 | **已修订**：统一收口至 `lily/bin/lily-qa.mjs`；`sync-refs` 严格锚定文件开头剥离 frontmatter + 记录 `sha256`；`doctor` 只读告警上游冲突 Skill（`PRD.md` BR-06, `TECH_DESIGN.md` §2.3.1, §2.3.3） |
| P2-1~3 | P2 | 跨平台 CJK 字体栈与 `sharp` 动态加载；报告 `suggestedCategory` 防页面 404 误归脏数据；AB `crawler` preset 与薄 `patrol`/`audit` Skill | **已全部采纳修订**（`TECH_DESIGN.md` §2.3.2, §2.3.4, §2.3.6, §2.3.7） |

## Round 2 复核结论（2026-12-28）

- **最终结论**：**通过**（所有 P0-1~P0-3、P1-1~P1-5 已全部关闭，P2-1~P2-3 已采纳，零遗留阻断）。
- **实施提醒**：`uninstall` 严格使用 9 元集合 `MANAGED_SKILL_NAMES`（涵盖 `lily-qa` 根入口且不误碰用户自定义 `lily-qa-*`），已同步修正 `TECH_DESIGN.md` §2.1.3 文案。
