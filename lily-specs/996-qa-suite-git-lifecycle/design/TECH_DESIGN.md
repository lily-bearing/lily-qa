# 技术方案：用例仓库全局配置与需求分支/主分支自动合流机制（Rev 2 — 已吸收 Round 1 架构评审全部 P0/P1/P2）

> Feature：996 | Profile：standard | 需求来源：[spec/PRD.md](../spec/PRD.md)（AC-01 ~ AC-08） | 模板来源：standard（沿用本项目 `lily-specs/997` 标准技术方案结构）

[返回需求简报](../BRIEF.md) · [查看 PRD](../spec/PRD.md) · [查看架构评审](../review/design_review.md)

## 1. 设计目标与 MVP 原则

以最小新增模块（1 个零依赖核心模块 `lily/src/suite-git.mjs` + `lily-cli` 无感打包函数）打通**「`lily-cli` 一键安装 Skill → 全局唯一用例库路径记忆（支持默认目录 `<qaHome>/suites/lily-qa-suits` 自动克隆）→ 需求分支隔离 → 代码上线后自动合流 `main` + 需求 Tag → 三方冲突安全分治 → 生产强制跑 `main` 分支」**全闭环。

**核心约束**：
- **零外部依赖、零 Shell 拼接**：全部 Git 调用使用 `execFileSync('git', ['-c', 'core.quotepath=false', ...args])`，统一注入 `GIT_TERMINAL_PROMPT=0` 与 `GIT_EDITOR=true` 防挂起；分支/Tag 校验一律使用完整 ref（`refs/heads/...`、`refs/remotes/origin/...`、`refs/tags/...`）。
- **零规则堆叠**：`lily/src/verify-spec.mjs` 保持 0 diff。
- **零隐式强推 / 零丢用例**：绝不执行 `git push --force`，绝不在冲突时静默 `--ours`/`--theirs`；并发 `push` 失败自动回滚本地 `main` 与本地新建 Tag，避免 `MAIN_DIVERGED` 死锁。
- **配置与安装态解耦**：全局配置写入 `<qaHome>/config.json`（与 `state.json` 分离）；`resolveQaHome` 优先遵循显式 `overrideQaHome` / 显式 `userHome`（防止宿主机 `LILY_QA_HOME` 穿透测试沙箱）；`uninstallLilyQa` 仅清理托管资产并保留 `config.json`（目录为空时才删 `qaHome`）。

## 2. 整体架构与模块边界

```mermaid
flowchart TB
    LILYCLI["lily-cli skills install<br/>(公司 OSS Registry)"] -.->|无感分发 9 个 Skill + 自包含 runtime| SKILLS["lily/skills/lily-qa*/SKILL.md<br/>≤120行 / ≤5KB"]
    SKILLS -->|自动发现 QA_CLI| CLI["lily/bin/lily-qa.mjs<br/>config / suite / impact / pack-lily-cli"]
    CLI --> CFG["全局配置层 (suite-git.mjs)<br/>~/.lily-qa/config.json<br/>默认仓 ~/.lily-qa/suites/lily-qa-suits"]
    CLI --> GIT["Git 状态机 (suite-git.mjs)<br/>start / promote / prepare-prod / run / status"]
    GIT --> MERGE["三方冲突安全分治器 (suite-git.mjs)<br/>UU/AA 准入 + 两阶段内存评估 + 异常全量回滚"]
    CLI --> IMP["impact.mjs<br/>省略 --suite-repo 时回退读取全局 config.json"]
    CLI --> PACK["packLilyCliSkills (installer.mjs)<br/>零软链导出 9 Skill + 嵌入 runtime/references"]
```

## 3. 核心数据结构、状态机与契约（含 Round 1 P0/P1/P2 全部修正）

### 3.1 全局配置 `<qaHome>/config.json` 与 `resolveQaHome` 修复（P1-1 / P2-3）

- **修正 `resolveQaHome(overrideQaHome, userHome)`（`lily/src/installer.mjs`）**：
  - 优先级：`overrideQaHome` > 显式 `userHome` 派生的 `path.join(path.resolve(userHome), '.lily-qa')` > `process.env.LILY_QA_HOME` > `path.join(os.homedir(), '.lily-qa')`；
  - 彻底杜绝宿主机设置了 `LILY_QA_HOME` 时 `--home <sandbox>` 穿透污染真实 `$HOME`。
- **修正 `uninstallLilyQa`（`lily/src/installer.mjs`）**：
  - 仅删除托管条目（`skills/`、`references/`、`runtime/`、`state.json`）；若 `<qaHome>` 此时已空则连带删除目录，若存在用户 `config.json`（或 `suites/`）则予以保留，与 PRD FR-01 100% 对齐。
- **全局配置 Schema & 默认目录**：
  ```json
  {
    "schemaVersion": 1,
    "suiteRepoPath": "/Users/<user>/.lily-qa/suites/lily-qa-suits",
    "suiteRepoUrl": "https://github.com/lily-bearing/lily-qa-suits.git",
    "defaultBranch": "main",
    "updatedAt": "2026-12-31T09:50:00.000Z"
  }
  ```
  - `config set-suite-repo [<path>]` 省略 `<path>` 时自动使用默认目录 `<qaHome>/suites/lily-qa-suits`；
  - `assertSafeSuiteRepoPath` 先经 `resolvePhysicalPath` 解析 symlink 真实路径，拦截 `FORBIDDEN_SDD_SEGMENTS`；若目标目录已存在但非空且非 `.git` 仓库则直接拒绝（`INVALID_SUITE_REPO_DIR`）；
  - `config get` 严格只读 `<qaHome>/config.json`（不受 `LILY_QA_SUITE_REPO` 环境变量干扰），返回 `defaultSuiteRepoPath`、`needsUserPrompt`、`repoExists`、`isGitRepo`；
  - `resolveSuiteRepoPath` 优先级：`--suite-repo` > `LILY_QA_SUITE_REPO` > `config.json.suiteRepoPath`；缺失抛 `SUITE_REPO_NOT_CONFIGURED`。

### 3.2 CLI 参数解析与命令契约（P1-2 / P1-4 / P2-2）

- **`parseArgs` 布尔标志集合（P1-2）**：声明 `BOOLEAN_FLAGS = new Set(['clone-if-missing', 'auto-commit', 'auto-merge', 'delete-branch', 'keep-conflict', 'dry-run', 'yes', 'json', 'help', 'apply', 'check', 'strict-types', 'omit-local-videos', 'png', 'mp4', 'sync-kit', 'fetch', 'push'])`，布尔开关永不吞噬后续位置参数；`--no-fetch` / `--no-push` 统一按 `flags.fetch === false` / `flags.push === false` 判定。
- **命令清单**：

| 命令 | 核心参数 | 返回 / 退出码 |
|---|---|---|
| `lily-qa config get` | `[--qa-home <dir>] [--home <dir>]` | JSON (`exitCode=0`) |
| `lily-qa config set-suite-repo [<path>]` | `[--url <url>] [--default-branch main] [--clone-if-missing]` | JSON (`exitCode=0/1`) |
| `lily-qa suite status` | `[--suite-repo <dir>]` | JSON (`branch, detached, inProgressOp, clean, hasOrigin, ahead, behind, qaBranches`) |
| `lily-qa suite start` | `--req <reqId> [--suite-repo <dir>] [--no-fetch]` | JSON (`action: 'created'\|'resumed', branch, clean, commit`) |
| `lily-qa suite promote` | `[--req <reqId>] [--branch <name>] [--auto-commit] [--no-push] [--delete-branch] [--keep-conflict]` | JSON (`exitCode=3` 为 `MERGE_CONFLICT`；`1` 为其他阻断) |
| `lily-qa suite prepare-prod` | `[--req <reqId>] [--auto-merge] [--auto-commit] [--no-push] [--keep-conflict] [--no-fetch]` | JSON (`readyForProd: true, branch: 'main', aheadWarning`)；`exitCode=3` 冲突 / `1` 门禁阻断 |
| `lily-qa suite run` | `--app <app> [--env test\|staging\|prod] [--mode smoke\|core\|form\|full\|all] [--project <p>] [--grep <pat>] [--spec <path>] [--req <reqId>] [--auto-merge] [--auto-commit] [--no-push] [--base-url <url>] [--dry-run]` | `--dry-run` 输出执行计划 JSON；实跑使用 `spawnSync(..., { stdio: 'inherit' })` 直接透传 Playwright 退出码（不混写 JSON 到 stdout） |
| `lily-qa pack-lily-cli` | `--out <dir> [--version <ver>]` | 导出 9 个零软链 Skill（`lily-qa/` 自包含嵌入 `runtime/` 与 `references/`）并返回文件数/摘要 JSON |
| `lily-qa suite save` | `[--req <reqId>] [--message <msg>] [--no-push]` | 在当前 `qa/<reqId>` 需求分支上把已完成改动安全提交并推到远端 `origin/qa/<reqId>`（绝不推 `main`，防研发本地忘推） |
| `lily-qa suite reconcile` | `[--suite-repo <dir>] [--source-repo-root <dir>] [--dry-run] [--no-push]` | 扫描全部未合入 `main` 的 `origin/qa/*` 分支，读取 `.qa-branches/<reqId>.json` 核查关联业务仓开发分支是否已合入业务仓 `main`：已合入则自动 `promote` 入 `main` 并打 Tag；未合入则跳过；冲突项安全隔离上报不阻断其他分支 |

> 采纳 P2-2 减法建议：通用 CLI `--mode` 不硬编码主站专属 `FP-03|FP-05|...` 编号（通过 `--grep` / `--spec` 精准筛选），且不向 `lily-qa-suites/package.json` 新增 `test:env:prod` 旁路。

### 3.3 Git 状态机与并发推送回滚（P0-2 / P0-3）

1. **前置健康检查（`assertRepoOperationalState`）**：
   - 检测 `git rev-parse --git-path MERGE_HEAD` / `REBASE_HEAD` / `CHERRY_PICK_HEAD` 任一存在 → 立即抛 `GIT_OPERATION_IN_PROGRESS` 并给清理指引；
   - 使用 `git symbolic-ref -q --short HEAD` 获取当前分支（失败则 `currentBranch = null, detached = true`）；在 `detached HEAD` 下调用 `promote`（未指定 `--req`/`--branch`）或 `prepare-prod` → 立即抛 `DETACHED_HEAD`。
2. **`suite start --req <reqId>` 状态机**：
   - 严格校验 `assertValidReqId(reqId)`（`/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/`，禁 `..`、`.lock`、末尾 `.`）；
   - 目标分支 `targetBranch = qa/<reqId>`；
   - 若 `currentBranch === targetBranch`：即使工作区存在未提交改动也允许就地复用（支持开发者边改用例边反复 `suite run --env test --req <id>`），有 `origin` 且未传 `--no-fetch` 时仍 `git fetch origin --prune --tags`，返回 `{ ok: true, action: 'resumed', branch: targetBranch, clean }`；
   - 若 `currentBranch !== targetBranch` 且工作区脏 → 拒绝切换并抛 `DIRTY_WORKTREE`；
   - 有 `origin` 且未传 `--no-fetch` → `git fetch origin --prune --tags`；
   - 按顺序判断 `refs/heads/qa/<reqId>`（切回）→ `refs/remotes/origin/qa/<reqId>`（建跟踪分支）→ 新建于 `refs/remotes/origin/<defaultBranch>`（无远端时 `refs/heads/<defaultBranch>`）。
3. **`suite promote` 并发推送回滚与 Tag 防覆盖（P0-2）**：
   - 确定 `sourceBranch`；若 `sourceBranch === defaultBranch` → 抛 `CANNOT_PROMOTE_DEFAULT_BRANCH`；
   - 脏区检查：未提交改动仅在 `--auto-commit` 时自动 `git add -A` + `git commit`（依赖 `.gitignore` 排除产物）；否则抛 `DIRTY_WORKTREE`；
   - 检测 `hasOrigin`：有远端时执行 `git fetch origin --prune --tags`；无远端且未传 `--no-push` → 抛 `NO_ORIGIN_REMOTE`；
   - 切到 `defaultBranch`，记录 `prevMainSha = git rev-parse HEAD`；有远端且 `refs/remotes/origin/<defaultBranch>` 存在时执行 `git merge --ff-only refs/remotes/origin/<defaultBranch>`（失败则切回 `sourceBranch` 并抛 `MAIN_DIVERGED`，绝不强推），更新 `prevMainSha = git rev-parse HEAD`；
   - 执行 `git merge --no-ff refs/heads/<sourceBranch> -m "merge(qa): promote <reqId> into <defaultBranch>"`；冲突进入 3.4 三方安全分治；
   - **Tag 幂等与递增**：从 `req/<reqId>`、`req/<reqId>-r2`、`req/<reqId>-r3`... 依次检查 `refs/tags/<cand>`：若已指向当前 `HEAD` 则复用（`tagCreated = false`）；若不存在则 `git tag -a <cand> -m "Promote QA suite for <reqId>"`（`tagCreated = true`）；
   - **原子推送与失败自动回滚**：非 `--no-push` 时执行 `git push --atomic origin refs/heads/<defaultBranch> refs/tags/<tag>`（若底层 git 不支持 `--atomic` 则先推 `main` 成功后再推 Tag）；**若推送失败**：立即执行 `git reset --hard <prevMainSha>`，若 `tagCreated` 执行 `git tag -d <tag>`，再 `git checkout <sourceBranch>`，返回 `PUSH_REJECTED_REMOTE_AHEAD`（开发者可直接重跑 `promote` 零死锁恢复！）。
4. **`suite prepare-prod`**：
   - 若 `currentBranch === defaultBranch`：脏区抛 `DIRTY_MAIN_WORKTREE`；有远端且未 `--no-fetch` 时 `fetch --prune --tags` + `merge --ff-only refs/remotes/origin/<defaultBranch>`（分叉抛 `MAIN_DIVERGED`）；计算 `ahead` 并在 `ahead > 0` 时返回 `aheadWarning`；放行 `{ ok: true, readyForProd: true, branch: defaultBranch, commit }`；
   - 若在 `qa/*`（或指定 `--req`）：带 `--auto-merge` 时调用 `suitePromote` 合流后放行；未带 `--auto-merge` 抛 `PROD_REQUIRES_MAIN_BRANCH`。

### 3.4 三方冲突安全分治算法（P0-1 / P1-4 完整修正，for review check）

```js
// 拟议核心逻辑（lily/src/suite-git.mjs）
// 1. 解析冲突状态码（git status --porcelain -z），仅 UU / AA 允许进入白名单评估
function listUnmergedEntries(repoDir) {
  const raw = git(repoDir, ['status', '--porcelain', '-z']);
  const entries = [];
  for (const rec of raw.split('\0')) {
    if (!rec) continue;
    const xy = rec.slice(0, 2);
    const file = rec.slice(3);
    if (['UU', 'AA', 'DD', 'AU', 'UA', 'DU', 'UD'].includes(xy)) {
      entries.push({ xy, file });
    }
  }
  return entries;
}

// 2. 递归键排序 canonicalJson 判等（消除格式/键序假冲突）
function canonicalize(v) {
  if (Array.isArray(v)) return v.map(canonicalize);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canonicalize(v[k]);
    return out;
  }
  return v;
}
const canonicalJson = (v) => JSON.stringify(canonicalize(v));

// 3. routes.txt 三方并集（P1-4：分离 # 注释头与路由行）
function mergeRouteLines3Way(baseText, oursText, theirsText) {
  const split = (t) => {
    const comments = [];
    const routes = new Set();
    for (const raw of String(t || '').split(/\r?\n/)) {
      const s = raw.trim();
      if (!s) continue;
      if (s.startsWith('#')) comments.push(s);
      else routes.add(s);
    }
    return { comments, routes };
  };
  const b = split(baseText), o = split(oursText), th = split(theirsText);
  // 注释行仅做简单三方判定（同/一方未改取改方，双方互斥取去重拼接保留双方头部）
  const header = canonicalJson(o.comments) === canonicalJson(th.comments)
    ? o.comments
    : canonicalJson(o.comments) === canonicalJson(b.comments)
      ? th.comments
      : canonicalJson(th.comments) === canonicalJson(b.comments)
        ? o.comments
        : [...new Set([...o.comments, ...th.comments])];
  const delO = new Set([...b.routes].filter((x) => !o.routes.has(x)));
  const delT = new Set([...b.routes].filter((x) => !th.routes.has(x)));
  const merged = new Set();
  for (const x of [...o.routes, ...th.routes]) {
    if (!delO.has(x) && !delT.has(x)) merged.add(x);
  }
  return `${[...header, ...[...merged].sort()].join('\n')}\n`;
}

// 4. 白名单判定 + 两阶段内存评估（全部通过才批量写盘；任一失败统一 rollback）
// - 根 app-registry.json：校验顶层 schemaVersion/managedBy 无互斥，对 apps 子对象执行 mergeKeyedMap3Way
// - */qa-impact-map.json：校验 schemaVersion/app 无互斥，defaultFallback & tier0AllowGlobs 执行三方字符串集合并集，
//   rules 按稳定逻辑键 `${r.repo || ''}|${[...(r.patterns || [])].sort().join(',')}` 建 map（单侧重复键直接升级冲突），
//   执行 mergeKeyedMap3Way（同键改-改或改-删立即返回 conflictKeys 升级 MERGE_CONFLICT）
// - */routes.txt：mergeRouteLines3Way
```

- **两阶段原子性**：先在内存中对 `entries` 逐项评估（`JSON.parse` 异常捕获为 `INVALID_JSON` 升级冲突，`UD`/`DU`/`DD` 直接升级冲突）。只有 `unresolved.length === 0` 时才批量写入并 `git add` + `git commit --no-edit`；只要有任一未解决项，抽取冲突 `hunks`，未传 `--keep-conflict` 时执行 `git merge --abort` + 切回 `sourceBranch`，抛出 `MergeConflictError`（`exitCode = 3`）。

### 3.5 `lily-qa-suites` 单环境隔离与 `lily-cli` 打包适配（P1-3 / AC-08）

- **`lily/src/scaffold.mjs` + `lily-qa-suites/playwright.config.ts`**：同步 `const qaEnv = (process.env.LILY_QA_ENV || process.env.QA_ENV || 'prod').toLowerCase()`，当未显式传 `LILY_QA_RESULTS_FILE` / `LILY_QA_OUTPUT_DIR` 且 `qaEnv !== 'prod'` 时默认使用 `artifacts/playwright-results-${qaEnv}.json` 与 `test-results-${qaEnv}`；`prod` 保持既有默认路径。
- **`lily-qa-suites/suites/www.lily-bearing.com/contracts/site-contracts.ts` & `fp07-08-tools-forms.spec.ts`**：
  - `CURRENT_ENV` 读 `LILY_QA_ENV || QA_ENV || 'prod'`，从 `app-registry.json` 解析环境 URL（`QA_BASE_URL` / `LILY_QA_BASE_URL` 优先）；
  - `TRACKING_GUARD_OPTIONS.env = CURRENT_ENV`（仅 `prod` 拦写，非 `prod` 仍屏蔽第三方打点）；
  - `[FP-08.S01]` 显式传入 `{ env: 'prod' }` 覆盖局部守卫配置，确保即使在 `test`/`staging` 执行 `@form` 也绝不向 HubSpot 发出真实 POST！
- **`lily-qa pack-lily-cli --out <dir>`（AC-08）**：
  - 将 9 个 `lily/skills/lily-qa*` 复制到 `<out>/<skill>/`（纯实体文件，零符号链接），在 `<out>/lily-qa/` 下嵌入 `runtime/{bin,src,templates}` 与 `references/`；
  - 4 个核心 Skill（`lily-qa`、`lily-qa-init`、`lily-qa-auto`、`lily-qa-run`）使用统一的 `QA_CLI` 探测顺序：`${LILY_QA_HOME:-$HOME/.lily-qa}/runtime/bin/lily-qa.mjs` → `lily-cli` 客户端安装目录的 `lily-qa/runtime/bin/lily-qa.mjs`（`~/.gemini/config/skills`、`~/.codex/skills`、`~/.agents/skills`）；
  - 新增 `.github/workflows/publish-lily-cli-skills.yml`，在 `push main`（变更 `lily/**`）或 `workflow_dispatch` 时先执行 `node lily/bin/lily-qa.mjs pack-lily-cli --out dist-lily-cli-skills`，再按 `lily-skills` OSS Registry 协议校验打包并增量上传至公司 OSS `lily-bearing-skills`（PR 触发自动 `dry_run` 校验不上传）。

### 3.6 防忘推与定时扫描自动补合（`suite save` + `suite reconcile`，AC-09）

- **单需求独立元数据文件 `.qa-branches/<reqId>.json`（零互冲突）**：
  - `suite start --req <reqId>` 支持传入 `--source-repo <owner/repo或本地名>`、`--source-branch <branch>`、`--source-commit <sha>`（省略时若当前 `cwd` 在业务 Git 仓内，自动探测 `origin` 仓库名、当前分支与 `HEAD` Commit）；
  - 写入 `.qa-branches/<reqId>.json`（每需求独立文件名，不同需求并发绝不冲突）；`promote` 合入 `main` 时自动移除该需求的 `.qa-branches/<reqId>.json`（在 merge commit 或前置清理提交中移出，保持 `main` 干净）。
- **防本地忘推（`lily-qa suite save`）**：
  - 仅允许在 `qa/*` 分支执行（禁止直接用于 `main`）；将未提交改动 `git add -A` + `commit` 并 `git push -u origin <qaBranch>`；推荐在 Skill 中于本地 `test`/`staging` 验证通过后自动执行，确保用例进度及时上云但不影响 `main`。
- **防上线忘合（`lily-qa suite reconcile` + 定时任务扫描）**：
  - `git fetch origin --prune --tags`，枚举所有尚未完全合入 `origin/<defaultBranch>` 的 `origin/qa/*`（及本地 `qa/*`）分支（`git branch -r --no-merged origin/<defaultBranch> 'origin/qa/*'`）；
  - 通过 `git show <branch>:.qa-branches/<reqId>.json` 读取关联业务仓元数据；
  - 判定业务分支是否已合入业务仓 `main`（支持两种零配置后端，按顺序尝试）：
    1. **本地/指定业务仓探测**（`--source-repo-root <parentDir>` 或 `<suiteRepo>/..` 下存在同名目录）：`git -C <bizDir> fetch origin` → 检查 `sourceCommit` 是否为 `origin/main`（或 `origin/master`）的祖先（`git merge-base --is-ancestor`），且若无 `sourceCommit` 则查远端分支是否已合并/删除；
    2. **GitHub CLI / API 探测**（CI 定时任务环境）：`gh api repos/<owner>/<repo>/compare/main...<sourceCommit>`（`status === 'identical' || status === 'behind'`）或 `gh pr list --repo <owner>/<repo> --head <sourceBranch> --state merged`；
    3. 单元测试支持注入确定性 `checkSourceMerged(meta)` 回调，100% 离线验证全部正反例。
  - **执行结果**：
    - `merged === true` → 自动调用 `suitePromote`（含三方冲突安全分治 + 并发 push 回滚 + 打 Tag `req/<reqId>`）；若某分支触发互斥冲突，安全 `merge --abort` 记录到 `conflicts[]` 并继续处理其余无冲突分支；
    - `merged === false` → 记录到 `pending[]`（业务尚未上线，保持不动）；
    - 无元数据文件 → 记录到 `untracked[]`（人工核对）。
  - 同时在 `lily-qa-suites/.github/workflows/reconcile-qa-branches.yml` 提供可开箱即用的 GitHub Actions 定时任务（`cron: "*/30 * * * *"` + `workflow_dispatch`），每次自动扫描并自动补合已上线需求的 QA 分支。

## 4. 变更文件清单

```diff
+ lily/src/suite-git.mjs                         # 全局配置、需求分支 start、并发回滚 promote + Tag、三方冲突安全分治、prepare-prod 与 suite run 本地执行
! lily/src/constants.mjs                         # DEFAULT_SUITE_REPO_URL / DEFAULT_SUITE_BRANCH / EXIT_MERGE_CONFLICT=3 / DEFAULT_SUITE_DIR_NAME
! lily/src/installer.mjs                         # 修正 resolveQaHome 优先级与 uninstallLilyQa 保留 config.json；新增 packLilyCliSkills
! lily/src/scaffold.mjs                          # buildPlaywrightConfig 同步按 LILY_QA_ENV 隔离默认结果/录屏目录
! lily/bin/lily-qa.mjs                           # BOOLEAN_FLAGS 修复；新增 config / suite / pack-lily-cli 命令；impact 回退全局路径；MergeConflictError (exitCode=3)
! lily/skills/lily-qa/SKILL.md                   # 收敛唯一用例库、lily-cli 双运行时探测与全局配置/本地运行入口（≤120行/≤5KB）
! lily/skills/lily-qa-init/SKILL.md              # 首次询问用例库目录（支持默认目录自动 clone）并写入全局 config.json
! lily/skills/lily-qa-auto/SKILL.md              # 需求分支 suite start、上线 prepare-prod --auto-merge 与冲突分治闭环
! lily/skills/lily-qa-run/SKILL.md               # 统一 env=test|staging|prod，固化 suite run 本地执行与 prod 强制 main 门禁
+ .github/workflows/publish-lily-cli-skills.yml  # 对接公司 lily-skills OSS Registry 自动发布，支持 lily-cli skills install
! package.json                                   # 新增 lily:pack-skills 脚本
+ lily/test/suite-git.test.mjs                   # 真实裸远端 + 双开发者并发/推送回滚/三方冲突/状态机/dry-run/pack-lily-cli 全量集成测试
! ../lily-qa-suites/suites/www.lily-bearing.com/contracts/site-contracts.ts  # 接通 LILY_QA_ENV + app-registry.json
! ../lily-qa-suites/suites/www.lily-bearing.com/patrol/fp07-08-tools-forms.spec.ts  # [FP-08.S01] 显式 prod 守卫隔离防 HubSpot 外泄
! ../lily-qa-suites/playwright.config.ts         # 同步按 LILY_QA_ENV 自动隔离默认产物目录
```

## 5. 实施任务与 AC 映射

| 任务 | 变更文件 | 对应 AC |
|---|---|---|
| T1：常量、安装器修复（`resolveQaHome`/`uninstall`/`packLilyCliSkills`）与核心模块 `suite-git.mjs` | `constants.mjs`, `installer.mjs`, `suite-git.mjs` | AC-01 ~ AC-06, AC-08 |
| T2：CLI 接入（`BOOLEAN_FLAGS`、`config`、`suite`、`pack-lily-cli`、`impact` 全局回退） | `lily/bin/lily-qa.mjs`, `package.json` | AC-01 ~ AC-06, AC-08 |
| T3：4 个 Skill 精炼收敛 + GitHub Actions OSS 发布工作流 | `lily/skills/lily-qa{,-init,-auto,-run}/SKILL.md`, `.github/workflows/publish-lily-cli-skills.yml` | AC-07, AC-08 |
| T4：`scaffold.mjs` 与 `lily-qa-suites` 单环境隔离及 `[FP-08.S01]` 防护 | `lily/src/scaffold.mjs`, `../lily-qa-suites/{site-contracts.ts,fp07-08-tools-forms.spec.ts,playwright.config.ts}` | AC-06 |
| T5：真实裸仓库双开发者集成测试与全量验收 | `lily/test/suite-git.test.mjs` + `npm run lily:test` + `lily-qa sync/doctor` + 本机全局配置初始化 | AC-01 ~ AC-08 |
