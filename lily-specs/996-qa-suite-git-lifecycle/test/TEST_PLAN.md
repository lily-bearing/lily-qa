# 业务与集成测试计划 — Feature `996-qa-suite-git-lifecycle`

> Feature：996 | Profile：standard | 有效需求源：[spec/PRD.md](../spec/PRD.md)（AC-01 ~ AC-07） | 技术方案：[design/TECH_DESIGN.md](../design/TECH_DESIGN.md)
> 本次工作：基于 PRD 与技术方案编写独立业务与集成验收测试计划（只规划，不修改 PRD、技术方案或源码，不执行测试、不推进 Phase）。

[返回需求简报](../BRIEF.md) · [查看 PRD](../spec/PRD.md) · [查看技术方案](../design/TECH_DESIGN.md)

## 1. 范围与依据

- **业务目标**：验证 `lily-qa` 全局唯一用例库配置记忆与自动拉取（`~/.lily-qa/config.json`）、需求隔离分支（`qa/<reqId>`）、代码上线自动合流 `main` 并打不可覆盖注释 Tag（`req/<reqId>`）、双开发者并发合并时的三方基线冲突安全分治（白名单纯叠加无损并集 vs 代码/同 Key 互斥安全回滚保护 `main`）、生产强制 `main` 分支门禁、`test / staging / prod` 单环境独立隔离执行，以及 Skill Token 预算与零规则堆叠回归。
- **有效需求来源**：[spec/PRD.md](../spec/PRD.md)（`FR-01` ~ `FR-07`、`BR-01` ~ `BR-06`、`AC-01` ~ `AC-07`）。
- **不在本次验证范围**：不修改业务代码仓库（`lily-php-service`、`lily-site`、`lily-searcher-service`、`lily-ops`），不编写 `ops.lilybearing.com` 全量业务用例，不向真实 GitHub 远端推送或执行 `git push --force`。

## 2. 已有覆盖与开发补测项

项目统一自动化测试入口为 `npm run lily:test`（底层 `node --test lily/test/*.test.mjs`，纯 Node 22+ 本地离线运行、零外部网络、零 LLM）。以下为**已有基线测试**（仅作回归基线引用，不能替代本 Feature 新增行为的当前版本通过证据）：

| 已有测试文件 | 已覆盖基线范围 | 与本 Feature 996 的关系 |
|---|---|---|
| [isolation-installer.test.mjs](../../../lily/test/isolation-installer.test.mjs) | 全局多 IDE 同步、软链折叠、零 `lily-sdd` 污染、`doctor`、`uninstall`、独立 runtime CLI 执行 | 作为安装隔离与 `sync` 回归基线；**缺** `config.json` 与 `state.json` 解耦保活、独立 runtime CLI 执行 `config` / `suite` 子命令验证 |
| [scaffold-impact.test.mjs](../../../lily/test/scaffold-impact.test.mjs) | 4 类 Profile 脚手架生成、`impact` 路由与盲测过滤 | 作为 `impact` 基线；**缺**省略 `--suite-repo` 自动回退读取全局 `config.json` 与 `LILY_QA_SUITE_REPO` 优先级覆盖 |
| [skills-contract.test.mjs](../../../lily/test/skills-contract.test.mjs) | 9 个 Skill Token 预算（≤120 行 / ≤5120 字节）、`disable-model-invocation`、盲测禁读 `TEST_PLAN*.md`、`references/` 零 frontmatter、`UPSTREAM.json` sha256、`verify-spec` 基线 | 直接复跑拦截 Skill 膨胀与合规退化；**缺** `lily-qa` / `lily-qa-{init,auto,run}` 生命周期收敛要点核验 |
| [main-site-kit.test.mjs](../../../lily/test/main-site-kit.test.mjs) | 主站 `attachMainSiteGuards` 只读守卫、AB 锁桶、埋点 204 拦截 | 复用于 `prod` vs `test/staging` 守卫差异基线；**缺** `lily-qa-suites` 侧 `site-contracts.ts` 动态响应 `LILY_QA_ENV` 接线校验 |
| [coverage-and-primitives.test.mjs](../../../lily/test/coverage-and-primitives.test.mjs) / [mindmap.test.mjs](../../../lily/test/mindmap.test.mjs) / [report-builder.test.mjs](../../../lily/test/report-builder.test.mjs) / [responsive-audit.test.mjs](../../../lily/test/responsive-audit.test.mjs) / [security-regressions.test.mjs](../../../lily/test/security-regressions.test.mjs) | 既有核心全量回归测试（含 28+ 项单测） | 纳入 AC-07 全量回归门禁，不重复翻译成业务用例 |

**实施阶段需补齐的开发集成测试项**（按技术方案沉淀在 `lily/test/suite-git.test.mjs`，全部基于真实临时裸仓库运行）：
1. 全局配置读写、原子落盘、`FORBIDDEN_SDD_SEGMENTS` 防线、`--clone-if-missing`、解析优先级与 `impact` 自动回退测试。
2. 真实裸仓库 + 双开发者并发克隆的 `suite start` / `status` / `promote` / `prepare-prod` 全生命周期与异常拦截测试（含 Tag 递增、分叉保护、非法 `reqId` 注入拒绝）。
3. 双开发者真实 Git 合并冲突分治矩阵（`routes.txt` 增删并集、`qa-impact-map.json` 不同 Key 并集与同 Key 改-改/改-删冲突、`app-registry.json` 不同/同应用冲突、`.spec.ts` & `qa-mindmap.json` 冲突、混合冲突原子回滚、`add/add` 冲突、`--keep-conflict` 保留现场与解决复跑）。
4. `suite run --dry-run` 环境解析、档位映射与门禁联动测试，以及 `lily-qa-suites` 侧 `LILY_QA_ENV=test|staging|prod` 隔离验证。

## 3. 真实临时裸仓库（`git init --bare`）自动化验收基座

涉及 Git 生命周期与双开发者并发合并的用例（`TC-02` ~ `TC-12`、`TC-15`）统一采用**零外网、全隔离临时沙箱夹具**在本地自动化验收，严禁污染真实 `$HOME` 或公司远端仓库：

1. **临时目录布局**（`fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-git-'))`）：
   - `<sandbox>/origin.git`：通过 `git init --bare --initial-branch=main <sandbox>/origin.git` 创建真实裸远端；
   - `<sandbox>/dev-a` 与 `<sandbox>/dev-b`：两个独立 `git clone <sandbox>/origin.git` 工作副本（分别配置局部 `user.name`/`user.email`，模拟双开发者并行提交与推送）；
   - `<sandbox>/qa-home-a` 与 `<sandbox>/qa-home-b`：各自独立的 `--qa-home` 沙箱目录（存放隔离 `config.json` 与 `state.json`）；
   - 种子基线提交（`base`）：在 `dev-a` 写入 `routes.txt`、`app-registry.json`、`suites/www.lily-bearing.com/qa-impact-map.json`、`suites/www.lily-bearing.com/qa-mindmap.json` 与 `suites/www.lily-bearing.com/patrol/fp05-pdp.spec.ts` 并 `git push -u origin main`，随后 `dev-b` 拉取同步到同一基线。
2. **命令执行方式**：
   - CLI 用例通过 `execFileSync('node', ['lily/bin/lily-qa.mjs', ...args], { env: cleanEnv })`（移除宿主 `LILY_QA_SUITE_REPO` 干扰并显式传 `--qa-home`）校验真实进程退出码（`0` / `1` / `3`）与 stdout/stderr 结构化 JSON；
   - Git 终态直接通过 `git -C <repo>` 校验分支名、父提交数（`--no-ff`）、`git cat-file -t`（注释 Tag）、`git status --porcelain`（工作区干净）、`.git/MERGE_HEAD` 存在性及裸远端 `refs/heads/main` 与 `refs/tags/req/*` 真实引用。
3. **清理约束**：每个用例结束后在 `finally` 中 `fs.rm(sandbox, { recursive: true, force: true })` 彻底清理。

## 4. 待验业务与集成用例

### 4.1 全局配置持久化与自动回退（AC-01）

#### TC-01：未配置态引导、`config.json` 持久化写入与 `sync` 隔离保活

- 关联需求：[PRD AC-01](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-01、BR-01
- 前提与数据：全新沙箱 `<sandbox>/home` 与 `<sandbox>/qa-home`（不含 `config.json`）；已初始化的本地 Git 用例库 `<sandbox>/dev-a`；未设置环境变量 `LILY_QA_SUITE_REPO`。
- 操作步骤：
  1. 执行 `node lily/bin/lily-qa.mjs config get --qa-home <qaHome>`。
  2. 执行 `node lily/bin/lily-qa.mjs suite status --qa-home <qaHome>`（省略 `--suite-repo`）。
  3. 执行 `node lily/bin/lily-qa.mjs config set-suite-repo <sandbox>/dev-a --qa-home <qaHome>`。
  4. 再次执行 `config get --qa-home <qaHome>`，核对 `<qaHome>/config.json` 内容与无残留 `.tmp` 文件。
  5. 在同一沙箱执行 `node lily/bin/lily-qa.mjs init --tools antigravity --home <sandbox>/home --qa-home <qaHome>`，再执行 `node lily/bin/lily-qa.mjs sync --home <sandbox>/home --qa-home <qaHome>`。
  6. 再次执行 `config get --qa-home <qaHome>`。
- 预期结果：
  1. 步骤 1 退出码 `0`，返回 `ok: true, configured: false, needsUserPrompt: true, repoExists: false, isGitRepo: false`。
  2. 步骤 2 退出码 `1`，错误码包含 `SUITE_REPO_NOT_CONFIGURED`，响应带 `needsUserPrompt: true` 与可执行 `suggestedCommand`。
  3. 步骤 3 退出码 `0`，返回 `ok: true, cloned: false, isGitRepo: true`，`<qaHome>/config.json` 写入 `schemaVersion: 1`、`suiteRepoPath`（规范绝对路径）、`suiteRepoUrl`（默认 `https://github.com/lily-bearing/lily-qa-suits.git`）、`defaultBranch: "main"`、`updatedAt`，且与 `state.json` 文件分离、无 `.tmp` 临时文件残留。
  4. 步骤 4 返回 `configured: true, needsUserPrompt: false, repoExists: true, isGitRepo: true`。
  5. 步骤 5~6 `init` 与 `sync` 成功后，`<qaHome>/config.json` 的 `suiteRepoPath` 及所有配置字段 100% 保持原值，未被 `sync` 清空或覆写。
- 验证方式与证据：Node 集成测试（`lily/test/suite-git.test.mjs`）调用真实 CLI；保留各步退出码、stdout JSON、`config.json` 与 `state.json` 独立存在断言。
- 清理：删除 `<sandbox>`。

#### TC-02：`--clone-if-missing` 裸远端自动克隆、路径解析优先级、`impact` 自动回退与 SDD 隔离防线

- 关联需求：[PRD AC-01](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-01、BR-01、BR-06
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git`（含已初始化的 `app-registry.json` 与 `suites/www.lily-bearing.com/qa-impact-map.json`）；尚不存在的目标目录 `<sandbox>/fresh-clone`；另一有效 Git 用例库 `<sandbox>/override-repo`；含非法段的路径 `<sandbox>/lily-specs/fake-suite`、`<sandbox>/.lily-sdd/suite`、`<sandbox>/mai-specs/suite`。
- 操作步骤：
  1. **缺目录未传 `--clone-if-missing`（负向）**：执行 `config set-suite-repo <sandbox>/fresh-clone --qa-home <qaHome>`。
  2. **自动克隆（正向）**：执行 `config set-suite-repo <sandbox>/fresh-clone --url <sandbox>/origin.git --clone-if-missing --qa-home <qaHome>`。
  3. **`impact` 省略 `--suite-repo` 自动回退**：执行 `node lily/bin/lily-qa.mjs impact --qa-home <qaHome> --app www.lily-bearing.com --repo lily-php-service --files app/index/controller/Detail.php`。
  4. **解析优先级核验**：分别设置 `LILY_QA_SUITE_REPO=<sandbox>/override-repo` 调用 `suite status --qa-home <qaHome>`，以及同时传入 `--suite-repo <sandbox>/fresh-clone` 与 `LILY_QA_SUITE_REPO=<sandbox>/override-repo` 调用 `suite status`。
  5. **SDD 路径隔离防线（负向）**：分别用 `.lily-sdd`、`lily-specs`、`mai-specs` 路径调用 `config set-suite-repo`。
- 预期结果：
  1. 步骤 1 返回非零退出码（`1`），拒绝写入不存在的目录，且不创建 `<sandbox>/fresh-clone`。
  2. 步骤 2 退出码 `0`，成功从裸远端 `git clone` 到 `<sandbox>/fresh-clone`，返回 `cloned: true, isGitRepo: true`，并写入全局 `config.json`。
  3. 步骤 3 退出码 `0`，`impact` 自动从全局 `config.json` 读取 `<sandbox>/fresh-clone` 并正确命中 `Detail.php` 对应套件与档位。
  4. 步骤 4 优先级严格遵循：`--suite-repo`（返回 `fresh-clone`） > `LILY_QA_SUITE_REPO`（返回 `override-repo`） > `config.json`。
  5. 步骤 5 全部 3 个禁用路径均被 `assertSafeSuiteRepoPath` 拒绝（`exitCode = 1`），原 `config.json` 未被篡改。
- 验证方式与证据：真实临时裸仓库（`git init --bare`）+ CLI 自动化测试；保留克隆目录 `.git` 核验、各步 `repoDir` 与退出码。
- 清理：删除 `<sandbox>`。

---

### 4.2 需求分支自动拉取、复用与输入安全（AC-02）

#### TC-03：`suite start` 自动拉取最新 `origin/main` 建分支、本地/远端复用与 `suite status` 观测

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`（均已绑定对应 `--qa-home`）。`dev-b` 先在 `main` 上提交文件 `seed-from-b.txt` 并推送到 `origin/main`，使 `dev-a` 本地 `main` 落后 1 个提交。
- 操作步骤：
  1. 在 `dev-a` 执行 `lily-qa suite start --req REQ-101 --qa-home <qaHomeA>`。
  2. 在 `dev-a` 的 `qa/REQ-101` 上新增文件 `req101.spec.ts` 并本地 `git commit`，随后切回 `main`，再次执行 `lily-qa suite start --req REQ-101 --qa-home <qaHomeA>`。
  3. 在 `dev-b` 预先推送一个远端需求分支 `origin/qa/REQ-102`（本地 `dev-a` 尚无此分支），在 `dev-a` 执行 `lily-qa suite start --req REQ-102 --qa-home <qaHomeA>`。
  4. 执行 `lily-qa suite status --qa-home <qaHomeA>`。
  5. 额外验证离线模式：在一个无 `origin` 的纯本地 Git 仓库（或传 `--no-fetch`）执行 `lily-qa suite start --req REQ-LOCAL --suite-repo <localRepo>`。
- 预期结果：
  1. 步骤 1 退出码 `0`，返回 `{ ok: true, action: 'created', reqId: 'REQ-101', branch: 'qa/REQ-101', baseRef: 'origin/main', commit }`；`dev-a` 工作区已自动 `fetch` 并包含 `seed-from-b.txt`（证明基于最新 `origin/main` 而非陈旧本地 `main`）。
  2. 步骤 2 退出码 `0`，返回 `action: 'resumed', branch: 'qa/REQ-101'`，且 `req101.spec.ts` 完整保留未丢失。
  3. 步骤 3 退出码 `0`，返回 `action: 'resumed', branch: 'qa/REQ-102'`，成功追踪并签出远端 `origin/qa/REQ-102` 内容。
  4. 步骤 4 `suite status` 退出码 `0`，准确返回 `branch: 'qa/REQ-102'`、`defaultBranch: 'main'`、`clean: true`、`dirtyFiles: []`、`hasOrigin: true`、`qaBranches` 包含 `qa/REQ-101` 与 `qa/REQ-102`。
  5. 步骤 5 离线/`--no-fetch` 场景基于本地 `main` 成功创建 `qa/REQ-LOCAL`（`exitCode = 0`）。
- 验证方式与证据：真实裸仓库双克隆自动化测试；校验 `git rev-parse HEAD`、文件存在性与 CLI JSON 输出。
- 清理：删除 `<sandbox>`。

#### TC-04：`suite start` 脏工作区拦截（`DIRTY_WORKTREE`）与非法 `reqId` 注入拒绝（`INVALID_REQ_ID`）

- 关联需求：[PRD AC-02](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-02、BR-02
- 前提与数据：真实临时裸仓库 + `dev-a` 本地克隆，当前处于 `main` 分支（及另一分支 `qa/REQ-OTHER`）。
- 操作步骤：
  1. 在 `dev-a` 的 `main` 分支修改已跟踪文件 `routes.txt`（不提交），执行 `lily-qa suite start --req REQ-101 --qa-home <qaHomeA>`。
  2. 还原 `routes.txt`，改为新增未跟踪文件 `untracked-draft.spec.ts`，切换到 `qa/REQ-OTHER`（或停在 `main`）再执行 `lily-qa suite start --req REQ-101 --qa-home <qaHomeA>`。
  3. 清理工作区后，依次用以下非法 `reqId` 执行 `suite start --req <bad>`：空值 `""`、含空格 `"REQ 101"`、路径穿越 `"../main"` 与 `"REQ..101"`、Shell 注入 `"REQ-1;touch /tmp/pwn"` 与 `"$(whoami)"`、非法 Git ref `"-bad"` / `".hidden"` / `"REQ.lock"` / `"REQ."` / 65 位超长字符 `"R".repeat(65)`。
- 预期结果：
  1. 步骤 1 与步骤 2 均退出码 `1`，返回错误码 `DIRTY_WORKTREE`；分支未被切换，且未提交修改/未跟踪文件完好无损。
  2. 步骤 3 全部 11 组非法 `reqId` 均以退出码 `1` 拒绝并返回 `INVALID_REQ_ID`；无任何新分支被创建，`/tmp/pwn` 不存在（验证零 Shell 拼接注入）。
- 验证方式与证据：真实裸仓库 CLI 自动化测试；逐项断言退出码、错误码、`git branch --list` 与文件系统副作用为零。
- 清理：删除 `<sandbox>`。

---

### 4.3 上线自动合流 `main` + 注释 Tag 幂等递增与分叉保护（AC-03）

#### TC-05：`suite promote` 主链路（`--no-ff` 合流、注释 Tag、`--auto-commit`、`--no-push`、`--delete-branch`）

- 关联需求：[PRD AC-03](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03、BR-03
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`。`dev-a` 通过 `suite start --req REQ-101` 创建分支并新增文件 `suites/www.lily-bearing.com/patrol/req101.spec.ts`（暂不提交）；同时 `dev-b` 在 `main` 上推送了一个无冲突无关提交 `unrelated-b.txt` 到 `origin/main`。
- 操作步骤：
  1. **未提交且不带 `--auto-commit`（负向）**：在 `dev-a` 执行 `lily-qa suite promote --qa-home <qaHomeA>`。
  2. **自动提交并合流推送（正向）**：在 `dev-a` 执行 `lily-qa suite promote --auto-commit --qa-home <qaHomeA>`（不传 `--req`，验证默认推断当前 `qa/REQ-101` 分支）。
  3. 核查本地与裸远端 `<sandbox>/origin.git` 的 `main` 提交图、Tag 类型与工作区状态。
  4. **可选参数边界**：再建 `qa/REQ-104` 提交新文件，执行 `lily-qa suite promote --req REQ-104 --no-push --delete-branch --qa-home <qaHomeA>`。
- 预期结果：
  1. 步骤 1 退出码 `1`，报错 `DIRTY_WORKTREE`，`main` 与裸远端均未变动。
  2. 步骤 2 退出码 `0`，返回 `{ ok: true, promoted: true, sourceBranch: 'qa/REQ-101', targetBranch: 'main', tag: 'req/REQ-101', autoResolvedFiles: [], pushed: true, commit }`。
  3. 步骤 3 验证：① `dev-a` 当前分支为 `main` 且工作区干净；② `git rev-list --parents -n 1 HEAD` 返回 3 个 SHA（证明为双父 `--no-ff` 合并提交，同时包含 `unrelated-b.txt` 与 `req101.spec.ts`）；③ `git cat-file -t req/REQ-101` 为 `tag`（带注释 Tag，非轻量 Tag）；④ 裸远端 `origin.git` 的 `refs/heads/main` 等于本地 `commit` 且存在 `refs/tags/req/REQ-101`。
  4. 步骤 4 退出码 `0`，返回 `pushed: false`，裸远端不含 `req/REQ-104` 且本地已删除已合流的 `qa/REQ-104` 分支。
- 验证方式与证据：真实裸仓库双克隆 CLI 自动化测试；保留 `git rev-list --parents`、`git cat-file -t`、裸远端 `git ls-remote` 与退出码断言。
- 清理：删除 `<sandbox>`。

#### TC-06：同一需求二次/三次返工再 promote 的 Tag 自动递增防覆盖 & 同提交幂等复用

- 关联需求：[PRD AC-03](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03
- 前提与数据：延续 TC-05 状态（`req/REQ-101` 已在本地与裸远端指向合并提交 `C1`）。
- 操作步骤：
  1. **同提交幂等核验**：在 `qa/REQ-101` 无新增提交时，显式执行 `lily-qa suite promote --req REQ-101 --qa-home <qaHomeA>`（验证不破坏既有 `req/REQ-101 -> C1`）。
  2. **二次返工上线**：执行 `suite start --req REQ-101` 复用分支，新增修改并提交，再执行 `lily-qa suite promote --auto-commit --qa-home <qaHomeA>`。
  3. **三次返工上线**：再次复用 `qa/REQ-101` 提交新修改，执行 `lily-qa suite promote --auto-commit --qa-home <qaHomeA>`。
- 预期结果：
  1. 步骤 1 `req/REQ-101` 仍指向原 `C1`（未被强改，不抛出 Tag 已存在异常）。
  2. 步骤 2 退出码 `0`，返回 `tag: 'req/REQ-101-r2'`；`git rev-parse req/REQ-101^{commit}` 仍精确等于 `C1`（历史快照绝不被 `tag -f` 覆盖），`req/REQ-101-r2` 为带注释 Tag 并指向新合并提交 `C2`，且两者均存在于裸远端 `origin.git`。
  3. 步骤 3 退出码 `0`，返回 `tag: 'req/REQ-101-r3'` 并推送到裸远端，`r1`/`r2`/`r3` 三个快照并存。
- 验证方式与证据：真实裸仓库 CLI 自动化测试；核对 `git rev-parse req/REQ-101^{commit}`、`req/REQ-101-r2^{commit}`、`req/REQ-101-r3^{commit}` 三者互异且与历史提交一一对应。
- 清理：删除 `<sandbox>`。

#### TC-07：本地 `main` 与 `origin/main` 分叉保护（`MAIN_DIVERGED`）及非需求分支 promote 防护

- 关联需求：[PRD AC-03](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-03、BR-03
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`。
- 操作步骤：
  1. `dev-b` 在 `main` 提交 `from-b.txt` 并推送至 `origin/main`（记录远端 `originMainSha`）。
  2. `dev-a` 在本地 `main` 直接产生一个未推送提交 `local-main-only.txt`（使本地 `main` 与 `origin/main` 分叉），再切出 `qa/REQ-105` 提交新文件。
  3. 在 `dev-a` 执行 `lily-qa suite promote --req REQ-105 --qa-home <qaHomeA>`。
  4. **非需求分支误 promote（负向）**：在干净仓库的 `main` 分支上不传 `--req`/`--branch` 直接执行 `lily-qa suite promote --qa-home <qaHomeB>`。
- 预期结果：
  1. 步骤 3 退出码 `1`，报错 `MAIN_DIVERGED`；绝不执行 `git push --force`，裸远端 `origin/main` 仍精确停留在 `originMainSha` 不受污染。
  2. 步骤 4 退出码 `1`，明确拒绝将 `main` 合并到自身，不产生空 Tag 或异常提交。
- 验证方式与证据：真实裸仓库双克隆 CLI 自动化测试；校验退出码、错误码与裸远端 `git rev-parse refs/heads/main === originMainSha`。
- 清理：删除 `<sandbox>`。

---

### 4.4 生产强制 `main` 分支门禁（AC-04）

#### TC-08：`suite prepare-prod` 四态门禁矩阵（非 `main` 拦截 / `--auto-merge` 放行 / 脏 `main` 拦截 / 干净 `main` 自动快进）

- 关联需求：[PRD AC-04](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-04、BR-03
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`。`dev-a` 处于需求分支 `qa/REQ-202` 且有未提交的新增用例文件 `req202.spec.ts`。
- 操作步骤：
  1. **态 1（非 `main` 且未传 `--auto-merge`）**：在 `dev-a`（当前分支 `qa/REQ-202`）执行 `lily-qa suite prepare-prod --qa-home <qaHomeA>`。
  2. **态 2（非 `main` 传 `--auto-merge --auto-commit`）**：在 `dev-a` 执行 `lily-qa suite prepare-prod --auto-merge --auto-commit --qa-home <qaHomeA>`。
  3. **态 3（已在 `main` 但工作区脏）**：在 `dev-a`（当前分支 `main`）修改 `routes.txt`（或新增未跟踪文件）不提交，执行 `lily-qa suite prepare-prod --qa-home <qaHomeA>`。
  4. **态 4（干净 `main` 自动 `ff-only` 拉取最新远端）**：清理 `dev-a` 工作区改动；`dev-b` 往裸远端 `origin/main` 推送新提交 `hotfix-from-b.txt`；`dev-a` 在干净 `main` 执行 `lily-qa suite prepare-prod --qa-home <qaHomeA>`。
  5. **态 5（干净 `main` 但本地与远端分叉）**：`dev-a` 在本地 `main` 额外做 1 个未推送提交同时 `dev-b` 再推 1 个提交到 `origin/main`，`dev-a` 执行 `suite prepare-prod`。
- 预期结果：
  1. 态 1 退出码 `1`，报错 `PROD_REQUIRES_MAIN_BRANCH`；分支仍为 `qa/REQ-202`，`req202.spec.ts` 未丢失，裸远端未改动。
  2. 态 2 退出码 `0`，返回 `{ ok: true, readyForProd: true, branch: 'main', promoted: true, tag: 'req/REQ-202', commit }`；裸远端 `main` 与 `req/REQ-202` Tag 均已同步更新。
  3. 态 3 退出码 `1`，报错 `DIRTY_MAIN_WORKTREE`，阻断跑生产且不丢弃本地改动。
  4. 态 4 退出码 `0`，返回 `{ ok: true, readyForProd: true, branch: 'main', promoted: false, commit }`，且 `dev-a` 本地 `main` 已快进拉取到包含 `hotfix-from-b.txt` 的最新 `origin/main`。
  5. 态 5 退出码 `1`，报错 `MAIN_DIVERGED`，阻断跑生产且绝不强推。
- 验证方式与证据：真实裸仓库双克隆 CLI 自动化测试；逐态断言退出码、错误码、`readyForProd`、`branch` 与本地/远端 `HEAD`。
- 清理：删除 `<sandbox>`。

---

### 4.5 双开发者并发合并与冲突安全分治（AC-05）

#### TC-09：纯叠加白名单自动无损并集 — `routes.txt` 并发新增、显式删除尊重与多白名单组合合并

- 关联需求：[PRD AC-05](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-05、BR-04
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`。基线 `base` 的 `routes.txt` 包含：`/`, `/product/`, `/legacy-page/`；同时包含标准 `qa-impact-map.json` 与 `app-registry.json`。
- 操作步骤：
  1. **场景 A（同位置并发新增路由）**：`dev-a` 在 `qa/REQ-A1` 向 `routes.txt` 末尾追加 `/new-route-a/`；`dev-b` 在 `qa/REQ-B1` 向 `routes.txt` 同一末尾追加 `/new-route-b/`（制造真实 Git 文本行冲突）。`dev-a` 先 `promote --auto-commit`，`dev-b` 后 `promote --auto-commit`。
  2. **场景 B（一方显式删除基线行 + 另一方新增）**：基于最新 `main`，`dev-a` 在 `qa/REQ-A2` 删除基线行 `/legacy-page/` 并追加 `/v2-a/`；`dev-b` 在 `qa/REQ-B2` 保留 `/legacy-page/` 并同位置追加 `/v2-b/`。`dev-a` 先 `promote --auto-commit`，`dev-b` 后 `promote --auto-commit`。
  3. **场景 C（三白名单联合并发冲突）**：基于最新 `main`，`dev-a` 与 `dev-b` 同时修改 `routes.txt`（追加不同路由）、`suites/www.lily-bearing.com/qa-impact-map.json`（追加不同规则）与 `app-registry.json`（注册不同应用 `app-alpha` 与 `app-beta`），顺序执行 `promote --auto-commit`。
- 预期结果：
  1. 场景 A：`dev-b` 退出码 `0`，`autoResolvedFiles` 包含 `routes.txt`；合并后的 `routes.txt` 同时包含 `/`、`/product/`、`/legacy-page/`、`/new-route-a/`、`/new-route-b/`（排序去重、无重复行、无 `<<<<<<<` 冲突标记），并成功推送至裸远端。
  2. 场景 B：`dev-b` 退出码 `0`，三方并集尊重 `dev-a` 相对 `base` 对 `/legacy-page/` 的显式删除（`/legacy-page/` 不会死灰复燃），同时完整保留双方新增的 `/v2-a/` 与 `/v2-b/`。
  3. 场景 C：`dev-b` 退出码 `0`，`autoResolvedFiles` 包含全部 3 个白名单文件，3 个文件全部无损保留双方变更且 JSON 合法，工作区干净、裸远端同步。
- 验证方式与证据：真实裸仓库双克隆 CLI 自动化测试；预先确认该场景若不经分治器确实会触发原生 Git 冲突，再验证 `suite promote` 返回 `exitCode = 0`、`autoResolvedFiles` 及合并后逐行/逐键内容。
- 清理：删除 `<sandbox>`。

#### TC-10：`qa-impact-map.json` 与 `app-registry.json` — 不同 Key 无损并集 vs 同 Key 互斥（改-改 / 改-删）安全阻断

- 关联需求：[PRD AC-05](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-05、BR-04
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`。基线包含 `suites/www.lily-bearing.com/qa-impact-map.json`（含基线规则 `Detail.php`）与 `app-registry.json`（含基线应用 `www.lily-bearing.com`）。
- 操作步骤：
  1. **`qa-impact-map.json` 不同 Key 新增（自动并集）**：`dev-a` 在 `qa/REQ-IM1` 追加规则 A（`repo: lily-php-service`, `patterns: ["app/A.php"]`, `suites: ["patrol/a.spec.ts"]`）；`dev-b` 在 `qa/REQ-IM2` 追加规则 B（`repo: lily-site`, `patterns: ["src/B.tsx"]`, `suites: ["patrol/b.spec.ts"]`）。`dev-a` 先 promote，`dev-b` 后 promote。
  2. **`qa-impact-map.json` 同 Key 互斥改-改（阻断）**：`dev-a` 在 `qa/REQ-IM3` 将基线 `Detail.php` 规则的 `suites` 改为 `["patrol/fp05-pdp.spec.ts", "patrol/pdp-a.spec.ts"]`；`dev-b` 在 `qa/REQ-IM4` 将同一 `Detail.php` 规则的 `suites` 改为 `["patrol/fp05-pdp.spec.ts", "patrol/pdp-b.spec.ts"]`。`dev-a` 先 promote，`dev-b` 后 promote。
  3. **`qa-impact-map.json` 同 Key 互斥改-删（阻断）**：`dev-a` 修改基线规则的 `tags`，`dev-b` 删除同一基线规则。`dev-a` 先 promote，`dev-b` 后 promote。
  4. **`app-registry.json` 不同应用新增（自动并集）vs 同应用互斥修改（阻断）**：
     - 4a：`dev-a` 新增应用 `ops-admin`，`dev-b` 新增应用 `lily-auth-amp` → 顺序 promote；
     - 4b：`dev-a` 将 `apps["www.lily-bearing.com"].environments.staging` 改为 `https://st1.lily-bearing.com`，`dev-b` 将同一 `apps["www.lily-bearing.com"].environments.staging` 改为 `https://st2.lily-bearing.com` → 顺序 promote。
- 预期结果：
  1. 步骤 1 与 4a 均退出码 `0`：双方新增规则/应用均 100% 保留，`autoResolvedFiles` 包含对应文件，JSON 可 `JSON.parse` 且无冲突标记。
  2. 步骤 2（改-改）、步骤 3（改-删）与步骤 4b（同应用互斥）均确定性阻断：
     - 进程退出码严格为 `3`（`EXIT_MERGE_CONFLICT`）；
     - JSON 输出包含 `status: 'MERGE_CONFLICT'`、`conflicts` 数组指明冲突文件路径与同 Key 互斥原因（含 `conflictKeys`）；
     - 默认自动执行 `git merge --abort` 并切回 `dev-b` 原需求分支；切到 `main` 校验工作区 100% 干净、无 `.git/MERGE_HEAD`、无 `<<<<<<<` 标记，且 `dev-a` 已合入的内容完好无损。
- 验证方式与证据：真实裸仓库双克隆 CLI 自动化测试；逐场景断言 `exitCode`（`0` vs `3`）、冲突 JSON 结构、`.git/MERGE_HEAD` 不存在及 `main` 文件内容完整性。
- 清理：删除 `<sandbox>`。

#### TC-11：`.spec.ts` / `qa-mindmap.json` 冲突、混合冲突原子回滚、`add/add` 冲突与 `--keep-conflict` 解决闭环

- 关联需求：[PRD AC-05](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-05、BR-04
- 前提与数据：真实临时裸仓库 `<sandbox>/origin.git` + 双克隆 `dev-a`、`dev-b`。
- 操作步骤：
  1. **`.spec.ts` 同行代码冲突（默认安全回滚）**：`dev-a`（`qa/REQ-SP1`）与 `dev-b`（`qa/REQ-SP2`）修改 `suites/www.lily-bearing.com/patrol/fp05-pdp.spec.ts` 同一断言行；`dev-a` 先 promote，`dev-b` 执行 `suite promote --auto-commit`。
  2. **`qa-mindmap.json` 冲突（非白名单拦截）**：`dev-a` 与 `dev-b` 修改 `suites/www.lily-bearing.com/qa-mindmap.json` 同一区域产生冲突；`dev-a` 先 promote，`dev-b` 执行 `suite promote --auto-commit`。
  3. **混合冲突原子回滚（白名单可并集 + `.spec.ts` 冲突同时出现）**：`dev-b` 在同一需求分支同时冲突 `routes.txt`（纯新增）与 `fp05-pdp.spec.ts`（代码冲突），执行 `suite promote --auto-commit`。
  4. **`add/add`（双边新增同名文件）冲突**：base 中不存在 `patrol/new-concurrent.spec.ts`（以及测试新建同名白名单文件 `suites/new-app/routes.txt` 的 `add/add` 边界），`dev-a` 与 `dev-b` 各自新增不同内容并顺序 promote。
  5. **`--keep-conflict` 保留现场 + 人工/AI 解决后通过 `prepare-prod` 闭环**：在场景 1 的 `.spec.ts` 冲突分支上，`dev-b` 执行 `lily-qa suite prepare-prod --auto-merge --auto-commit --keep-conflict`；检查保留的冲突现场后，模拟人工/AI 合并双方测试用例（保留两者不丢用例）、通过 `lily-qa verify-spec`、`git add` + `git commit --no-edit`，最后在干净 `main` 上执行 `lily-qa suite prepare-prod`。
- 预期结果：
  1. 步骤 1（`.spec.ts`）与步骤 2（`qa-mindmap.json`）：退出码严格为 `3`，返回 `status: 'MERGE_CONFLICT'`，附带冲突文件路径与非空结构化 `hunks`（含双方代码差异）；仓库自动 `git merge --abort` 并回到 `dev-b` 源分支，`main` 干净且无冲突标记。
  2. 步骤 3（混合冲突）：绝不产生半合并状态（`routes.txt` 也不得单独落到 `main`），整体返回 `exitCode = 3`、`MERGE_CONFLICT` 并原子回滚 `main`。
  3. 步骤 4（`add/add` 冲突）：
     - `patrol/new-concurrent.spec.ts`（非白名单 `add/add`）：不因缺失 `:1:` base stage 崩溃，稳定返回 `exitCode = 3`、`MERGE_CONFLICT`（带 hunks）并安全回滚 `main`；
     - 新建同名 `routes.txt`（白名单 `add/add`）：无 `:1:` base 时按空基线处理并无损并集双方新增行（或按锁定契约安全返回 `MERGE_CONFLICT`，见第 5 节 Q-03）。
  4. 步骤 5（`--keep-conflict` 闭环）：带 `--keep-conflict` 返回 `exitCode = 3`、`MERGE_CONFLICT`，且保留冲突现场（`.git/MERGE_HEAD` 存在、当前停在 `main`、冲突文件含标准冲突标记便于人/AI 直接解决）；人工/AI 合并解决并提交后，`verify-spec` 通过且 `suite prepare-prod` 返回 `exitCode = 0, readyForProd: true, branch: 'main'`。
- 验证方式与证据：真实裸仓库双克隆 CLI 自动化测试；校验退出码 `3`、`hunks` 结构、`.git/MERGE_HEAD` 有无、`git diff` 零残留及解决后闭环通过日志。
- 清理：删除 `<sandbox>`。

---

### 4.6 唯一用例库本地统一执行与单环境隔离（AC-06）

#### TC-12：`lily-qa suite run --dry-run` 统一本地执行计划、默认 `test` 防误跑与环境门禁联动

- 关联需求：[PRD AC-06](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-06、BR-05
- 前提与数据：真实临时裸仓库 + 已通过 `config set-suite-repo` 绑定全局 `<qaHome>/config.json` 的本地用例库副本（内含真实 `app-registry.json`，含 `www.lily-bearing.com` 的 `test/staging/prod` 三个环境 URL 与 `lily-ai-service` 仅 `test/staging` 两个环境 URL）。
- 操作步骤：
  1. **省略 `--env` 默认安全值**：执行 `lily-qa suite run --app www.lily-bearing.com --dry-run --qa-home <qaHome>`。
  2. **单环境隔离 + `--req` 需求分支联动**：分别执行 `--env test --req REQ-301 --dry-run` 与 `--env staging --req REQ-301 --dry-run`。
  3. **全部 `--mode` 档位与自定义覆盖**：依次用 `--mode smoke|core|focus|form|full|all` 及 `--base-url https://override.example.com --grep "@chat" --spec patrol/fp06-search.spec.ts` 执行 `--dry-run`。
  4. **`prod` 门禁联动**：在 `qa/REQ-301` 分支（含新提交）执行：① `--env prod --dry-run`（不传 `--auto-merge`）；② `--env prod --auto-merge --auto-commit --dry-run`。
  5. **负向边界**：依次传入非法 `--env dev`、未注册 `--app unknown-app`、以及缺失该环境 URL 的 `--app lily-ai-service --env prod --dry-run`（不传 `--base-url`）。
- 预期结果：
  1. 步骤 1 默认 `env === 'test'`（绝不默认 `prod`），自动解析全局唯一用例库、`QA_BASE_URL === 'http://127.0.0.1:8080'`、隔离产物 `artifacts/playwright-results-test.json`、`test-results-test`、`artifacts/report-test`。
  2. 步骤 2 自动调用 `suite start --req REQ-301` 切入 `qa/REQ-301`，`staging` 解析 `https://staging.lily-bearing.com` 与 `-staging` 产物目录；单次调用只生成单环境计划，不串联其他环境。
  3. 步骤 3 全部 6 种 `--mode` 精确映射对应 Playwright 参数（`smoke: --grep @smoke`、`core: --grep-invert @form|@full`、`focus: --grep FP-03|FP-05|FP-06|FP-17 --grep-invert @form|@full`、`form: --grep @form`、`full: --grep @full`、`all: 无过滤`），`--base-url` 覆盖注册表 URL，`--grep` / `--spec` 准确透传。
  4. 步骤 4：① 未传 `--auto-merge` 时在运行前即以 `PROD_REQUIRES_MAIN_BRANCH`（`exitCode = 1`）阻断；② 传 `--auto-merge --auto-commit` 时先完成合流 `main` + 打 Tag `req/REQ-301` + 推送，再输出 `env: 'prod'` 执行计划（产物路径向后兼容：`artifacts/playwright-results.json`、`test-results`、`artifacts/report`）。
  5. 步骤 5 三类非法输入均以退出码 `1` 清晰报错拒绝。
- 验证方式与证据：真实临时裸仓库 + CLI `--dry-run` 自动化测试；断言完整执行计划 JSON（`env`、`baseUrl`、`envVars`、`args`、`branch`）与退出码。
- 清理：删除 `<sandbox>`。

#### TC-13：`lily-qa-suites` 单环境感知接线（`site-contracts.ts` / `playwright.config.ts` / `package.json`）与只读/埋点守卫

- 关联需求：[PRD AC-06](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-06、BR-05
- 前提与数据：改造后的 `../lily-qa-suites`（`suites/www.lily-bearing.com/contracts/site-contracts.ts`、`playwright.config.ts`、`package.json`）与 `shared/main-site/playwright-fixtures.mjs` 中的 `attachMainSiteGuards`。
- 操作步骤：
  1. 在隔离环境变量组合下分别加载校验 `site-contracts.ts`（通过 `tsx` / `bun` / TypeScript 编译检查或单测桩）：
     - 组 A：未设置 `LILY_QA_ENV` 与 `QA_ENV`（默认向后兼容）；
     - 组 B：`LILY_QA_ENV=test`；
     - 组 C：`LILY_QA_ENV=staging`；
     - 组 D：`LILY_QA_ENV=prod`；
     - 组 E：`LILY_QA_ENV=test` + `QA_BASE_URL=http://127.0.0.1:18080/`（显式覆盖）。
  2. 结合 `attachMainSiteGuards` 校验 `TRACKING_GUARD_OPTIONS` 在 `prod` 与 `test`/`staging` 下的真实拦截行为（向白名单只读查询 POST、非白名单写接口 POST 与 GA4/GTM 第三方统计 URL 发起模拟路由请求）。
  3. 分别在未设 `LILY_QA_ENV`、`LILY_QA_ENV=test`、`LILY_QA_ENV=staging`、`LILY_QA_ENV=prod` 及显式传 `LILY_QA_OUTPUT_DIR` / `LILY_QA_RESULTS_FILE` 条件下加载 `playwright.config.ts` 核对 `outputDir` 与 JSON reporter `outputFile`。
  4. 核对 `lily-qa-suites/package.json` 中的 `test:env:test`、`test:env:staging`、`test:env:prod` 脚本定义。
- 预期结果：
  1. `site-contracts.ts`：组 A/D 解析 `env === 'prod'` 且 `SITE_BASE_URL === 'https://www.lily-bearing.com'`；组 B 解析 `env === 'test'` 且匹配 `app-registry.json` 的 `test` URL；组 C 解析 `env === 'staging'` 且匹配 `staging` URL；组 E 优先采用 `QA_BASE_URL` 并去除尾斜杠（`http://127.0.0.1:18080`）。
  2. 守卫行为：`prod` 下 `readonlyEnvs` 命中，拦截非白名单写请求且屏蔽第三方打点（`blockTagLoaders: true`）；`test`/`staging` 下放行业务写请求，但**仍然**屏蔽第三方 GA4/统计打点防止脏数据污染分析后台。
  3. `playwright.config.ts`：`test` 输出 `test-results-test` + `artifacts/playwright-results-test.json`；`staging` 输出 `test-results-staging` + `artifacts/playwright-results-staging.json`；`prod` 与默认保持 `test-results` + `artifacts/playwright-results.json` 向后兼容；显式环境变量优先级最高。
  4. `package.json` 三个环境脚本分别准确注入 `LILY_QA_ENV=test|staging|prod`，互不串联。
- 验证方式与证据：Node/TS 自动化加载校验 + `attachMainSiteGuards` 路由桩断言；保留 5 组环境输出结果与守卫拦截记录。
- 清理：无持久化副作用（仅临时进程环境变量）。

---

### 4.7 Skill 收敛、Token 预算回归、零规则堆叠与运行时同步（AC-07）

#### TC-14：Skill 生命周期全收敛、9 个 Skill Token 预算门禁与 `verify-spec.mjs` 零改动

- 关联需求：[PRD AC-07](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-07、BR-06
- 前提与数据：完成本 Feature 全部改动后的 `lily-qa` 仓库工作区。
- 操作步骤：
  1. 核对 `lily/skills/lily-qa/SKILL.md`、`lily-qa-init/SKILL.md`、`lily-qa-auto/SKILL.md`、`lily-qa-run/SKILL.md` 正文，检查是否完整收敛：
     - 全局唯一用例库首次缺失时询问路径并执行 `config set-suite-repo` 持久化；
     - `test`/`staging` 开发期通过 `suite start --req` 在 `qa/<reqId>` 隔离分支执行；
     - 上线跑生产前强制 `prepare-prod --auto-merge` 自动合流 `main` + 打 Tag，遇到 `exitCode = 3`（`MERGE_CONFLICT`）时按冲突摘要由 AI/人工解决并校验；
     - 统一通过 `lily-qa suite run`（`--env test|staging|prod`）单环境独立执行。
  2. 执行 `node --test lily/test/skills-contract.test.mjs`，并统计全部 9 个 `lily-qa-*` Skill 的实际行数与字节数。
  3. 执行 `git diff -- lily/src/verify-spec.mjs`。
- 预期结果：
  1. 上述 4 个 Skill 全部包含完整指引，无旧版 `dev/pre` 过时环境名残留，无要求每次手传 `--suite-repo` 的冗余步骤。
  2. `skills-contract.test.mjs` 100% 通过：全部 9 个 Skill 均满足 `lines <= 120`、`bytes <= 5120`、`disable-model-invocation: true`、含 `TEST_PLAN` 盲测红线、零 `gstack-skill-load`、零 `agent-tech-diagram`、`references/` 零 frontmatter 且 `UPSTREAM.json` sha256 通过。
  3. `git diff -- lily/src/verify-spec.mjs` 输出完全为空（0 diff）。
- 验证方式与证据：自动化测试 + 命令输出记录；保留 9 个 Skill 行数/字节数表、`skills-contract.test.mjs` 输出与 `git diff` 空结果。
- 清理：无副作用。

#### TC-15：全量回归（`npm run lily:test`）、沙箱独立 Runtime CLI 端到端闭环与本机全局初始化核验

- 关联需求：[PRD AC-07](../spec/PRD.md#7-验收标准acceptance-criteria)、FR-07、BR-01、BR-06
- 前提与数据：清除所有 LLM API Key 环境变量；创建隔离沙箱 `<sandbox>/home`（预置 `.lily-sdd/` 与自定义 `lily-qa-custom`）、真实临时裸仓库 `<sandbox>/origin.git` 与本地克隆 `<sandbox>/suite-clone`。
- 操作步骤：
  1. 在 `lily-qa` 仓库根目录执行 `npm run lily:test`。
  2. 在隔离沙箱执行 `node lily/bin/lily-qa.mjs init --tools antigravity,claudecode,codex,dsh --home <sandbox>/home`，随后使用同步出的独立运行时 `<sandbox>/home/.lily-qa/runtime/bin/lily-qa.mjs` 串跑完整闭环：
     - `config set-suite-repo <sandbox>/suite-clone --home <sandbox>/home`
     - `sync --home <sandbox>/home` 与 `doctor --home <sandbox>/home`
     - `impact --home <sandbox>/home --app www.lily-bearing.com --files app/index/controller/Detail.php`（省略 `--suite-repo`）
     - `suite start --req REQ-E2E --home <sandbox>/home` → 在分支新增文件 → `suite promote --auto-commit --home <sandbox>/home` → `suite prepare-prod --home <sandbox>/home` → `suite run --app www.lily-bearing.com --env prod --dry-run --home <sandbox>/home`
  3. 核查 `<sandbox>/home/.lily-sdd/` 与 `lily-qa-custom` 无任何修改。
  4. **本机验收交付确认（仅在最终验收授权后执行）**：在本机执行 `lily-qa sync`、`lily-qa doctor` 与 `lily-qa config get`，确认本机 `~/.lily-qa/config.json` 已绑定唯一用例库（`configured: true, repoExists: true, isGitRepo: true`）。
- 预期结果：
  1. `npm run lily:test` 全部测试套（既有全部单测 + 新增 `lily/test/suite-git.test.mjs`）100% 通过、0 失败、0 跳过。
  2. 独立 runtime CLI 全链路 7 步均退出码 `0`、`ok: true`；`sync` 后 `<sandbox>/home/.lily-qa/config.json` 仍完好；`.lily-sdd` 与 `lily-qa-custom` 零变更；全程零外部依赖、零 LLM 调用。
  3. 本机 `lily-qa sync` 与 `lily-qa doctor` 全绿，且 `~/.lily-qa/config.json` 正确绑定公司唯一用例库。
- 验证方式与证据：真实命令串跑 + 临时裸仓库端到端验证；保留各步命令、cwd、退出码、通过用例总数与关键 JSON 断言。
- 清理：删除 `<sandbox>`（步骤 4 属本机交付态不清理）。

## 5. 待确认与契约关注点

实施或首轮测试验收前，建议确认以下 5 项边界契约（不阻塞主方案，但直接决定对应细粒度断言）：

| 编号 | 关注点 | 影响用例 | 建议确认口径 |
|---|---|---|---|
| Q-01 | **`qa-impact-map.json` 数组型 `rules` 的三方主键派生**：当前 `lily-qa-suites` 中 `qa-impact-map.json` 的 `rules` 为无显式 `id` 的对象数组（`{ repo, patterns, suites, tags }`），同时含 `defaultFallback` / `tier0AllowGlobs` 顶层字段 | TC-09, TC-10 | 明确 `mergeKeyedMap3Way` 对 `rules` 使用稳定组合键（如 `repo + '\0' + [...patterns].sort().join(',')`），且对顶层非 `rules` 字段并发互斥修改同样返回 `SAME_KEY_CONFLICT` |
| Q-02 | **当前已在目标分支 `qa/<req>` 且有未提交改动时再次调用 `suite start --req <req>`**：例如研发在 `qa/REQ-301` 边改用例边反复执行 `suite run --env test --req REQ-301` | TC-04, TC-12 | 建议明确：在其他分支脏工作区必报 `DIRTY_WORKTREE`；若**已在目标分支 `qa/<req>`**，允许就地复用（`action: 'resumed'`）而不强迫每次测试先 commit |
| Q-03 | **白名单文件（如新建同名 `routes.txt`）发生 `add/add` 冲突（无 `:1:` base stage）**：`git show :1:<path>` 会返回非零退出码 | TC-11 | 明确读取 `:1:` 失败时捕获并视为 `base = ""` 走空基线并集，还是保守升级 `MERGE_CONFLICT`（两种均可，但严禁抛出未捕获 Git 异常） |
| Q-04 | **`lily-qa uninstall --yes` 与 `config.json` 清理边界**：既有 `isolation-installer.test.mjs` 断言 `uninstall --yes` 删除整个 `<qaHome>` | TC-01, TC-15 | 确认 `sync` 保留 `config.json`，`uninstall --yes` 随 `<qaHome>` 一并清理，保持既有单测 100% 兼容 |
| Q-05 | **直接运行 `LILY_QA_ENV=test npx playwright test`（不经 `suite run`）的目录隔离**：当前 `playwright.config.ts` 仅读 `LILY_QA_OUTPUT_DIR` / `LILY_QA_RESULTS_FILE` | TC-13 | 确认 `playwright.config.ts` 自身也按 `LILY_QA_ENV`（非 `prod` 时自动追加 `-<env>`）计算默认 `outputDir` 与 `outputFile`，确保 `npm run test:env:test` 与 `suite run` 行为一致 |

## 6. 执行状态

- 当前仅完成独立业务与集成测试计划编写，**尚未执行业务验收**（全部用例 `TC-01` ~ `TC-15` 状态：`未执行`）。
- 验收执行前置条件：实施任务 T1 ~ T5 落地完成，本机具备 Node 22+ 与 `git` CLI（离线可跑，无需外网或 LLM API Key）。
