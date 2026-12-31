# 主站（`www.lily-bearing.com`）业务规则精简速查

> 内部参考文档（仅在测试 `profile: "main-site"` 时按需读取；具体样本 URL 存放在套件仓 `fixtures/`）。

- **只读与零污染红线**：`prod` 强制阻断非白名单写请求（`POST`/`PUT`/`PATCH`/`DELETE`）；统一路由优先拦截 GA4/GTM/Ads/Bucketeer `/events` 返回带 CORS 头的 `204`。
- **内部流量与 AB 锁桶（`Visitor.php` + `AbEvaluator.php`）**：
  - `__trackId` 必须匹配 `/^(?:lily\.)?(\d{15}[a-z]?)$/` 且前 10 位为合法时间戳；默认常规巡检 `lily.179326691100000`，AB 锁桶 `...001`/`...002`。
  - AB 变体测试必须覆写非 Headless UA；反向 `crawler` preset 用 `Googlebot` UA 验证爬虫恒走对照组。
- **多语种与 URL/301/404 规范**：
  - 5 语种（`en`/`es-mx`/`pt-br`/`de-de`/`zh-cn`）+ 中文独立站；检查非英文站不丢前缀、中文独立站不重复 `/zh-cn`。
  - 301 必须直达 `200`（零 `301→404`、零循环、非临时 `302`），且完整保留 `gclid`/`utm_*` 参数。
  - 区分 4 类 404（死链、下架未重定向、推荐位死链、语种错配）。
  - **ThinkPHP 路由实测坑点**：`Route::get(...)` 对 HTTP `HEAD` 返回 `404`（非 `405`），全量 404 链接巡检严禁用 `HEAD`，必须携带 `__trackId=lily.*` + `lily_internal=1` 直接发 `GET` 且控制并发 `≤ 3`，避免触发 Cloudflare/Nginx 429 牵连 `/sr/` 搜索接口。
  - **404 视觉点击复现**：全量 `GET` 扫描命中任意 404/5xx 后，断言失败前必须在真实浏览器里滚动定位该 `<a href>`、红框高亮并真实点击跳入 404 落地页，让录屏一眼可见；常规页面巡检须分段滚屏（`0%→35%→70%→100%`）触发 `loading="lazy"` 坏图与中后段吸顶/溢出检查。
  - **全站覆盖策略**：按 `route.php` 与 `lily-site` 路由表对所有静态/半静态页做 **100% 路由清单巡检**；动态页（PDP/分类/品牌/搜索/博客文章与 Tag/Author）按模板族 + 最新样本抽检。
  - **只读盾静默放行**：Cloudflare 被动风控遥测 `POST /cdn-cgi/challenge-platform/` 属基础设施流量，非业务写接口，已在 `guard.mjs` 默认放行不计入 `blockedWrites`。
  - **XSS 断言与第三方脚本保护**：测搜索 XSS 反射时，严禁粗暴用 `<script>.textContent.includes(token)`（会误匹配页面内置配置脚本中已安全 URL 编码的 `lasturl`），应校验零弹窗 (`dialog`) 且无独立未转义执行脚本节点；此外阻断 HubSpot 等第三方脚本时，若业务页未写 `if (window.hbspt)` 判空会触发 `ReferenceError: hbspt is not defined`（如 `/skf-spherical-roller-bearing-catalogue/` 滚动到底部时），属真实降级缺陷应记录上报。
- **SEO/性能/媒体/维度**：
  - `prod` 严禁 `noindex`，`preview` 必须 `noindex` + 禁缓存；单可见 `<h1>`；EN 核心页 HTML ≤ 200KB；无首屏主图 `loading="lazy"`；拦截假 200 坏图（`naturalWidth === 0`）与超大图（>500KB）。
  - 40w+ SKU 维度按 `schema_hash` 聚类识别 6 类异常（含 `dim_orphan_key` 纯数字脏键）及相对基线新增的 `NEW` 模板。
