# 需求路线图

## 规划中

| 需求 | 标题 | 规格 | 优先级 | 说明 |
|---|---|---|---|---|

## 进行中

| 需求 | 标题 | 规格 | 优先级 | 说明 |
|---|---|---|---|---|

## 已完成

| 需求 | 标题 | 规格 | 优先级 | 说明 |
|---|---|---|---|---|
| 996 | [用例仓库全局配置与需求分支/主分支自动合流机制](996-qa-suite-git-lifecycle/BRIEF.md) | standard | P0 | 全局记忆 lily-qa-suits 本地路径并支持自动拉取、按需求建分支/打 Tag、代码上线后自动合并到 main 跑生产、三方合并冲突安全分治、定时扫描防忘合（reconcile）、伪阳性/伪阴性双自愈、lily-cli 零软链自包含打包与 macOS/Linux/Windows 跨平台支持。 |
| 997 | [QA 报告人话诊断与套件防漏报修复](997-qa-human-readable-report-and-suite-fixes/BRIEF.md) | standard | P0 | 修复多视口响应式 i.code 假绿、裂图误判 P0、复现步骤重复与脏 URL、竞品号红线与结果/录屏目录互覆盖，并将报告故障卡升级为「问题/影响/建议」3 秒读懂的人话诊断结构。 |
| 998 | [QA 用例防偷懒与覆盖对账机制](998-qa-coverage-and-anti-laziness/BRIEF.md) | standard | P0 | 以极简机制（零规则堆叠）消除大模型生成测试用例缺漏、把多用例揉成一个 test、或写假绿弱交互断言的问题：建立功能点→5类用例二级确认、check-coverage 1:1 机械对账、通用 actAndObserve 交互原语、Playwright 原生 annotations 告警面板与变异防线。 |
| 999 | [LILY QA 独立业务自动化测试工作流](999-lily-qa-business-workflow/BRIEF.md) | standard | P0 | 基于 gstack 二次改造构建与 lily-sdd 物理隔离的多 IDE 独立 QA 自动化工作流，集成 QASkills.sh 内部参考库、Playwright Test Agents 三段式浏览器实测闭环、内置四周发散用例思维导图、主站只读/AB/埋点/SEO/301/几何底座及 reports.lily-bearing.com 风格零 LLM 报告器 |
