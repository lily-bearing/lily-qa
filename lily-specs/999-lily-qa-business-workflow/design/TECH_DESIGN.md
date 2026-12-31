# LILY QA 独立业务自动化测试工作流 技术方案

> Feature：999 | 有效需求来源：[PRD.md](../spec/PRD.md) | Profile：standard | 模板：standard（参考 `lily-sdd` 标准方案结构） | 代码基线：`main @ 09b19ebef`（`garrytan/gstack v1.116.0`） | 状态：已通过评审

[返回需求简报](../BRIEF.md) | [产品需求文档](../spec/PRD.md)

## 需求依据与验收

本技术方案严格以 [PRD.md](../spec/PRD.md) 为唯一有效需求与 AC 维护源，覆盖全部 Phase 1 需求与验收条件：

- 功能需求：`FR-01` ~ `FR-08`
- 业务规则与硬约束：`BR-01` ~ `BR-09`、`NFR-01` ~ `NFR-05`
- 验收标准：`AC-01` ~ `AC-07`（多 IDE 与 `lily-sdd` 物理隔离、9 个通用低 Token 手动 Skill 与盲测红线、QASkills/`@playwright/cli` 零宿主暴露、零外部 Skill 依赖的内置思维导图三件套、统一用例库脚手架与三档 `tier0/simple/complex` diff 路由、主站零 LLM 公共夹具、`reports.lily-bearing.com` 风格报告与指纹去重）

## 1. 方案概述

### 1.1 设计目标和设计原则

1. **四重硬隔离（BR-01 / BR-02 / BR-03）**：`lily-qa` 独占 `~/.lily-qa`、`.lily-qa.json`、`.lily-qa/state.json` 与 `lily-qa-*` 命名空间；任何安装/卸载/同步动作均受受管清单约束，禁止触碰 `lily-sdd` 目录与资产；所有 Skill 与配置默认屏蔽 `**/TEST_PLAN*.md` 与 `*/test/**`。
2. **零外部 Skill 依赖 & 零运行时 npm 重依赖（BR-05 / NFR-05）**：整个 `lily/` 核心层采用 **纯 Node.js 22+ ESM（`.mjs`）** 编写，开箱即用，不要求研发先安装 `bun` 或重型平台；用例思维导图引擎 100% 内置在 `lily/src/mindmap/`，严禁引用、探测或调用 `agent-tech-diagram`。
3. **通用方法论优先 + 确定性/非确定性解耦 + 低 Token 三档分流（BR-09 / NFR-01 / NFR-02）**：
   - 9 个 `lily-qa-*` `SKILL.md` 正文均 ≤ 120 行、≤ 5 KB，只承载跨系统通用的 **7 大验证不变量** 与 **Tier 0 / Simple / Complex** 流程编排，绝不堆叠具体业务补丁规则；
   - 外部方法论（`QASkills.sh` 6 篇 + `@playwright/cli` + 通用不变量速查）以无 frontmatter 纯 `.md` 按需懒加载；
   - **确定性（0 Token）**：安装隔离、diff 影响面与三档初判、思维导图渲染、Playwright 执行、维度 `schema_hash` 聚类、错误指纹去重、HTML/JSON 报告渲染；
   - **非确定性（受控 LLM）**：仅限需求/契约语义推导、轻量浏览器探路与 `.spec.ts` 生成、去重后 Healer 复现定性与可选左移防呆建议（只读输出，永不自动改 `lily-sdd`）。
4. **上游可升级性（BR-06）**：全部 LILY 定制代码收口至独立目录 `lily/`，仅在 `package.json` 增补 `bin["lily-qa"]` 与 `scripts["lily:test"]` 两处声明，不改动 `gstack` 核心脚本、`VERSION` 与 `CHANGELOG.md`。

### 1.2 整体架构

```mermaid
flowchart TB
    subgraph IDE["研发多 IDE 宿主（Antigravity / Claude / Codex / Cursor / Copilot / Qoder 等）"]
        SK["9 个手动 lily-qa-* Skill<br/>(disable-model-invocation: true, <=120行)"]
    end

    subgraph LILYQA["lily-qa/lily/（独立业务工作流底座，纯 Node 22+ ESM）"]
        CLI["bin/lily-qa.mjs<br/>init / sync / status / doctor / uninstall<br/>scaffold-suite / impact / mindmap / report / sync-refs"]
        REF["references/ 内部按需参考库（非 SKILL.md）<br/>qaskills(6篇) + playwright-cli + main-site + profiles"]
        MM["src/mindmap/ 全内置脑图引擎<br/>four-way/balanced/tree-right/top-down<br/>SVG + PNG + 离线交互 HTML"]
        KIT["src/main-site/ 主站零 LLM 公共底座<br/>只读守卫 / lily. trackId / AB锁桶 / GA4 204 / SEO坏图 / 维度diff"]
        RPT["src/report/ 报告站风格生成器<br/>指纹去重 + #qa-report-data JSON + triage-summary"]
        ADAPT["src/installer.mjs + adapters.mjs<br/>受管状态追踪 + lily-sdd 隔离门禁"]
    end

    subgraph SUITES["统一业务自动化代码库（lily-qa-suites）"]
        REG["app-registry.json + playwright.config.ts"]
        S1["suites/main-site/（lily-php-service + lily-site）"]
        S2["suites/admin | auth-platform | ai-service（Profile 骨架）"]
    end

    SK -->|"按需只读 1~2 篇"| REF
    SK -->|"调用 0 Token 脚本"| CLI
    CLI --> ADAPT
    CLI --> MM
    CLI --> RPT
    CLI -->|"scaffold / impact / sync-kit"| SUITES
    S1 -->|"import 自包含 shared/main-site"| SUITES
    RPT -->|"发布/离线查阅"| HTML["reports.lily-bearing.com 风格报告<br/>+ mindmap.html"]
```

### 1.3 关键决策与 Review 索引

| 决策 | 推荐及理由 | 代价与备选 | 待判断事项/确认状态 | 详情 |
| ---- | ---------- | ---------- | ------------------- | ---- |
| 运行时语言与依赖策略 | `lily/` 核心层采用 **纯 Node.js 22+ ESM（零三方运行时依赖）**，与 `lily-sdd` 一致；测试用内置 `node --test` | 本机无 `bun` 也可直接运行与验收；若用 TS/Bun 则强依赖团队安装 Bun 并编译 | 已确认（基于本机环境核验 `node v24.18.0` / 无 `bun`） | 2.3.1 |
| 思维导图 PNG 零浏览器栅格化 | 内置多后端自动探测链：`@resvg/resvg-js`（若本地 `node_modules` 存在）→ `sharp` → 系统 `rsvg-convert` → macOS `qlmanage`/`sips`；不引入或调用 `agent-tech-diagram` | 本机已验证具备 `/opt/homebrew/bin/rsvg-convert`；极少数无任何栅格化器环境支持 `--no-png` 降级并用离线 `mindmap.html` 一键导出 PNG | 已确认（满足 BR-05 + NFR-03） | 2.3.4 |
| `QASkills.sh` 与 `@playwright/cli` 集成形态 | 剥离 frontmatter 固化为 `lily/references/` 普通 `.md`，永不写入任何 IDE Skill 扫描目录 | 需维护者按需运行 `lily-qa sync-refs` 更新上游；彻底杜绝与 `lily-sdd` 的触发/命名污染 | 已确认（BR-03） | 2.3.3 |
| 宿主隔离与卸载安全模型 | **全局单作用域安装**：9 个 Skill + 运行时仅安装到 `~/.lily-qa/runtime/` 与各 IDE 全局目录，`--project` 只管 `.lily-qa.json`；`state.json` 按 `realpath(parentDir)+skillName` 去重并记录 `owners[]` 引用计数，严格 9 元白名单 + `lstat`/`readlink` + 仅 `unlink` | 杜绝多宿主共享 `.agents/skills` / 父目录软链折叠自冲突及 `lily-sdd` 清理波及 | 已确认（修复 P0-1 / P0-2） | 2.3.1, 2.4 |
| 统一业务用例库 + 夹具自包含 | 默认 `central` 模式（全公司唯一 `lily-qa-suites` 按 `suites/<app>/` 分目录，业务仓放极简 `.lily-qa.json`），`scaffold-suite`（含 `--sync-kit`）将 `lily/src/main-site/*.mjs` 同步落盘至 `lily-qa-suites/shared/main-site/` | 用例库 100% 自包含可独立跑 CI，零跨仓相对路径断链风险 | 已确认（修复 P0-2，BR-07） | 2.3.5 |
| 主站夹具离线可测设计 | 将所有核心规则（只读守卫、trackId 校验、GA4 204 解析、SEO/坏图判定、维度 `schema_hash` 聚类）拆为纯函数核心 + 薄 Playwright Fixture 包装层 | 逻辑层 100% 离线零网络单测覆盖，Playwright 接入层轻量无耦合 | 已确认（AC-06） | 2.3.6 |

## 2. 详细设计方案

### 2.1 核心结构设计

#### 2.1.1 数据结构设计

1. **业务仓配置 `.lily-qa.json`**：
```json
{
  "schemaVersion": 1,
  "app": "main-site",
  "profile": "main-site",
  "suiteMode": "central",
  "suiteRepoPath": "../lily-qa-suites",
  "repoId": "lily-php-service",
  "environments": {
    "dev": "http://127.0.0.1:8080",
    "pre": "https://pre.lily-bearing.com",
    "prod": "https://www.lily-bearing.com"
  },
  "readonlyEnvs": ["prod"],
  "denySpecGlobs": [
    "**/TEST_PLAN*.md",
    "lily-specs/*/test/**",
    "mai-specs/*/test/**"
  ]
}
```
2. **统一用例库应用注册表 `app-registry.json`**：
```json
{
  "schemaVersion": 1,
  "apps": {
    "main-site": {
      "profile": "main-site",
      "suiteDir": "suites/main-site",
      "impactMap": "suites/main-site/qa-impact-map.json",
      "repos": ["lily-php-service", "lily-site"],
      "readonlyEnvs": ["prod"],
      "environments": {
        "prod": "https://www.lily-bearing.com"
      }
    }
  }
}
```
3. **影响面映射 `qa-impact-map.json`**：
```json
{
  "schemaVersion": 1,
  "defaultFallback": ["smoke"],
  "rules": [
    {
      "repo": "lily-php-service",
      "patterns": ["app/controller/Detail.php", "view/**/detail*.html"],
      "suites": ["pdp", "seo-cwv", "tracking"],
      "tags": ["@pdp"]
    }
  ]
}
```
4. **受管状态 `~/.lily-qa/state.json`（按物理路径去重 + 引用计数）**：
```json
{
  "schemaVersion": 2,
  "managedBy": "lily-qa",
  "version": "1.0.0",
  "homeDir": "/Users/.../.lily-qa",
  "tools": ["antigravity", "claudecode", "codex", "dsh"],
  "targets": {
    "/Users/.../.agents/skills/lily-qa-gen": {
      "skillName": "lily-qa-gen",
      "sourcePath": "/Users/.../.lily-qa/skills/lily-qa-gen",
      "mode": "symlink",
      "owners": ["codex", "dsh"]
    }
  }
}
```
5. **7 大通用验证不变量枚举表（Skill 通用化契约真源，修复 P1-3）**：

| 不变量 ID | 名称 | 触发路径/信号关键词 | 按需关联参考文档 |
|---|---|---|---|
| `inv-input-null` | 输入边界与空值契约 | `controller`, `api`, `form`, `search`, `validator`, `param`, `dto` | `qaskills/negative-test-generator.md`, `qaskills/boundary-value-generator.md` |
| `inv-state-race` | 状态生命周期与竞态安全 | `cart`, `checkout`, `auth`, `callback`, `session`, `state`, `modal`, `calculator`, `lead` | `qaskills/state-machine-test-generator.md`, `qaskills/negative-test-generator.md` |
| `inv-sync-integrity` | 跨系统写安全与引用完整性 | `sync`, `import`, `es`, `sitemap`, `oss`, `shopify`, `redirect`, `404`, `301`, `dimension`, `rich` | `qaskills/playwright-api.md`, `main-site-rules.md` |
| `inv-isolation` | 隔离不变量（语种/预览/权限/环境） | `preview`, `lang`, `locale`, `i18n`, `hreflang`, `channel`, `rbac`, `permission`, `amp`, `env` | `qaskills/negative-test-generator.md`, `app-profiles.md` |
| `inv-query-math` | 检索、筛选与分页数学守恒 | `search`, `sr`, `filter`, `facet`, `listing`, `pagination`, `productlist`, `brand` | `qaskills/boundary-value-generator.md`, `qaskills/playwright-e2e.md` |
| `inv-conversion-obs` | 转化闭环与外部可观测性 | `quote`, `hubspot`, `track`, `gtm`, `ga4`, `ab`, `cookie`, `seo`, `preload`, `cwv`, `sse`, `ttft` | `qaskills/playwright-e2e.md`, `main-site-rules.md` |
| `inv-responsive-resilience` | 多端视口与故障韧性 | `css`, `mobile`, `redesign`, `nav`, `header`, `footer`, `retry`, `timeout`, `fallback`, `circuit` | `qaskills/playwright-e2e.md`, `qaskills/flaky-test-doctor.md` |

6. **用例思维导图模型 `qa-mindmap.json`**：
```json
{
  "type": "mindmap",
  "title": "主站详情页改版测试覆盖",
  "subtitle": "lily-php-service · main-site · 2026-12-28",
  "layout": "auto",
  "root": {
    "id": "root",
    "label": "PDP 详情页改版",
    "icon": "target",
    "children": [
      {
        "id": "b1",
        "label": "维度与异常形态",
        "icon": "filter",
        "collapsed": true,
        "children": [
          { "id": "c1", "label": "孤立数字键 dim_orphan_key 降级不报错", "priority": "P0", "status": "done", "icon": "warning" }
        ]
      }
    ]
  }
}
```
6. **报告内嵌 JSON `#qa-report-data` 与紧凑诊断摘要 `triage-summary.json`**：
   - `#qa-report-data`：包含 `meta`（app/env/branch/commit/generatedAt/zeroLlm）、`summary`（total/passed/failed/skipped/rawFailureCount/uniqueFingerprintCount/passRate）、`fingerprints[]`（`fingerprint`、`severity`、`category`、`count`、`title`、`message`、`sampleUrls[]`、`tests[]`、`stackExcerpt`）、`dimensionAudit`（可选，含 `totalCategories`/`newSchemas[]`/`anomalies[]`）、`mindmap`（可选，含相对路径 `html`/`svg`/`png` 与统计）。
   - `triage-summary.json`：仅保留 `meta`、`summary` 及 Top 20 去重指纹卡片（每条 stack 截断至 ≤ 400 字符），供 `/lily-qa-triage` 极低 Token 消费。

#### 2.1.2 数据流设计

1. **安装与隔离校验流**：
   `lily-qa init --tools ...` → 校验目标目录不重叠 `FORBIDDEN_SDD_PATHS` → 同步复制 `lily/{skills,references}` 及 `lily/{bin,src,templates}` 到 `~/.lily-qa/`（运行时位于 `~/.lily-qa/runtime/`）→ 按 `realpath(parentDir) + skillName` 去重并维护 `owners[]`，为每个选中宿主**仅在全局宿主目录**装配 9 元白名单 `lily-qa-*` 条目（`lstat` 检查悬空链接与归属，非受管路径报 `exitCode=2` 拒绝覆盖）→ 若传 `--project <dir>` 则**只写入** `<project>/.lily-qa.json` → 写入 `~/.lily-qa/state.json` → 自动跑内置 `doctor` 隔离校验。
2. **思维导图渲染流**：
   `qa-mindmap.json` → `validateMindmapModel()` → `computeLayout(expandAll=true)` → `renderSvg()` → `inspectSvg()`（0 `<script>` / 0 `<image>` / 0 外部 URL）→ `rasterizeSvgToPng()`（多后端零浏览器）+ `buildOfflineHtml(respectInitialCollapsed=true)` → 原子落盘 `mindmap.svg` / `mindmap.png` / `mindmap.html`。
3. **报告与低 Token 诊断流**：
   Playwright JSON 报告 (+ 可选维度巡检 JSON + 可选 `mindmap.json`) → `dedupeFailuresByFingerprint()` → `classifyFailure()` → 产出 `index.html`（内嵌 `#qa-report-data`）+ `triage-summary.json` (+ 同步渲染 `mindmap.*`) → 本地 `/lily-qa-triage` 只读 `triage-summary.json` 或解析 `#qa-report-data`。

#### 2.1.3 接口设计

**CLI 命令契约（`node lily/bin/lily-qa.mjs <command>`）**：

| 命令 | 关键参数 | 退出码与输出 |
| --- | --- | --- |
| `init` | `--tools <csv\|all>` `--home <dir>` `--project <dir>` `--app <name>` `--profile <p>` `--suite-repo <path>` `--dry-run` | `0` 成功输出 JSON/文本摘要；`2` 发现非受管冲突拒绝覆盖；`1` 参数/IO 错误 |
| `sync` | `--tools <csv>` `--home <dir>` | 按最新 `lily/skills/` 与 `lily/references/` 刷新 `~/.lily-qa` 与受管宿主链接 |
| `status` | `--home <dir>` `--project <dir>` `--json` | 输出已安装宿主、9 个 Skill 状态、参考库版本与隔离健康状态 |
| `doctor` | `--home <dir>` `--project <dir>` `--json` | 执行 6 项硬隔离与低 Token 预算体检，任一红线失败返回非 `0` |
| `uninstall` | `--home <dir>` `--yes` | 仅移除 `state.json` 登记且属于 9 元精确集合 `MANAGED_SKILL_NAMES` 的受管条目（引用计数归零时 `unlink`）及 `~/.lily-qa` |
| `scaffold-suite` | `--out <dir>` `--app <name>` `--profile <main-site\|admin\|auth-platform\|ai-service>` `--repos <csv>` `--sync-kit` | 创建或增量追加统一业务用例库 `app-registry.json` 与 `suites/<app>/`，并将 `lily/src/main-site/*.mjs` 同步落盘至 `shared/main-site/`（含版本元数据）使套件仓 100% 自包含 |
| `impact` | `--suite-repo <dir>` `--app <name>` `--repo <repoId>` `--files <csv>` / `--git-diff <base>` `--tier <auto\|tier0\|simple\|complex>` `--json` | 返回 `{ matchedSuites, tags, unmappedFiles, fallbackTriggered, recommendedTier, tierReasons, suggestedInvariants }` |
| `mindmap` | `<input.json>` `--out <dir>` `--layout <auto\|four-way\|balanced\|tree-right\|top-down>` `--no-png` | 在 `<dir>` 输出 `mindmap.svg`、`mindmap.png`（除非 `--no-png`）、`mindmap.html` |
| `report` | `--input <pw-json>` `--out <dir>` `--app <name>` `--env <env>` `--branch <b >` `--commit <sha>` `--dimensions <json>` `--mindmap <json>` | 输出 `index.html`、`triage-summary.json`（及可选 `mindmap.*`） |
| `sync-refs` | `--check` / `--apply` | 维护者离线检查或拉取 `QASkills.sh` 精选 6 篇并强制剥离 frontmatter、更新 `UPSTREAM.json` |

### 2.2 配置变更

| 配置项 | 当前用途与来源 | 默认值/缺失行为 | 生效时机 |
| ------ | -------------- | --------------- | -------- |
| `package.json` → `bin["lily-qa"]` | 暴露 `./lily/bin/lily-qa.mjs` 命令入口 | `./lily/bin/lily-qa.mjs` | 本地执行或 npm link 后立即生效 |
| `package.json` → `scripts["lily:test"]` | 运行 `lily/` 全部自动化单测与集成测试 | `node --test lily/test/*.test.mjs` | 执行 `npm run lily:test` 时生效 |
| `LILY_QA_HOME`（环境变量，可选） | 覆盖默认 `~/.lily-qa` 主目录（测试沙箱与 CI 隔离） | `path.join(os.homedir(), '.lily-qa')` | CLI 启动时读取 |
| `.lily-qa.json`（业务仓根目录） | 声明业务仓映射的 `app`、`profile`、`suiteMode`、`denySpecGlobs` | 缺失时 `status` 提示尚未接入，不自动写入 | `/lily-qa-init` 或 `lily-qa init --project` 后生效 |

### 2.3 分模块详细设计

#### 2.3.1 多 IDE 分发与四重隔离模块（`lily/src/adapters.mjs`, `constants.mjs`, `installer.mjs`）

- 对齐 `lily-sdd/src/tool-adapters.mjs` 的 9 种宿主全局路径映射（`antigravity`, `claudecode`, `codex`, `cursor`, `copilot`, `mcode`, `qoder`, `qodercn`, `dsh`），但严格限定：**9 个 Skill 仅全局安装**，`--project <dir>` 只写 `<project>/.lily-qa.json`，零侵入业务仓 IDE 目录（彻底避免与 `lily-sdd` 项目级 `cleanupDirectories` 冲突）。
- **硬隔离保护函数 `assertSafeSkillTarget(targetPath, skillName)` + `realpath` 引用计数**：
  - 严格限定 `MANAGED_SKILL_NAMES` 9 元精确白名单（防止误碰用户自定义 `lily-qa-custom`），拒绝任何路径落入 `.lily-sdd`、`lily-specs`、`mai-specs`。
  - 对每个宿主目标父目录求 `realpath`（父目录尚不存在则对最近已存在祖先求 `realpath` 再拼接），以物理目标路径为 Key 合并 `owners[]`（解决 `codex`/`dsh` 共享 `~/.agents/skills` 及 `~/.claude/skills -> ~/.agents/skills` 软链折叠自冲突）。
  - 冲突检查必须使用 `fs.lstat`（正确识别悬空软链）；仅当目标为指向本 `homeDir/skills/<name>` 的软链或已在 `state.json` 登记受管时允许刷新/移除；移除仅用 `fs.unlink`（若为托管副本目录则校验归属后再删），绝不删父目录；非受管路径直接返回 `exitCode=2`。
- **`doctor` 体检门禁**：
  1. 校验 9 个 `lily-qa-*` Skill 均带 `disable-model-invocation: true`、≤ 120 行、≤ 5 KB、无 `gstack-skill-load`、均含盲测红线（禁读 `TEST_PLAN*.md`）；
  2. 只读扫描宿主目录，若检测到上游 `./setup` 残留的 `office-hours`/`autoplan`/`plan-*-review`/`review`/`ship` 发出明确告警（不自动删用户文件）；
  3. 校验 `references/` 无任何 `SKILL.md` 文件且无 YAML frontmatter；
  4. 校验宿主目录零 QASkills / `@playwright/cli` 注册项；
  5. 校验全部 Skill 与 `lily/` 代码零引用 `agent-tech-diagram`；
  6. 若存在 `.lily-qa.json`，校验 `denySpecGlobs` 包含 `**/TEST_PLAN*.md`。
- **盲测信任边界说明**：Phase 1 通过 CLI 硬过滤（`impact.mjs` 强制剔除 `denySpecGlobs`）+ 全量 9 个 Skill 显式红线 + `doctor` 体检守住盲测边界，不修改 `.claude/settings.json` 注入 `PreToolUse` Hook，避免与 `lily-sdd` 发生配置竞争。

#### 2.3.2 9 个低 Token 手动 Skill（`lily/skills/lily-qa*/SKILL.md`）

- 全部采用统一极简结构（约 45~90 行，远低于 120 行上限）：
  - YAML frontmatter：`name`、`description`、`disable-model-invocation: true`；
  - 3 条顶部铁律（盲测禁读 `TEST_PLAN*.md`、低 Token 懒加载、不修改 `lily-sdd`）；
  - 精确执行步骤（优先调用 `node "${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs" <subcommand>` 确定性脚本，再按需读 1~2 篇 `${LILY_QA_HOME:-$HOME/.lily-qa}/references/*.md`）。
  - `lily-qa-patrol` 与 `lily-qa-audit` 在 Phase 1 保持 ~40~60 行极薄编排骨架，直接复用 `lily-qa-run` 与 `flaky-test-doctor.md`，不提前堆砌重型独立引擎。
  - `lily-qa-triage`（Healer）在输出根因与提单文案外，可针对跨项目高频通用缺陷输出可选「质量左移建议（Shift-Left Lesson 候选）」供人工审阅后合入 `lily-sdd`，绝不自动写 `lily-sdd` 文件。
- 融合 Playwright Test Agents 三段式与脑图流：
  - `lily-qa-plan`（Planner）：先调 `lily-qa impact` 算影响面 → 用 `@playwright/cli`（或 `gstack browse`）轻探路抓 ARIA 快照 → 按需读 `qaskills/{negative,boundary,state-machine}` → 产出 `qa-mindmap.json` 并调用 `lily-qa mindmap` 渲染三件套。
  - `lily-qa-gen`（Generator）：边用浏览器踩真实页面验证定位器/接口/埋点 → 按需读 `qaskills/{playwright-e2e,playwright-api}` → 写入标准 `.spec.ts` → 刷新 `qa-mindmap.json` 状态为 `done` 并重渲染脑图。
  - `lily-qa-triage`（Healer）：先读去重后的 `triage-summary.json` → 浏览器复现 → 强制先分类定性；`code_bug` / `legacy_data` 严禁修改弱化断言，输出根因与 Meegle/飞书单文案；仅 `legit_ui_change` / `flaky_test` 才提议补丁并复跑验证。

#### 2.3.3 内部参考库与维护同步（`lily/references/`, `lily/src/sync-refs.mjs`）

- 内置 6 篇高密度裁剪后的 `QASkills.sh` 方法论（`playwright-e2e.md`、`playwright-api.md`、`negative-test-generator.md`、`boundary-value-generator.md`、`state-machine-test-generator.md`、`flaky-test-doctor.md`），每篇严格去除 YAML frontmatter 并控制在 50~90 行，兼顾完备性与极低 Token。
- 内置 `playwright-cli.md`（覆盖三层浏览器路由优先级、`@playwright/cli` 快照省 Token 命令、Planner/Generator/Healer 协作协议）、`main-site-rules.md`（压缩版主站 44 大类/35 分支/12 列表/5 富文本/AB 规则速查）、`app-profiles.md`（4 类 Profile 速查）。
- `sync-refs.mjs`：维护者显式调用时拉取指定 QASkills API，采用行首锚定正则 `^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)` 仅剥离文件开头 frontmatter（不误删正文 `---` 分隔线），校验输出不叫 `SKILL.md` 且体积在预算内，计算并写入 `sha256` 到 `UPSTREAM.json`；Phase 1 内置已审定的离线参考库，测试全程零外网。
- `playwright-cli.md` 明确标注：`gstack browse` 仅在本地存在已编译 `browse/dist/browse` 时启用，无 `bun` 环境下自动跳过不报错。

#### 2.3.4 全内置四周发散思维导图引擎（`lily/src/mindmap/`）

完全自包含于 `lily/src/mindmap/`，零外部 Skill 引用：
- `schema.mjs`：校验 `title`、`layout`、`root` 树形结构，规范化 `priority`（`P0/P1/P2`）、`status`（`done/wip/risk/pass/fail`）、`icon`（白名单校验），支持最多 400 节点递归遍历与深度保护。
- `icons.mjs`：内建 24 个高频测试与技术语义 SVG Path 图标（`target`, `shield`, `warning`, `check-circle`, `filter`, `gauge`, `activity`, `git-branch`, `lock`, `code`, `layers`, `zap`, `bug`, `globe`, `image`, `search`, `database`, `cpu`, `sparkles`, `clipboard`, `compass`, `flame`, `clock`, `key`），纯 inline `<path>` 零外链。
- `layout.mjs`：
  - 精确中英文混合宽度测算（CJK 字符按 1.0em、ASCII 窄/宽字符分级系数 + 徽章宽度 + 图标宽度 + 安全余量），支持中文自然断行防止超长单行撑爆画布。
  - `auto` 策略：一级分支 ≥ 4 或（3 分支且总节点 ≥ 18）自动选 `four-way`；≥ 2 分支且总节点 ≥ 9 选 `balanced`；其余选 `tree-right`。
  - `four-way` 四周发散布局（确定性零重叠几何不变量）：根节点居中；按子树节点权重降序优先将最重 2 个分支分给右翼与左翼，其余较轻分支交替分给上翼与下翼；先排左右翼得到合并安全半高 `sideHalfH`，再将上/下翼整体严格偏移至 `|y| >= max(rootH / 2, sideHalfH) + wingGapY`，彻底杜绝上下翼与左右翼四角碰撞（单测强制验证全部渲染节点 AABB 两两零重叠）。
  - 另支持 `balanced`（左右对称双翼）、`tree-right`（经典向右）、`top-down`（向下组织树）。
- `svg.mjs`：
  - 内置跨平台 CJK 字体栈（`"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`）及清爽配色（`#0f2942` 深蓝中心 + 多色分支轨道 + `P0` 红 / `P1` 橙 / `P2` 蓝徽章），连线采用平滑三次贝塞尔曲线。
  - 强制输出全展开静态矢量图，并通过精准安全门禁 `inspectSvgSafety()` 断言：零 `<script>`、零 `<foreignObject>`、零 `<image>`、零 `<iframe>`、零 `on*=` 内联事件、零 `javascript:`、零指向 `http:`/`https:`/`//` 的外部 `href`/`xlink:href`/`src`/`url(...)` 属性（合法白名单放行根 `<svg xmlns="http://www.w3.org/2000/svg">` 与节点纯文本内容中的 URL）。
- `raster.mjs`：
  - 零浏览器多后端 PNG 转换器：按序探测可选本地 `@resvg/resvg-js` → 动态导入可选 `sharp` → 系统 `rsvg-convert` → macOS 桌面兜底 `qlmanage`+`sips`，成功即校验 PNG 8 字节魔数与 IHDR 宽高 > 0；均不可用时给出清晰安装指引并支持 `--no-png` 降级。
- `html.mjs`：
  - 生成单文件 100% 离线 `mindmap.html`：复用与 `layout.mjs` / `svg.mjs` 同源的纯函数排版与矢量生成算法（零漂移），内嵌 JSON 严格转义 `<` → `\u003c`，默认尊重 JSON 初始 `collapsed` 状态；
  - 交互能力：点击节点 `−`/`+N` 展开收起、4 种布局实时切换、关键词搜索（命中高亮并自动展开折叠祖先，无命中提示）、缩放平移/适应画布、快捷键（`E`/`1`/`2`/`3`/`F`/`/`）、前端一键**导出全展开高清 PNG**（构造带显式 `width`/`height`/`xmlns` 且零 `<foreignObject>` 的纯 SVG Blob → Canvas 2x 导出，避免 Canvas 污染）。

#### 2.3.5 统一用例库脚手架与影响面路由（`lily/src/scaffold.mjs`, `impact.mjs`）

- `scaffoldSuite()`：
  - 支持全新创建 `lily-qa-suites` 或向已有用例库增量新增应用（如新增 `--app ops-admin --profile admin`、`--app lily-auth-amp --profile auth-platform`、`--app lily-ai-service --profile ai-service`），不覆盖已存在的用户用例；同时同步落盘 `lily/src/main-site/*.mjs` 到 `shared/main-site/`（含 `KIT_VERSION.json`），支持 `--sync-kit` 幂等更新，确保 `lily-qa-suites` 100% 独立可跑 CI。
  - 自动维护 `app-registry.json` 与 `playwright.config.ts`（`main-site` 单只读项目；`admin`/`auth-platform` 自动生成 `unauth` + `setup (storageState)` + `chromium` 三段式项目结构，复用 `lily-ops` 既有最佳实践）。
  - 为每个应用生成 `suites/<app>/qa-impact-map.json` 与 `suites/<app>/smoke/alive.spec.ts` 存活哨兵。
- `resolveImpact()`：
  - **盲测硬过滤**：在路径解析最前端按 `denySpecGlobs` 过滤 `**/TEST_PLAN*.md`、`lily-specs/*/test/**`、`mai-specs/*/test/**`，仅统计 `redactedSpecCount`，绝不将敏感路径输出给 Agent 或归入 `unmappedFiles`。
  - 接收 `changedFiles[]`（或执行 `git diff --name-only <base>`），结合 `repoId` 匹配 `qa-impact-map.json` glob 规则（支持 `*`、`**`、`?`），去重输出受影响的 `matchedSuites` 与 `tags`；
  - 对未命中任何规则的新业务源码文件记录到 `unmappedFiles[]` 并自动置位 `fallbackTriggered: true` 兜底运行 `smoke`，实现“新增页面/产品线自动感知”；
  - **确定性三档需求判定（`classifyQaTier()`，修复 P1-3）**：
    - `tier0` 严格采用**显式白名单**：仅当全部改动文件均命中 `tier0AllowGlobs`（纯文档 `docs/**`、`*.md` 或 `qa-impact-map.json` 显式标注 `tier: "tier0"` 的离线爬虫/导出目录）时才判 `tier0`；业务 SQL 迁移与未映射代码严禁降级 `tier0`；
    - 命中任一高风险信号（业务源码文件数 > 3、命中 ≥ 2 个套件、含 `unmappedFiles`、路径命中 7 大不变量中的高危关键词如路由/SEO/多语言/搜索/支付/鉴权/预览/埋点/AI 管道）→ `complex`；
    - 其余单点小改 → `simple`，并同步输出命中的 7 大通用不变量 ID（`suggestedInvariants`）与推荐懒加载参考清单。

#### 2.3.6 主站零 LLM 公共测试底座（`lily/src/main-site/`）

- `guard.mjs`：
  - `validateTrackId(value)`：严格校验 `/^(?:lily\.)?(\d{15}[a-z]?)$/` 且前 10 位 Unix 秒时间戳落在合理窗口（`1577836800` ~ `2524608000`），避免被 `Visitor.php` 重写；
  - `createAbProfile({ bucket, trackId, userAgent })`：默认提供 `patrol`（`lily.179326691100000`）、`variantA`（`lily.179326691100001`）、`variantB`（`lily.179326691100002`）、`crawler`（`Googlebot` UA 反向验证爬虫恒走对照组）及去除 `HeadlessChrome` 的标准桌面/移动 UA；
  - `evaluateReadonlyRequest(method, url, allowlist)`：`prod` 默认仅放行 `GET`/`HEAD`/`OPTIONS` 及白名单路径，其余写请求直接返回阻断原因并记录告警。
- `tracking.mjs`：
  - 识别 GA4（`google-analytics.com/g/collect`、`analytics.google.com`）、GTM、Google Ads、Bucketeer `/events` 端点，统一模拟 `204 No Content` 拦截零污染；
  - 解析事件名（`en` / payload）、参数（`ep.*`）、UTM/`gclid` 透传，并提供 `assertTrackingEvents()` 检测漏报、同页短窗重报与 UTM 丢失。
- `seo-media.mjs`：
  - `auditSeoHtml(docMeta, env)`：检查 `prod` 环境是否误带 `noindex`、`canonical` 缺失或指向非生产域、`hreflang` 缺自指/非法语种、缺 `title`/H1；
  - `auditCwvAndMedia({ metrics, images, links })`：检查 LCP/TTFB/CLS 阈值（支持 3 次采样中位数计算）、首屏主图误加 `loading="lazy"`、假 200 坏图（`httpStatus === 200 && naturalWidth === 0`）、404 断图、超大图（> 500 KB）及 4 类 404 分类（死链/下架未跳转/推荐死链/语种错配）。
- `schema-diff.mjs`：
  - `computeDimensionSchemaHash(dimensions)`：对 SKU 维度键集合标准化排序后生成稳定短哈希（`sh_<8hex>`）；
  - `detectDimensionAnomalies(sku)`：识别 6 类异常形态——`dim_orphan_key`（如纯数字脏键 `/^\d{8,}$/` 对应真实案例 `"0029176086533"`）、`dim_empty`、`dim_partial`、`dim_type_mix`、`dim_unit_special`、`dim_extreme`；
  - `diffCategorySchemas(currentCategories, baselineMap)`：与基线快照对比，自动标出新增 `schema_hash`（`status: "NEW"`）与异常 SKU 计数。
- `playwright-fixtures.mjs`：
  - 将上述模块包装成薄 Playwright `attachMainSiteGuards(page, options)` 辅助函数，采用**单一统一路由分发器**规避 Playwright LIFO 优先级冲突：① 优先识别 GA4/GTM/Ads/Bucketeer `/events`（含 `OPTIONS` 预检）并记录事件返回带 CORS 头的 `204`；② 其余请求进入 `prod` 只读守卫（阻断非法写请求并记告警）；③ 放行 `route.continue()`。

#### 2.3.7 报告站风格零 LLM 报告生成器（`lily/src/report/`）

- `fingerprint.mjs`：
  - 对失败断言消息剥离动态变量（UUID、时间戳、本地测试端口、查询参数、具体 SKU 尾号、行号波动）后计算稳定指纹 `fp_<8hex>`，将多条同类失败聚合为一张候选故障卡；
  - 确定性启发式初判写入 `suggestedCategory`（区分于 Healer 终判）：匹配 `dim_orphan_key`/`naturalWidth === 0`/图片或附件断链 `404` → `legacy_data`；普通页面路由 `404` 归为 `code_bug`（防真实路由 Bug 被误归存量脏数据）；匹配 `noindex`/`LCP`/`loading="lazy"` → `seo_perf`；匹配 `Timeout`/`locator resolved to` → `flaky_test`；其余 500/断言失败 → `code_bug`。
- `renderer.mjs`：
  - 复用 `reports.lily-bearing.com` 视觉体系（`#0f2942` 深蓝导航、`#f4f7fb` 底色、`#dc2626` P0、`#d97706` P1、`#059669` PASS），全部 CSS/JS 内联零外链；
  - 严格转义 `</script>` 注入风险，写入 `<script type="application/json" id="qa-report-data">...</script>`；
  - 若传入 `mindmap`，自动在报告目录生成 `mindmap.html` / `mindmap.svg` / `mindmap.png` 并在顶部及卡片区提供直接跳转入口；
  - 同步输出精简 `triage-summary.json` 控制后续 AI 诊断 Token。

### 2.4 供评审的代码设计（for review check）

以下为关键模块的核心接口、不变量与边界决策骨架（设计示意，尚未写入生产源码）：

#### 1) 隔离守卫与受管安装不变量（`lily/src/installer.mjs`）

```js
// 设计示意：核心隔离不变量——仅限精确 9 元白名单 + 禁区校验 + realpath 引用计数 + lstat 归属校验
export const FORBIDDEN_SEGMENTS = ['.lily-sdd', 'lily-specs', 'mai-specs'];
export const MANAGED_SKILL_NAMES = new Set([
  'lily-qa', 'lily-qa-auto', 'lily-qa-init', 'lily-qa-plan', 'lily-qa-gen',
  'lily-qa-run', 'lily-qa-triage', 'lily-qa-patrol', 'lily-qa-audit',
]);

export function assertSafeSkillTarget(targetPath, skillName) {
  if (!MANAGED_SKILL_NAMES.has(skillName)) {
    throw new Error(`ISOLATION_VIOLATION: refusing unmanaged skill "${skillName}"`);
  }
  const normalized = targetPath.replaceAll('\\', '/');
  for (const seg of FORBIDDEN_SEGMENTS) {
    if (normalized.includes(`/${seg}/`) || normalized.endsWith(`/${seg}`)) {
      throw new Error(`ISOLATION_VIOLATION: path touches forbidden SDD area: ${targetPath}`);
    }
  }
}

export function resolvePhysicalTargetKey(parentDir, skillName) {
  // 对最近已存在祖先目录求 realpath 后拼接剩余段与 skillName，消除共享目录与父目录软链折叠自冲突
}

export function checkTargetOwnership(targetPath, expectedSourcePath, managedRecord) {
  // 必须用 fs.lstat：不存在 -> 可创建；存在 -> 必须 isSymbolicLink 且 readlink 指向 expectedSourcePath（或在 managedRecord 登记）
  // 否则抛出 CONFLICT(exitCode=2)，严禁覆写用户或 lily-sdd 的已有文件；卸载软链仅调用 fs.unlink
}
```

#### 2) 思维导图四翼布局与全展开安全门禁（`lily/src/mindmap/layout.mjs`, `svg.mjs`, `raster.mjs`）

```js
// 设计示意：静态 SVG/PNG 始终强制 respectCollapsed=false（全展开）；交互 HTML 才保留节点初始 collapsed
export function resolveLayoutMode(model, requested = 'auto') {
  if (requested !== 'auto') return requested;
  const branches = model.root.children ?? [];
  const total = countNodes(model.root);
  if (branches.length >= 4 || (branches.length === 3 && total >= 18)) return 'four-way';
  if (branches.length >= 2 && total >= 9) return 'balanced';
  return 'tree-right';
}

export function inspectSvgSafety(svg) {
  const violations = [];
  if (/<script[\s>]/i.test(svg)) violations.push('SVG_CONTAINS_SCRIPT');
  if (/<foreignObject[\s>]/i.test(svg)) violations.push('SVG_CONTAINS_FOREIGN_OBJECT');
  if (/<image[\s>]/i.test(svg)) violations.push('SVG_CONTAINS_IMAGE');
  if (/<iframe[\s>]/i.test(svg)) violations.push('SVG_CONTAINS_IFRAME');
  if (/\bon[a-z]+\s*=/i.test(svg)) violations.push('SVG_CONTAINS_INLINE_HANDLER');
  if (/javascript:/i.test(svg)) violations.push('SVG_CONTAINS_JS_URI');
  if (/(?:xlink:)?href\s*=\s*["']\s*(?:https?:|\/\/)/i.test(svg)) violations.push('SVG_EXTERNAL_HREF');
  if (/\bsrc\s*=\s*["']\s*(?:https?:|\/\/)/i.test(svg)) violations.push('SVG_EXTERNAL_SRC');
  if (/url\(\s*["']?\s*(?:https?:|\/\/)/i.test(svg)) violations.push('SVG_EXTERNAL_CSS_URL');
  if (violations.length) throw new Error(`SVG_SAFETY_GATE_FAILED: ${violations.join(',')}`);
}

export async function rasterizeSvgToPng(svg, outPngPath) {
  // 多后端零浏览器探测链（零 agent-tech-diagram 依赖）：
  // 1. 可选本地 @resvg/resvg-js  2. 可选本地 sharp  3. rsvg-convert  4. macOS qlmanage/sips
  // 产出后校验 PNG 8 字节魔数与 IHDR width/height > 0
}
```

#### 3) 主站只读守卫、AB 锁桶与维度 `NEW` 差异检测（`lily/src/main-site/guard.mjs`, `schema-diff.mjs`）

```js
// 设计示意：严格复刻 Visitor.php + AbEvaluator.php 真实规则
export const TRACK_ID_RE = /^(?:lily\.)?(\d{15}[a-z]?)$/;
export const SAFE_READONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function validateTrackId(trackId, { requireInternalPrefix = true } = {}) {
  const m = TRACK_ID_RE.exec(String(trackId ?? ''));
  if (!m) return { valid: false, reason: 'FORMAT_MISMATCH' };
  if (requireInternalPrefix && !trackId.startsWith('lily.')) {
    return { valid: false, reason: 'MISSING_LILY_PREFIX' };
  }
  const ts = Number(m[1].slice(0, 10));
  if (ts < 1577836800 || ts > 2524608000) return { valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' };
  return { valid: true, digits: m[1] };
}

export function diffCategorySchemas(currentList, baselineMap = {}) {
  // 按 categorySlug 比较 schemaHash；baselineMap 存在且不含当前 hash 时标 status='NEW'
  // 同步汇总每类的 dim_orphan_key / dim_empty / dim_partial / dim_type_mix / dim_unit_special / dim_extreme
}
```

**需重点 Review 的问题**：
1. 宿主隔离：当 `codex`/`dsh` 共享 `.agents/skills/`（`source` 模式）且与 `lily-sdd` 共存时，逐目录仅链接 `lily-qa-*` 是否存在清理或目录级冲突隐患？
2. 脑图四翼布局：当 `four-way` 上下翼子树节点数悬殊时，如何避免上下翼卡片与左右翼树发生边界盒重叠？
3. `rsvg-convert` 在不同机器的可用性：当 CI Linux 容器未装 `rsvg-convert` 且未 `npm install` 时，PNG 导出失败的显式提示与 `--no-png` 行为是否清晰可控？

## 3. 风险评估

| 风险与触发条件 | 影响 | 缓解措施 | 验证方式 |
| -------------- | ---- | -------- | -------- |
| 多 IDE 共享 `.agents/skills` 目录，卸载或同步时误删 `lily-sdd` Skill | 破坏研发主流程 | 所有写删操作强制经 `assertSafeSkillTarget()` + `state.json` 归属核对，只认 `lily-qa*` 精确目录，绝不清理父目录 | `isolation-installer.test.mjs` 构造含 `lily-sdd` 的 `.agents/skills` 沙箱跑全生命周期校验 |
| `four-way` 思维导图在多节点（50~150）中文长文案下重叠或截断 | 脑图可读性差 | 实现中英文混合宽度估算 + 按词折行 + 四翼包围盒显式偏移避让（上下翼纵坐标严格位于左右翼或中心安全区之外，四角留足 margin） | `mindmap.test.mjs` 验证节点边界盒两两零重叠 + 实测输出 PNG 人工/脚本检查 |
| 报告内嵌 JSON 含 `</script>` 或特殊字符导致 HTML 脚本语法断裂 | 本地 AI / 浏览器无法解析报告 | 序列化时统一将 `<` 转义为 `\u003c`（兼顾 `</script>` 与 `<!--`），所有展示文本经 `escapeHtml()` 转义 | `report-builder.test.mjs` 注入含 `</script>`/`<img onerror>` 的失败用例消息做负向测试 |
| 上游 `gstack` 后续升级产生合并冲突 | 维护成本上升 | 全部定制代码隔离在 `lily/` 目录，除 `package.json` 2 处声明外不修改任何上游文件 | `git status` / `git diff` 核对变更面 |

## 4. 兼容性考量

| 端与版本/协议组合 | 是否兼容及依据 | breaking change / 旧端行为 | 是否需配套发版与上线顺序 |
| ----------------- | -------------- | -------------------------- | ------------------------ |
| 本机 / 研发机器 Node.js 22+（含 Node 24） | 完全兼容；全核心代码纯 Node ESM，不依赖 `bun` | 无 breaking change；不改动既有 `gstack` CLI 与 `lily-sdd` CLI | 无需配套发版 |
| 9 种 IDE 宿主（Antigravity/Claude/Codex/Cursor/Copilot/MCode/Qoder/QoderCN/DSH） | 兼容；按 `lily-sdd` 已验证宿主目录规范仅注入 `lily-qa-*` 条目 | 无；支持按 `--tools` 按需选择本机已装宿主 | 无需配套发版 |
| `reports.lily-bearing.com` 报告读取（`report.mjs read`） | 完全兼容；沿用 `#qa-report-data` `<script type="application/json">` 与静态目录结构 | 无 | 无需配套发版 |

## 5. 任务分解

| 任务 | 关联模块/决策 | 变更文件（新增/修改/删除） | 前置依赖 | 交付物与验收条件 |
| ---- | ------------- | -------------------------- | -------- | ---------------- |
| T1 | CLI 底座、常量与多 IDE 隔离安装器 | 新增 `lily/bin/lily-qa.mjs`, `lily/src/constants.mjs`, `lily/src/adapters.mjs`, `lily/src/installer.mjs`；修改 `package.json`（仅增 `bin["lily-qa"]` 与 `scripts["lily:test"]`） | 无 | AC-01：多 IDE 全生命周期安装/卸载与 `lily-sdd` 零污染 |
| T2 | 9 个低 Token 手动 Skill + 内部参考库与同步脚本 | 新增 `lily/skills/lily-qa*/SKILL.md`（9 份）、`lily/references/qaskills/*.md`（6 份）、`lily/references/{playwright-cli,main-site-rules,app-profiles}.md`、`lily/references/UPSTREAM.json`、`lily/src/sync-refs.mjs` | T1 | AC-02, AC-03：9 Skill ≤120 行 + 盲测/Healer 红线 + QASkills 零宿主暴露 |
| T3 | 全内置四周发散用例思维导图引擎 | 新增 `lily/src/mindmap/{schema,icons,layout,svg,raster,html,index}.mjs` | T1 | AC-04：零 `agent-tech-diagram` 依赖、零浏览器输出 SVG+PNG+离线交互 HTML |
| T4 | 统一业务用例库脚手架与影响面路由器 | 新增 `lily/src/scaffold.mjs`, `lily/src/impact.mjs`, `lily/templates/main-site-sample.json` | T1 | AC-05：4 类 App Profile 脚手架 + diff 精准路由与 unmapped 告警 |
| T5 | 主站零 LLM 公共测试底座 | 新增 `lily/src/main-site/{guard,tracking,seo-media,schema-diff,playwright-fixtures}.mjs` | T1 | AC-06：只读守卫、AB 锁桶、GA4 204、SEO/坏图、维度 `NEW` 差异全部单测绿 |
| T6 | 报告站风格零 LLM 报告生成器 | 新增 `lily/src/report/{fingerprint,renderer,index}.mjs` | T3, T5 | AC-07：指纹去重、内嵌 JSON、脑图联动、`triage-summary.json` |
| T7 | 全量自动化测试与端到端实测验收 | 新增 `lily/test/{isolation-installer,skills-contract,mindmap,scaffold-impact,main-site-kit,report-builder}.test.mjs` | T1~T6 | `npm run lily:test` 全绿 + CLI 端到端实跑验证 |
