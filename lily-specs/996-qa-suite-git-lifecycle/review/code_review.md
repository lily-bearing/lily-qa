# 代码评审报告：Feature 996

> Feature：996（用例仓库全局配置与需求分支/主分支自动合流机制）
> 评审基线：[spec/PRD.md](../spec/PRD.md)（AC-01 ~ AC-09）· [design/TECH_DESIGN.md](../design/TECH_DESIGN.md)（Rev 2）· [review/design_review.md](../review/design_review.md)
> Round 1 评审结论：**修改后重新审查（Request Changes）**（4 项 P0、4 项 P1、3 项 P2）

---

## Round 1 关键发现清单

### P0（阻断合并）
- **[P0-1]** `lily-qa-suites/.github/workflows/reconcile-qa-branches.yml` 将 `lily-qa` 检出到被扫描仓库内部的 `.lily-qa-runtime`（未 gitignore），导致 CI 定时 `reconcile` 100% 触发 `DIRTY_WORKTREE`。修复：改为并列目录 `path: suites` 与 `path: runtime`。
- **[P0-2]** 同一需求带 `--source-cwd` 二次发布（`-r2`）时，首轮合并在 `main` 删除 `.qa-branches/<reqId>.json` 而二轮 `suiteStart` 重写该文件，导致二次合并必发 `DU` 冲突自锁。修复：`evaluateConflictEntries` 识别当前合并目标的 `metaRelPath` 生成原子删除计划。
- **[P0-3]** `suiteReconcile` Fail-Closed 存在 3 处绕过：① 从落后于 `origin/main` 的旧提交切 0-commit 分支；② `sourceBaseCommit` 为 `null` 或 0-commit 分支 rebase 到 `origin/main`；③ `gh pr list` 未过滤 `baseRefName ∈ {main, master}` 且未校 `mergedAt >= createdAt`。修复：`detectSourceContext` 改用 `git merge-base HEAD <baseRef>` + 补 `refs/heads/master` + 记录不可变 `createdAt`；强制 `Boolean(sourceBaseCommit)` 与防 rebase 假阳性；`gh pr list` 校验 `baseRefName` 与 `mergedAt`。
- **[P0-4]** `pushMainAndTag` 降级正则 `/does not support atomic|atomic/i` 会误命中 `(atomic push failed)` 破坏原子推送。修复：收窄为 `/does not support atomic|atomic.*not supported|unknown option.*atomic/i`，并在 `mainPushed === true` 时禁止 `reset --hard`。

### P1（重要）
- **[P1-1]** `suitePromote` 中 `commit`/`tag` 缺乏 `try/catch` 回滚保护。
- **[P1-2]** `lily-qa-gen`/`plan`/`patrol`/`audit` 4 个 Skill 未兼容 `lily-cli` 双运行时发现且 `lily-qa-gen` 引用了未定义 `$QA_CLI`。
- **[P1-3]** `packLilyCliSkills` 本地打包未拦截 `.env*`/`*.pem`/`*.key`/`credentials.json`。
- **[P1-4]** 集成测试缺失 `MAIN_DIVERGED`、混合冲突 `reconcile`、`AA`/`UD`/`DU` 及 P0-2/3/4/P1-1 回归用例。

### P2（建议）
- **[P2-1]** `listUnmergedEntries` 改索引循环跳过 `R`/`C` `orig_path` 并校验 `rec[2] === ' '`。
- **[P2-2]** `mergeAppRegistry3Way` / `mergeImpactMap3Way` 检测未知顶层键升级人工合并，不静默丢弃。
- **[P2-3]** 补全 `publish-lily-cli-skills.yml` 的 `pull_request.paths`、`.gitignore` 忽略 `dist-lily-cli-skills/` & `dist-oss-bundles/`、同步 `TECH_DESIGN.md` 对 `AC-09` 映射。

---

## 6. Round 2 复评结论（终评）

> 复评结论：**建议合并（Approve）**

- Round 1 全部 **4 项 P0（P0-1 ~ P0-4）**、**4 项 P1（P1-1 ~ P1-4）** 与 **3 项 P2（P2-1 ~ P2-3）** 均已核验关闭，未引入新缺陷。
- 实跑证据：`npm run lily:test` **35/35 PASS**、`git diff -- lily/src/verify-spec.mjs` **0 行**、`lily-qa sync && doctor` **4/4 PASS**、`pack_skills_registry.py` **9/9 skills** 零软链打包通过。
- 合并后运维核对（非阻断）：① `lily-bearing/lily-qa-suits` 配置 `secrets.QA_RECONCILE_TOKEN` 并手动试跑一次 `reconcile-qa-branches.yml`（`dry_run: true`）；② `lily-bearing/lily-qa` 确认 `secrets.OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` 以启用 `lily-cli` OSS 自动发布。
