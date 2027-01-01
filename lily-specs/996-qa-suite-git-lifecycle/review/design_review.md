# 架构与技术方案评审报告：Feature 996

> Feature：996（用例仓库全局配置与需求分支/主分支自动合流机制）
> 评审对象：[BRIEF.md](../BRIEF.md) · [spec/PRD.md](../spec/PRD.md) · [design/TECH_DESIGN.md](../design/TECH_DESIGN.md)
> 对照基线：`lily/bin/lily-qa.mjs`、`lily/src/installer.mjs`、`lily/src/impact.mjs`、`lily/src/constants.mjs`、`lily/src/scaffold.mjs`、`lily/src/check-coverage.mjs`、`lily/skills/lily-qa{,-init,-auto,-run}/SKILL.md`、`lily-qa-suites/{app-registry.json,playwright.config.ts,package.json,.gitignore}`、`lily-qa-suites/suites/www.lily-bearing.com/{contracts/site-contracts.ts,qa-impact-map.json,routes.txt,patrol/fp07-08-tools-forms.spec.ts}`
> Round 1 评审结论：**需要修改**（存在 3 项 P0 阻断项、4 项 P1 重要项、3 项 P2 建议/减法项）

---

## 1. 总体结论与依据

**结论：需要修改**（解决 3 项 P0 并明确 P1 契约后复评）。

- **方案亮点（保持现状）**：
  - 零外部依赖、单模块（`lily/src/suite-git.mjs`）承载全局配置与 Git 生命周期、`execFileSync('git', args)` 数组传参防注入、保持 `verify-spec.mjs` 0 diff，完全符合 MVP 思维；
  - 将个人路径 `config.json` 与安装器托管清单 `state.json` 分离、将 `qa-mindmap.json` 排除出自动并集白名单、合并前 `ff-only` 禁止强推等核心取舍合理；
  - `lily-qa-suites/.gitignore` 已忽略 `artifacts/`、`test-results/`、`test-results-*/`、`playwright-report/`、`.auth/`，降低了 `--auto-commit` 误提交测试产物的概率。
- **阻断原因（为何不能直接进入实施）**：
  1. **三方并集算法（`mergeKeyedMap3Way`）与 `app-registry.json` / `qa-impact-map.json` 真实结构不匹配，且未处理 `:1:`/`:2:`/`:3:` 缺失态（`AA`/`UD`/`DU`）与对象键序差异**，会导致 AC-05 无法通过或在异常冲突时崩溃留下 `main` 脏态（P0-1）；
  2. **双人并发上线 `git push` 失败（non-fast-forward）后缺乏本地 `main` 与本地 Tag 回滚语义**，会导致开发者本地陷入 `MAIN_DIVERGED` 死锁与 Tag 编号跳号（P0-2）；
  3. **Git 状态机缺失 `detached HEAD`、`MERGE_HEAD` 残留、无 `origin` 远端、`main` 自我 promote、以及当前就在 `qa/<reqId>` 时的脏工作区复用语义**（P0-3）。

---

## 2. 需求 / 验收 → 设计 → 验证映射核查

| AC | 覆盖状态 | 关键风险 / 缺口 |
|---|---|---|
| AC-01 全局配置与沙箱回退 | ⚠️ 有缺口 | `installer.mjs` 的 `resolveQaHome` 会被宿主机 `LILY_QA_HOME` 穿透，`uninstall` 会误删 `config.json`（P1-1）；`parseArgs` 布尔参数会吞路径（P1-2） |
| AC-02 需求分支拉取与复用 | ⚠️ 有缺口 | 未定义已在 `qa/<reqId>` 有未提交改动时复用、`detached HEAD`、无 `origin`（P0-3） |
| AC-03 上线合流 `main` + Tag | ❌ 阻断 | 并发 `push` 被拒后无回滚致 `MAIN_DIVERGED` 死锁；未要求 `fetch --tags` 致二次返工撞 Tag（P0-2） |
| AC-04 生产强制 `main` 门禁 | ⚠️ 有缺口 | 未定义 `detached HEAD`、`MERGE_HEAD` 残留、无 `origin` 时的确定性行为（P0-3） |
| AC-05 合并冲突安全分治 | ❌ 阻断 | `app-registry.json` 顶层嵌套与 `qa-impact-map.json` 无主键数组未适配；缺 `AA`/`UD`/`DU` 与 canonical JSON 判等（P0-1）；`routes.txt` 含 `#` 注释行（P1-4） |
| AC-06 本地统一执行与单环境隔离 | ⚠️ 有缺口 | 非 `prod` 关拦写会导致 `[FP-08.S01]` 发真实 HubSpot POST 且假红；`playwright.config.ts` 与 `scaffold.mjs` 存在覆写漂移（P1-3）；`T4` 漏映射 AC-06（P1-4） |
| AC-07 Skill 收敛与 Token 预算 | ⚠️ 有缺口 | 变更清单漏掉 `lily/skills/lily-qa/SKILL.md`；`lily-qa-run` 环境名仍为 `dev\|pre\|prod`（P1-4） |

---

## 3. 关键发现与可执行修复建议

### P0（阻断级 — 必须修正后再实施）

#### [P0-1] 三方合并分治算法与真实 JSON Schema 失配，且缺失 stage 缺失态（`AA`/`UD`/`DU`）与异常兜底
- 冲突类型准入：通过 `git status --porcelain -z` 解析 XY 状态码，仅 `UU` 与显式支持的 `AA`（空基线）进入白名单分治；`UD`/`DU`/`DD`/rename 直接升级 `MERGE_CONFLICT`（`exitCode = 3`）。
- 严格白名单路径匹配：仓库根 `app-registry.json`，及 `basename === 'routes.txt'` / `'qa-impact-map.json'`。
- 按文件类型定制三方分治：`app-registry.json` 合并 `apps` 子对象；`qa-impact-map.json` 合并 `defaultFallback`/`tier0AllowGlobs` 集合并集与 `rules` 逻辑主键 `repo|sorted(patterns)`（并检查同文件无重复 key）；采用递归按 key 排序的 `canonicalJson` 判等；先内存全量评估再批量写盘，任一失败全局 `try/catch` 回滚 `merge --abort` + 切回源分支。

#### [P0-2] 并发 `promote` 推远端失败（non-fast-forward）后缺少回滚语义，且 `fetch` 未强制同步远端 Tags
- `promote`/`prepare-prod` 统一使用 `git fetch origin --prune --tags`；
- Tag 分配依次检查 `req/<reqId>`、`-r2`、`-r3`……指向当前 `HEAD` 则幂等复用；
- 合并前记录 `prevMainSha = git rev-parse HEAD`，推送优先 `--atomic`（回退先推 `main` 再推 Tag），一旦 push 失败立即 `git reset --hard <prevMainSha>` + 删除新建本地 Tag + 切回源分支，返回 `PUSH_REJECTED_REMOTE_AHEAD`。

#### [P0-3] Git 状态机缺失 5 类高频异常态契约与子进程安全环境配置
- 用 `git symbolic-ref -q --short HEAD` 拦截 `detached HEAD`（`DETACHED_HEAD`）；
- 检测 `MERGE_HEAD` / `REBASE_HEAD` / `CHERRY_PICK_HEAD` 拦截残留态（`GIT_OPERATION_IN_PROGRESS`）；
- `suite start --req <id>` 已在 `qa/<id>` 时允许脏工作区就地复用（其他分支脏区仍报 `DIRTY_WORKTREE`）；
- 无 `origin` 时基于本地 `defaultBranch`，`promote` 需 `--no-push` 才允许纯本地合流，否则报 `NO_ORIGIN_REMOTE`；显式禁止 `sourceBranch === defaultBranch`；
- 全部 `git` 调用附加 `-c core.quotepath=false` 与 `GIT_TERMINAL_PROMPT=0` / `GIT_EDITOR=true`，使用完整 ref 路径。

### P1（重要 — 须在实施前修正）

- **[P1-1]** 修正 `resolveQaHome` 优先级（`overrideQaHome > 显式 userHome > LILY_QA_HOME > os.homedir()`），`uninstallLilyQa` 仅删托管项保留 `config.json`（空目录才删 `qaHome`）。
- **[P1-2]** `parseArgs` 新增 `BOOLEAN_FLAGS` 集合防吞噬位置参数，统一按 `flags.fetch === false` / `flags.push === false` 判定 `--no-fetch` / `--no-push`。
- **[P1-3]** 保护 `[FP-08.S01]`（显式以 `{ env: 'prod' }` 局部验证守卫，非 `prod` 绝不向 HubSpot 发真实 POST）；将 `playwright.config.ts` 环境隔离同步到 `lily/src/scaffold.mjs`；双注 `LILY_QA_ENV` + `QA_ENV`，缺 env URL 时报 `MISSING_ENV_URL`。
- **[P1-4]** `routes.txt` 分离 `#` 注释行与路由行；补齐 `lily/skills/lily-qa/SKILL.md` 与 `T4 -> AC-06` 映射；4 个 Skill 统一 `test|staging|prod`；明确 `suite run` 实跑 `spawnSync(..., { stdio: 'inherit' })` 透传退出码、`--dry-run` 返回 JSON。

### P2（建议 — 减法与加固）

- **[P2-1]** 已由用户实证 GitHub 远端确为 `https://github.com/lily-bearing/lily-qa-suits.git`（已成功推送 `main`）。
- **[P2-2]** 采纳减法：不往 `lily-qa-suites/package.json` 新增 `test:env:*` 旁路脚本；通用 CLI `--mode` 移除硬编码业务编号 `focus`，保留通用档位 + `--grep`/`--spec`。
- **[P2-3]** `assertSafeSuiteRepoPath` 经 `resolvePhysicalPath` 防 symlink 穿越并拒绝非空非 git 目录；`prepare-prod` 输出 `ahead` 告警。

---

## 6. Round 2 复评结论（Rev 2 + 新增 AC-08 / AC-09）

> 复评对象：`spec/PRD.md`（含 FR-08/FR-09、AC-01 ~ AC-09）· `design/TECH_DESIGN.md`（Rev 2）
> Round 2 评审结论：**有条件通过（Conditional Pass）**

### 6.1 Round 1 缺陷关闭核验

| 编号 | 状态 | 复核依据 |
|---|---|---|
| P0-1 三方合并真实 Schema + `AA`/`UD`/`DU` + `canonicalJson` + 两阶段写盘回滚 | ✅ 已关闭 | `TECH_DESIGN.md` §3.4 已明确 `git status --porcelain -z` 准入、`app-registry.json.apps` 与 `qa-impact-map.json.rules` 逻辑键及内存两阶段评估回滚 |
| P0-2 `fetch --tags` + 并发 `push` 失败回滚本地 `main` 与新建 Tag | ✅ 已关闭 | `TECH_DESIGN.md` §3.3 已明确 `fetch --prune --tags`、`prevMainSha`、原子 push 与失败 `reset --hard` + 删新建 Tag |
| P0-3 5 类 Git 状态机兜底 + 防转义/防挂起 | ✅ 已关闭 | `TECH_DESIGN.md` §1 & §3.3 已覆盖 `DETACHED_HEAD`、`GIT_OPERATION_IN_PROGRESS`、`qa/<id>` 脏区就地复用、`!hasOrigin`、`CANNOT_PROMOTE_DEFAULT_BRANCH`、`quotepath=false` 与 `GIT_TERMINAL_PROMPT=0` |
| P1-1 ~ P1-4 与 P2-1 ~ P2-3 | ✅ 已关闭 | `resolveQaHome`/`uninstallLilyQa`、`BOOLEAN_FLAGS`、`[FP-08.S01]` + `scaffold.mjs`、`routes.txt` 注释分离、`lily-qa/SKILL.md`、`suite run` `stdio: 'inherit'` 及 P2 减法均已落入 Rev 2 |

### 6.2 放行条件（实施与测试必须满足，负责人：FengShangjie）

| 条件编号 | 优先级 | 必须落实的约束 |
|---|---|---|
| **C-01** | P1 | `.qa-branches/<reqId>.json` 同时记录 `sourceBaseCommit` 与 `sourceCommit`；仅当 `sourceCommit && sourceCommit !== sourceBaseCommit && sourceBranch !== 'main' && sourceBranch !== 'master'` 才允许走 `is-ancestor`；严禁把“远端分支不存在/已删除”等同于已合入；GitHub 模式优先 `gh pr list --head <sourceBranch> --state merged` 兼容 Squash/Rebase Merge（Fail-Closed） |
| **C-02** | P1 | `suitePromote` / `reconcile` 支持直接合并 `refs/remotes/origin/qa/<reqId>`；通过 `git merge --no-ff --no-commit` + `git rm -f --ignore-unmatch .qa-branches/<reqId>.json` + `git commit` 在同一 merge commit 内原子清理，保证并发 push 失败一步完整回滚 |
| **C-03** | P1/P2 | `packLilyCliSkills` 白名单拷贝 `runtime/{bin,src,templates}`、`references/` 与 9 个 `SKILL.md`（跳过 `.DS_Store` 与 symlink，测试用 `lstat` 递归断言零 symlink）；补齐 `TECH_DESIGN.md` 对 `AC-09` 与 `reconcile-qa-branches.yml` 的映射 |
