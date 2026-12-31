# Cloudflare R2 QA 录屏托管 Worker (`qa-media-store`)

用于将 `lily-qa` 自动化测试生成的失败录屏（自动转码 H.264 `.mp4`）上传到 Cloudflare R2 的独立目录 `qa-videos/`，并生成带 HMAC 签名、支持 `HTTP 206 Range` 拖动播放的临时在线链接，方便直接贴进 Meegle（飞书项目）BUG 单。

## 安全与隔离特性

- **目录强制隔离**：所有读写严格限定在 `QA_MEDIA_PREFIX`（默认 `qa-videos/`）下，拒绝 `..` 与越界路径。
- **私有访问**：R2 桶保持 **Private**（无需开启公网 Public Access），仅凭 30 天有效 HMAC 签名链接播放，并加 `X-Robots-Tag: noindex, nofollow`。
- **全端在线播放**：响应带 `Content-Type: video/mp4`、`Content-Disposition: inline` 与完整 `206 Partial Content`，飞书/Meegle/Safari/Chrome 点击即播。

## 4 步部署

```bash
cd lily/templates/cf-qa-media-worker

# 0. 复制模板配置并填入你的真实 R2 桶名 / 自定义域名（wrangler.toml 已被 .gitignore 忽略，不会入库）
cp wrangler.toml.example wrangler.toml

# 1. 创建独立私有 R2 桶（或改 wrangler.toml 的 bucket_name 复用已有桶的 qa-videos/ 目录）
npx wrangler r2 bucket create lily-qa-media

# 2. 为 qa-videos/ 独立目录配置 30 天自动清理生命周期（零存储积压）
npx wrangler r2 bucket lifecycle add lily-qa-media qa-videos-expire-30d qa-videos/ --expire-days 30 -y

# 3. 写入上传与签名密钥（建议用 openssl rand -hex 32 生成，并同步写入本机 ~/.zshrc 的 QA_MEDIA_SECRET）
npx wrangler secret put QA_MEDIA_SECRET

# 4. 部署 Worker
npx wrangler deploy
```

> **推荐**：部署后在 Cloudflare 控制台 `Workers & Pages → qa-media-store → Settings → Domains & Routes` 添加自定义域名（如 `qa-media.lilybearing.com`），并在 `wrangler.toml` 设置 `PUBLIC_BASE_URL = "https://qa-media.lilybearing.com"` 后重新 `npx wrangler deploy`——国内办公网直连不依赖代理，Meegle 里链接也更干净。

## 环境变量配置（本机 / CI）

```bash
export QA_MEDIA_URL="https://qa-media.lilybearing.com"   # 或 https://qa-media-store.<子域>.workers.dev
export QA_MEDIA_SECRET="<与 wrangler secret put 相同>"
```

配置后运行 `lily-qa report` 时会自动将失败录屏转为 `.mp4` 并上传到 `qa-videos/<app>/<env>/<YYYY-MM-DD>/...`，并在报告失败卡片的「📋 复制 Meegle Bug 文案」中自动附带在线播放链接。
