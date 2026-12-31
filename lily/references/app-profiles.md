# 4 类 App Profile 接入契约速查

> 内部参考文档（仅在 `/lily-qa-init` 或跨系统规划时按需读取）。

| Profile | 适用仓库 | 默认认证/守卫模型 | 核心测试关注点 |
|---|---|---|---|
| **`main-site`** | `lily-php-service`、`lily-site` | `attachMainSiteGuards`（只读守卫 + `lily.` `trackId` + GA4 `204`） | 404/301 链、多语种/`hreflang`、SEO/CWV、坏图、AB 锁桶、维度 `schema_hash` 与 `NEW` 模板、预览态隔离 |
| **`admin`** | `lily-ops`、`lily-admin-vue` 等 | `unauth` + `setup (storageState)` + `chromium` 三段式项目 | 并发换票防死循环、401/403/409 分治、写操作唯一前缀 + `afterEach` 清理、宽表与多页签防溢断 |
| **`auth-platform`** | `lily-auth-amp` | 80% API 契约 + 20% 登录跳转 UI | OAuth2/OIDC/Session 生命周期、回调白名单、真实 IP 还原、全员强制下线并发边界、RBAC/MCP 实时权限 |
| **`ai-service`** | `lily-ai-service` | 确定性工程层（Playwright/API）+ 可选 AI Eval 钩子 | SSE 流式与 TTFT、渠道强隔离、`product_lookup` 实跑健康探针、0-product 死链拦截、多模型热备熔断、多轮状态机 |
