# Cloudflare Email Routing + Worker（QA 无头自动收 AMP 邮箱验证码）

> **安全红线**：严禁对公司飞书主域 `lilybearing.com`（`@`）或 Google 邮箱主域 `lily-bearing.com`（`@`）覆盖 MX 记录！
> 仅在已启用 Cloudflare Email Routing 的非员工邮箱域名下添加 `qa.` 子域（如 **`qa.lilyindustrial.com`**），或在空白域名 `lilybearingonline.com` 启用后添加 **`qa.lilybearingonline.com`**。

## 1. 在 Cloudflare 添加 `qa.` 子域

1. 打开 Cloudflare 控制台 → **Email Service → Email Routing**；
2. 点击已启用的 **`lilyindustrial.com`**（或先 Onboard 空白域名 `lilybearingonline.com` 再点进去）；
3. 进入 **Settings → Subdomains → Add subdomain**，填入 **`qa.lilyindustrial.com`**（或 `qa.lilybearingonline.com`）；
4. Cloudflare 会自动为该子域添加专属 MX/TXT 记录，**根域飞书与 Google 邮箱零影响**。

## 2. 部署本 Worker 与 KV

```bash
cd lily/templates/cf-amp-otp-worker
cp wrangler.toml.example wrangler.toml
npm install
npx wrangler kv namespace create QA_OTP_KV
# 将输出的 id 填入 wrangler.toml 的 id = "..."（wrangler.toml 已被 .gitignore 忽略，不会入库）
npx wrangler secret put QA_OTP_SECRET   # 输入一段 32 位以上随机密钥
npm run deploy
```

部署完成后记下 Worker URL（形如 `https://qa-amp-otp-receiver.<your-subdomain>.workers.dev`）。

## 3. 绑定子域收件地址到 Worker（子域不支持 Catch-all，需显式创建）

进入 `qa.lilyindustrial.com`（或 `qa.lilybearingonline.com`）→ **Routing rules → Custom addresses → Create address**：
- `ops-editor@qa.<domain>` → Action: **Send to a Worker** → `qa-amp-otp-receiver`
- `ops-readonly@qa.<domain>` → Action: **Send to a Worker** → `qa-amp-otp-receiver`

## 4. AMP 建本地账号 & 配置服务器环境变量

1. 超管在 AMP 后台新建本地用户（`createManagedLocal`，无 `feishuOpenId`，飞书同步绝不停用）：
   - `ops-editor@qa.<domain>`：**仅授 `staging-ops` 业务权限，严禁授生产权限**；
   - `ops-readonly@qa.<domain>`：**仅授 `staging-ops` 只读权限**（用于 403 越权断言）。
2. 在 CI / K8s Secret 注入环境变量：
   - `QA_BASE_URL=https://staging-ops.lilybearing.com`
   - `QA_LOGIN_EMAIL=ops-editor@qa.<domain>`
   - `QA_OTP_API_URL=https://qa-amp-otp-receiver.<your-subdomain>.workers.dev/otp`
   - `QA_OTP_SECRET=<第2步设置的密钥>`
