# 996: 用例仓库全局配置与需求分支/主分支自动合流机制

| 项 | 值 |
|---|---|
| Phase | done |
| Profile | standard |
| 优先级 | P0 |
| 负责人 | FengShangjie |
| 目标日期 | 待填 |
| 涉及子系统 | lily/src/suite-git.mjs,lily/bin/lily-qa.mjs,lily/skills/lily-qa-* |

## 一句话描述

全局记忆 lily-qa-suits 本地路径并支持自动拉取、按需求建分支/打 Tag、代码上线后自动合并到 main 跑生产及合并冲突安全分治，同时支持 test/staging/prod 单环境独立执行隔离。

## 背景

团队在多业务仓协作编写与运行 QA 用例时，需要避免每次重复输入用例库路径、防止未上线需求用例污染 main 分支，并确保跑生产用例前自动合流 main 且在多人并发改用例发生合并冲突时安全可解决不丢用例。

## 关键决策

- 全局配置存放在 `<qaHome>/config.json`（与安装清单 `state.json` 分离），首次缺失时询问执行人目录并持久化。
- 需求开发/提测期在 `qa/<reqId>` 分支隔离执行；代码上线后通过 `suite promote` / `prepare-prod --auto-merge` 自动合并入 `main` 并打注释 Tag `req/<reqId>`；跑生产强制校验 `main` 分支。
- 合并冲突采用三方基线安全分治：仅白名单纯叠加文件（`routes.txt` / `qa-impact-map.json` / `app-registry.json`）在无同 Key 互斥时自动并集解决；其余冲突提取 hunks 并默认 `merge --abort` 保护 `main`（`exitCode = 3`）。

## 上下文索引

- [素材索引](context/_INDEX.md)
- [产品规格 PRD](spec/PRD.md)（有效需求与 AC 真源：AC-01 ~ AC-09）
- [技术方案 TECH_DESIGN.md](design/TECH_DESIGN.md)（[HTML 审阅版](design/TECH_DESIGN.html)）
- [架构评审报告](review/design_review.md)（Round 2 有条件通过，全部 C-01~C-03 已落地）
- [业务测试计划](test/TEST_PLAN.md)（15 条业务与集成验收用例）
- [代码评审报告](review/code_review.md)（Round 2 Approve 建议合并）
