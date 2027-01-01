# PRD：用例仓库全局配置与需求分支/主分支自动合流机制

> Feature：996 | Profile：standard | 状态：draft | 负责人：FengShangjie
> 需求来源：当前会话明确确认的 `lily-qa-suits` 团队协作 Git 生命周期、全局路径记忆、生产跑 `main` 自动合流、冲突解决与单环境隔离需求 | 模板来源：standard（沿用本项目 `lily-specs/998` 标准 PRD 结构）

[返回需求简报](../BRIEF.md)

## 1. 背景与目标（Why）

- **背景/痛点**：
  1. **每次都要手工传用例仓路径**：全公司采用统一的业务自动化用例仓库（`https://github.com/lily-bearing/lily-qa-suits`），但每个研发本机存放路径不同；每次在 `lily-php-service`、`lily-site`、`lily-searcher-service`、`lily-ops` 等业务仓执行 QA 指令都要重复传 `--suite-repo` 或手工 `git pull`。
  2. **未上线需求的用例容易污染 `main`**：研发在测试环境（`test`）和预发环境（`staging`）开发新功能时，如果直接把新用例写在 `lily-qa-suits` 的 `main` 分支上，生产回归就会误跑未上线功能的用例导致假红；而如果完全靠人手工切分支、打需求 Tag、上线前合并，很容易漏合或拿旧分支跑生产。
  3. **多人并发改用例会产生 Git 合并冲突**：当多个需求同时往 `lily-qa-suits` 增补路由清单（`routes.txt`）、影响面映射（`qa-impact-map.json`）、应用注册表（`app-registry.json`）或同一 `.spec.ts` 文件添加用例时，上线前自动合流到 `main` 会触发冲突；若粗暴强合（`--ours`/`--theirs`）会悄悄丢用例，若不保护 `main` 则可能把带冲突标记的代码跑进生产。
  4. **单环境独立执行尚未完全打通**：当前 `lily-qa-suites` 的 `site-contracts.ts` 仍写死 `env: 'prod'` 与默认主站域名，在 `test` ↔ `staging` ↔ `prod` 独立切换重跑时，需要按环境自动解析域名、切换只读守卫并隔离测试结果与报告目录。
- **目标**：
  1. **全局记住用例库路径 + 自动拉取**：在 `~/.lily-qa/config.json` 持久化 `suiteRepoPath` 与远端地址；首次缺失时主动询问执行人目录位置（支持自动 `git clone`），此后跨所有业务仓自动复用并自动拉取最新远端变更。
  2. **需求分支开发 → 代码上线后自动合流 `main` + 需求 Tag → 生产强制跑 `main`**：用确定性 CLI（`lily-qa config`、`lily-qa suite start / promote / prepare-prod / status`）固化标准 Git 生命周期，绝不把未上线需求分支跑进生产。
  3. **合并冲突安全分治**：纯叠加型配置/清单文件在确认无同 Key 互斥的前提下自动无损并集解决；凡 `.spec.ts`、`qa-mindmap.json` 或同 Key 互斥冲突，立即输出结构化冲突诊断并安全回滚 `main`（或按参数保留现场给 AI/人工确认解决），严禁静默丢用例或带冲突跑生产。
  4. **单环境独立执行隔离**：按 `LILY_QA_ENV=test|staging|prod` 独立选择目标环境域名、守卫策略与产物目录，进哪个环境就只跑哪个环境，各环境互不覆盖。
- **成功指标**：
  - 真实裸仓库 + 双开发者本地克隆集成测试中：`config set-suite-repo` → `suite start --req` → 并发双分支提交 → `suite promote --auto-commit` → `suite prepare-prod --auto-merge` 全链路 100% 通过。
  - 纯叠加型冲突（`routes.txt` / `qa-impact-map.json` / `app-registry.json` 不同 Key 新增）100% 自动并集无损合并；互斥/代码冲突（同 Key 改写或 `.spec.ts` 同行冲突）100% 安全阻断、输出结构化 `MERGE_CONFLICT`（`exitCode = 3`）且 `main` 保持干净。
  - 全部既有 28 项单元测试 + 新增集成测试 100% 绿灯；全部 9 个 Skill 满足 `SKILL_TOKEN_LIMITS` 约束；`verify-spec.mjs` 0 diff。

## 2. 用户与场景（Who / When）

| 用户故事 ID | 目标用户 | 触发场景 | 用户故事：作为…我希望…以便… | 关联需求 |
|---|---|---|---|---|
| US-01 | 业务研发 / 测试执行人 | 首次在任意业务仓运行 `/lily-qa-*` 或 `lily-qa` | 作为执行人，我希望工具首次问我一次用例仓库本地放在哪（没有可自动拉取）并记在全局配置里，以后换任意业务仓都自动识别并拉取最新代码 | FR-01 |
| US-02 | 业务研发 | 某需求进入测试环境（`test`）或预发环境（`staging`）编写/回归用例 | 作为研发，我希望工具自动拉取用例库最新 `main` 并为当前需求建分支 `qa/<需求ID>`（打回测试时自动复用），让我在需求分支上安心跑 `test`/`staging`，不污染 `main` | FR-02, FR-06 |
| US-03 | 业务研发 / 发布负责人 | 业务代码上线完成，准备执行生产回归 | 作为发布人，我希望跑生产用例前工具自动把我的需求分支提交并合并进 `main`、自动打需求 Tag `req/<需求ID>` 并推送，确保生产永远只跑 `main` 分支最新用例 | FR-03, FR-04 |
| US-04 | 多名并行研发 / AI Agent | 两名研发几乎同时上线，合并 `main` 发生 Git 冲突 | 作为团队成员，我希望纯新增路由/映射类冲突能安全无损自动并集解决，而代码/同 Key 语义冲突绝不静默覆盖，清晰列出双方差异由人/AI 解决并通过校验后再跑生产 | FR-05 |

## 3. 总体业务流程

### BF-01：用例仓库需求分支与生产主分支合流生命周期

```mermaid
flowchart LR
    A["首次使用：检查 ~/.lily-qa/config.json"] -->|未配置| B["询问执行人本地目录<br/>(缺失可自动 git clone)<br/>写入全局 config.json"]
    A -->|已配置| C["进入需求开发/提测<br/>lily-qa suite start --req REQ"]
    B --> C
    C --> D["自动 git fetch origin<br/>从最新 origin/main 切出 qa/REQ<br/>(已存在则复用)"]
    D --> E["在 test / staging 单环境独立执行<br/>(仅改 qa/REQ，产物按 env 隔离)"]
    E -->|预发发现问题打回| E
    E -->|业务代码上线完成| F["跑生产前：prepare-prod --auto-merge<br/>自动 commit + fetch + 合并进 main"]
    F --> G{"合并是否有冲突?"}
    G -->|无冲突| H["打 Tag req/REQ + push main & tag"]
    G -->|仅白名单纯叠加冲突| I["语义并集无损自动合并<br/>(routes/impact-map/registry)"]
    I --> H
    G -->|代码/同 Key 互斥冲突| J["安全中止/输出结构化冲突块<br/>阻断跑生产 (exitCode=3)<br/>人工/AI 解决 + verify-spec"]
    J --> H
    H --> K["强制在 main 分支运行 prod 回归<br/>(只读守卫 + 埋点 204 零污染)"]
```

## 4. 功能需求（What）

| 需求编号 | 触发条件 | 输入 | 预期行为 | 输出/结果 | 关联规则 |
|---|---|---|---|---|---|
| FR-01 | `lily-qa config get` / `lily-qa config set-suite-repo [<path>]` 或省略 `--suite-repo` 调用 `impact` / `suite` | 可选 `suiteRepoPath`（省略时默认 `<qaHome>/suites/lily-qa-suits`）、可选 `--url`（默认 `https://github.com/lily-bearing/lily-qa-suits.git`）、可选 `--default-branch`（默认 `main`）、可选 `--clone-if-missing` | 在 `qaHome/config.json` 读写全局配置（与 `state.json` 解耦，`sync` 与 `uninstall` 均不删除 `config.json`）；经 `resolvePhysicalPath` 校验禁止触碰 `FORBIDDEN_SDD_SEGMENTS` 并拒绝非空非 git 目录；未配置时返回 `needsUserPrompt: true` 与 `defaultSuiteRepoPath` 提示询问执行人（可直接确认用默认目录并自动 `git clone`） | 全局配置 JSON；后续 `impact` 与 `suite` 省略 `--suite-repo` 时自动解析全局路径 | BR-01, BR-06 |
| FR-02 | `lily-qa suite start --req <reqId>` | `--req <reqId>`、可选 `--suite-repo`、可选 `--no-fetch` | 严格校验 `<reqId>` 合法性；校验当前工作区（若在其他分支有未提交改动则以 `DIRTY_WORKTREE` 拦截）；有 `origin` 时自动 `git fetch origin --prune`；若 `qa/<reqId>` 已存在（本地或远端）则复用切换，否则基于最新 `origin/main`（无远端时 `main`）新建 `qa/<reqId>` | JSON 返回 `{ ok, action: 'created'|'resumed', branch, baseRef, commit }` | BR-02, BR-06 |
| FR-03 | `lily-qa suite promote [--req <reqId> | --branch <bName>]` | `--req` 或 `--branch`（默认取当前 `qa/*` 分支）、可选 `--auto-commit`、`--no-push`、`--delete-branch`、`--keep-conflict` | 若需求分支有未提交改动且带 `--auto-commit` 则自动提交，否则报错 `DIRTY_WORKTREE`；`git fetch origin` → 切回 `main` 并 `merge --ff-only origin/main`（若本地 `main` 分叉则报 `MAIN_DIVERGED` 绝不强推）→ 执行 `git merge --no-ff qa/<reqId>` → 合并成功后创建带注释的 Tag `req/<reqId>`（若已指向旧提交则递增 `req/<reqId>-r2` 不覆写历史）→ 除非 `--no-push` 推送 `main` 与 Tag | JSON 返回 `{ ok, promoted, branch: 'main', sourceBranch, tag, autoResolvedFiles, pushed, commit }` | BR-03, BR-04, BR-06 |
| FR-04 | `lily-qa suite prepare-prod` | 可选 `--req <reqId>`、`--auto-merge`、`--auto-commit`、`--no-push`、`--keep-conflict`、`--no-fetch` | 生产前门禁：① 当前已在 `main` 且工作区干净 → `fetch + pull --ff-only origin/main` 放行；② 当前在 `main` 但有未提交修改 → 阻断 `DIRTY_MAIN_WORKTREE`；③ 当前在 `qa/*` 分支（或指定 `--req`）且带 `--auto-merge` → 自动调用 FR-03 合入 `main` + 打 Tag + 推送后放行；④ 当前不在 `main` 且未传 `--auto-merge` → 阻断 `PROD_REQUIRES_MAIN_BRANCH` | `ok: true, readyForProd: true, branch: 'main'` 或非零退出码阻断 | BR-03, BR-05 |
| FR-05 | `suite promote` / `prepare-prod --auto-merge` 触发 Git 合并冲突 | 冲突文件清单（`git diff --name-only --diff-filter=U`） | 按文件类别分治：① 仅白名单纯叠加文件（`routes.txt`、`qa-impact-map.json`、`app-registry.json`）且三方合并无同 Key 互斥变更时，自动执行语义并集无损解决并 `git add + commit`；② 任一文件为 `.spec.ts`、`qa-mindmap.json`、非白名单文件或存在同 Key 互斥变更时，提取冲突块摘要（`hunks`），默认执行 `git merge --abort` 并切回源分支保护 `main`（传 `--keep-conflict` 则保留现场供人工/AI 解决），返回 `MERGE_CONFLICT`（`exitCode = 3`） | 零丢用例、零静默覆盖、`main` 绝不残留冲突标记 | BR-04 |
| FR-06 | 通过 Skill（`/lily-qa-run` / `/lily-qa-auto`）或 CLI `lily-qa suite run` 在本地执行唯一用例库 | `--app <app>`、`--env test\|staging\|prod`、可选 `--mode smoke\|core\|focus\|form\|full`、`--req <reqId>`、`--auto-merge`、`--base-url <url>` | 由 `lily-qa` CLI + Skill 统一编排本地执行全流程：① 从全局 `~/.lily-qa/config.json` 解析唯一用例库；② `test`/`staging` 带 `--req` 时自动 `suite start`，`prod` 强制 `prepare-prod`（支持 `--auto-merge`）；③ 自动读 `app-registry.json` 环境域名与只读策略、隔离结果/录屏/报告目录（`playwright-results-<env>.json`、`test-results-<env>`、`report-<env>`）；④ 本地运行 Playwright 并在 `lily-qa-suites` 的 `site-contracts.ts` 读取 `LILY_QA_ENV`（仅 `prod` 拦写，非 `prod` 仍屏蔽第三方打点） | 所有运行方式收敛在 `lily-qa` Skill 与 CLI 中，本地一键按环境独立执行 | BR-05 |
| FR-07 | 更新 `lily-qa`、`lily-qa-init`、`lily-qa-auto`、`lily-qa-run` Skill 并同步运行时 | 现有 Skill 文件 | 在严格满足 `SKILL_TOKEN_LIMITS`（≤ 120 行、≤ 5 KB）前提下，将「唯一全局用例库首次询问并持久化（默认 `<qaHome>/suites/lily-qa-suits`）」「需求分支 `suite start`」「上线自动合流 `prepare-prod --auto-merge` 与冲突分治」「本地统一执行入口 `suite run`」及 `lily-cli` 运行时自动发现全部固化进 Skill，并执行 `lily-qa sync` 同步全局 IDE | 9 个 Skill 全部 ≤ 120 行、≤ 5 KB；`skills-contract.test.mjs` 与全部单测全绿 | BR-06 |
| FR-08 | 通过 `lily-cli skills install` 无感安装全套 `lily-qa*` Skills（`lily-qa pack-lily-cli` + GitHub Actions） | `--out <dir>`、可选 `--version <semver>` | 提供 `lily-qa pack-lily-cli --out <dir>`（及 `npm run lily:pack-skills`）：导出全部 9 个 `lily-qa*` Skill 为符合 `lily-skills` OSS Registry 规范的零软链目录，其中主入口 `lily-qa/` 自包含嵌入 `runtime/` 与 `references/`（同事安装后无需 clone `lily-qa` 仓库即可运行全部命令），并配置 `.github/workflows/publish-lily-cli-skills.yml` 支持合入 `main` 后发布到公司 OSS `lily-bearing-skills` | 零软链自包含 Skills 打包目录 + CI 自动发布工作流 + 兼容 `lily-cli` 与 `lily-qa sync` 双运行时自动发现 | BR-06 |
| FR-09 | 防忘推与防忘合巡检（`lily-qa suite save` + `lily-qa suite reconcile` + 定时任务扫描） | `suite start` 可绑定 `--source-repo <owner/repo>`、`--source-branch <branch>`（自动探测当前业务仓）；`reconcile` 扫描全部未合并 `origin/qa/*` 分支 | ① **防忘推**：`suite start` 写入独立防冲突元数据 `.qa-branches/<reqId>.json`（记关联业务仓与开发分支），提供 `suite save` 在 `test`/`staging` 验收后把改动安全 `commit + push` 到隔离的 `origin/qa/<reqId>`（绝不碰 `main`）；② **防忘合**：`lily-qa suite reconcile`（可供 GitHub Actions 定时任务与 `prepare-prod` 每次触发调用）扫描所有未合并的 `qa/*` 分支，核查其关联业务分支/PR 是否已合入业务仓 `main`（支持本地业务仓或 GitHub API/CLI 探测，测试支持注入探测函数）：已合入则自动调用 `promote` 合入 `lily-qa-suits/main`、清理 `.qa-branches/<reqId>.json` 并打 Tag；有互斥冲突则安全跳过并上报冲突清单；未合入业务仓 `main` 的分支保持原状不动 | 业务代码已上线但开发者忘合用例分支时，定时任务或跑生产前自动补合 `main`；未上线分支零误合 | BR-03, BR-04 |

## 5. 业务规则与约束（Rules）

| 规则 ID | 约束内容 | 关联需求 |
|---|---|---|
| BR-01 | **全局配置与安装态分离**：用户用例仓路径存于 `qaHome/config.json`，与 `state.json` 隔离；`lily-qa sync` 不得覆盖或清空用户已记录的 `suiteRepoPath` | FR-01 |
| BR-02 | **严格禁止 Shell 拼接注入**：所有 `git` 命令一律通过 `execFileSync('git', args)` 数组传参执行；`<reqId>` 必须匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/` | FR-02, FR-03 |
| BR-03 | **生产唯一真理分支**：`prod` 环境只允许执行 `main` 分支且工作区干净的用例；任何未合入 `main` 的需求分支严禁直接用于生产回归 | FR-03, FR-04 |
| BR-04 | **冲突绝不静默丢用例**：严禁使用 `git checkout --ours` / `--theirs` 盲目丢弃任意一方变更；语义自动合仅限白名单且必须做三方基线（base vs ours vs theirs）同 Key 互斥检查，发现互斥立刻升级为 `MERGE_CONFLICT` 交人工/AI 裁决 | FR-05 |
| BR-05 | **单环境独立不串联**：进测试环境只跑测试环境，进预发只跑预发，进生产只跑生产；不自动跨环境串联执行 | FR-04, FR-06 |
| BR-06 | **零外部依赖 & 零规则堆叠**：`lily/src/suite-git.mjs` 仅使用 Node 内置模块；`lily/src/verify-spec.mjs` 保持 0 diff；全部既有单测 100% 保持兼容 | FR-01~FR-07 |

## 6. 范围与边界（Scope）

- **包含**：
  - `lily/src/suite-git.mjs`（全局配置读写、路径自动发现、需求分支启动、上线自动合并+打 Tag、三方冲突安全分治、生产主分支门禁）
  - `lily/bin/lily-qa.mjs`（新增 `config` 与 `suite` 子命令；`impact` 支持自动回退读取全局 `suiteRepoPath`）
  - `lily/src/constants.mjs`（默认远端地址、退出码常量）
  - `lily/skills/lily-qa-{init,auto,run}/SKILL.md`（更新指引且严守 Token 预算）
  - `lily/test/suite-git.test.mjs`（真实裸仓库 + 双开发者并发合并 + 冲突正反例完整集成测试）
  - `lily-qa-suites` 侧单环境隔离接线（`site-contracts.ts`、`playwright.config.ts`、`package.json`）及本机全局 `~/.lily-qa/config.json` 初始化
- **不包含**：
  - 不在本次 Feature 中自动编写 `ops.lilybearing.com` 的全量业务用例（待本机制落地后用新需求分支流程执行）
  - 不改动任何业务代码仓库（`lily-searcher-service`、`lily-ops`、`lily-php-service`、`lily-site`）
  - 不执行远端强推（`git push --force`）

## 7. 验收标准（Acceptance Criteria）

| AC 编号 | 验收维度 | 可判定验收条件（全部需实测通过） | 关联需求 |
|---|---|---|---|
| **AC-01** | 全局配置持久化与自动回退 | 在隔离 `--qa-home` 沙箱中：① 未配置时 `config get` 返回 `configured: false, needsUserPrompt: true`，`suite status` 返回 `SUITE_REPO_NOT_CONFIGURED`；② `config set-suite-repo <dir>` 写入 `config.json` 且再次运行 `lily-qa sync` 后配置不被破坏；③ `--clone-if-missing` 能从本地裸远端自动克隆到指定目录并记录全局；④ 省略 `--suite-repo` 调用 `lily-qa impact` 自动使用全局配置路径 | FR-01, BR-01 |
| **AC-02** | 需求分支自动拉取与复用 | 在真实裸远端 + 本地克隆测试中：① `suite start --req REQ-101` 自动 `fetch` 最新 `origin/main` 并创建 `qa/REQ-101`；② 再次执行 `suite start --req REQ-101` 复用已有分支；③ 在其他分支有未提交改动时拒绝切换并返回 `DIRTY_WORKTREE`；④ 非法 `reqId`（含空格/`..`/`;`）直接报错拒绝 | FR-02, BR-02 |
| **AC-03** | 上线自动合流 `main` + 需求 Tag | 在双开发者并发场景中：① 开发者 A 在 `qa/REQ-101` 修改文件后运行 `suite promote --auto-commit`，自动提交并 `--no-ff` 合入 `main`、打带注释 Tag `req/REQ-101` 并推至裸远端；② 同一需求二次修复再 promote 时不覆盖旧 Tag，自动递增为 `req/REQ-101-r2`；③ 本地 `main` 与 `origin/main` 分叉时安全报错 `MAIN_DIVERGED` 绝不强推 | FR-03, BR-03 |
| **AC-04** | 生产强制 `main` 分支门禁 | ① 在 `qa/REQ-202` 未传 `--auto-merge` 调用 `suite prepare-prod` → 阻断并报 `PROD_REQUIRES_MAIN_BRANCH`；② 传 `--auto-merge --auto-commit` → 自动合流 `main` + 打 Tag + 推送并返回 `readyForProd: true, branch: 'main'`；③ 在 `main` 上有未提交改动调用 `prepare-prod` → 阻断并报 `DIRTY_MAIN_WORKTREE`；④ 在干净 `main` 上调用 `prepare-prod` → 自动 `ff-only` 拉取远端最新 `main` 并放行 | FR-04, BR-03 |
| **AC-05** | 合并冲突安全分治（自动并集 vs 阻断保护） | 在双开发者并发修改同一文件的真实 Git 冲突测试中：① 两人各自往 `routes.txt` 追加不同路由、往 `qa-impact-map.json` 追加不同规则、往 `app-registry.json` 注册不同应用 → `promote` 自动无损并集解决并保留双方全部条目；② 两人修改 `qa-impact-map.json` 同一规则 Key 的不同值，或修改同一 `.spec.ts` 同行代码 → 返回 `status: 'MERGE_CONFLICT'`（`exitCode = 3`）、附带结构化冲突文件与 hunks，默认自动 `merge --abort` 保持 `main` 100% 干净；③ 传 `--keep-conflict` 时保留冲突现场供人工/AI 解决 | FR-05, BR-04 |
| **AC-06** | 唯一用例库本地统一执行与单环境隔离 | ① `lily-qa suite run --app <app> --env <test\|staging\|prod> --dry-run` 确定性解析全局唯一用例库、`app-registry.json` 环境 URL、按环境隔离的结果/录屏/报告路径及 Playwright 参数（且 `prod` 前强制走 `prepare-prod` 门禁）；② `lily-qa-suites` 的 `site-contracts.ts` 与 `playwright.config.ts` 响应 `LILY_QA_ENV=test\|staging\|prod`（仅 `prod` 开启只读拦写，非 `prod` 仍屏蔽第三方打点），默认 `prod` 向后兼容 | FR-06, BR-05 |
| **AC-07** | Skill 全收敛、零规则堆叠与运行时同步 | `npm run lily:test` 全部通过（0 失败），`git diff lily/src/verify-spec.mjs` 为空，全部 9 个 Skill 通过 Token 预算校验且 `lily-qa` / `lily-qa-init` / `lily-qa-auto` / `lily-qa-run` 完整包含全局配置、本地运行、需求分支、上线自动合流与冲突解决指引；`lily-qa sync` 与 `lily-qa doctor` 全绿，本机 `~/.lily-qa/config.json` 已绑定唯一用例库 | FR-07, BR-06 |
| **AC-08** | `lily-cli` 无感安装打包与双运行时兼容 | ① `lily-qa pack-lily-cli --out <tmp>` 输出 9 个合法 Skill 目录，全部含 `SKILL.md` 及必需 frontmatter、零符号链接、零敏感文件，`lily-qa/runtime/bin/lily-qa.mjs` 可脱离原仓库独立运行 `status` / `config get`；② 所有 Skill 兼容 `lily-cli` 安装路径与 `~/.lily-qa/runtime` 双路径自动发现；③ `.github/workflows/publish-lily-cli-skills.yml` 语法合法并对接公司 `lily-bearing-skills` OSS Registry 规范 | FR-08, BR-06 |
| **AC-09** | 防忘推与定时扫描自动补合（`suite save` + `suite reconcile`） | 在真实双仓库（业务仓裸远端 + 用例仓裸远端）集成测试中：① `suite start --req REQ-301 --source-repo <bizRepo> --source-branch feat/301` 写入 `.qa-branches/REQ-301.json` 并在 `suite save` 后安全推至 `origin/qa/REQ-301`（`main` 不受影响）；② 业务分支 `feat/301` **未**合并进业务仓 `main` 时，`suite reconcile` 跳过 `qa/REQ-301`（不误合）；③ `feat/301` 合并进业务仓 `main` 后，`suite reconcile` 自动检测已合入并自动把 `qa/REQ-301` 合入用例仓 `main`、清理 `.qa-branches/REQ-301.json`、打 Tag `req/REQ-301` 并推送；④ 并发分支若存在代码冲突，`reconcile` 上报冲突项并继续处理其他无冲突分支，不损坏 `main`；⑤ 在 `lily-qa-suits` 中提供定时扫描 GitHub Actions Workflow 模板 | FR-09, BR-03, BR-04 |
