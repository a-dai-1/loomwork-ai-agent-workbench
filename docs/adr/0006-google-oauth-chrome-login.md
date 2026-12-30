# ADR-0006: Chrome / Google 登录（OAuth 2.0 授权码 + PKCE）

- 状态：Superseded（已被取代）— 2026-12-30 按用户要求移除 Chrome / Google 登录；相关服务端、客户端、Electron、配置、测试与文档已删除，本记录仅保留为历史决策
- 日期：2026-12-30

## 背景

用户在 GitHub Device Flow 之外要求增加“Chrome 登录”。这里的身份提供方是 Google 账号，授权页面在系统 Chrome 中完成；它不能复用 GitHub 的设备码流程，也不应把 Google 密码或验证码交给 LoomWork 处理。

## 决策

1. **授权方式**：使用 Google OAuth 2.0 Authorization Code + PKCE（S256）。`POST /api/auth/google/start` 生成随机 state、code_verifier 与 code_challenge，保存到仅驻留内存的 flow 表（10 分钟 TTL，最多 100 个并自动清理），返回 `flowId`、Google 授权 URL、过期时间、轮询间隔与前端最长等待时间 `waitTimeoutMs`。
2. **凭据配置**：仅配置公开的 `GOOGLE_CLIENT_ID` 即可启用入口；未配置时登录页仍显示禁用的 Chrome 按钮与配置提示（说明到 Google Cloud Console 创建 Desktop app OAuth 客户端、写入 `.env` 并在重启后生效，附凭据页链接）。Google Desktop app 客户端在部分场景要求 token 端点携带 `client_secret`，因此支持可选的 `GOOGLE_CLIENT_SECRET`；它只从本机 `.env` 读取，不写入浏览器、不写入 API 响应、不落盘到用户数据。授权 URL 永远不包含 client secret。
3. **回环回调与轮询**：回调地址为 `http://127.0.0.1:<local-port>/api/auth/google/callback`（在 Vite 开发模式可经 `WORKLOOM_APP_ORIGIN` 指定）。Google 只重定向到本地回调；回调页仅显示中英文的成功/取消/错误提示，不设置 LoomWork 会话 Cookie。最初发起登录的 LoomWork 实例通过 `POST /api/auth/google/poll` 轮询，成功后由该响应设置自己的 HttpOnly/SameSite=Lax 会话 Cookie。state 在回调时单次消费，重放、无效 state、过期 flow 与上游失败都不会创建会话。登录页默认最多等待浏览器授权 120 秒（`GOOGLE_LOGIN_WAIT_TIMEOUT_MS` 1000–900000 可调），超时后清理本地轮询/计时器、关闭等待面板、恢复登录按钮并提示检查网络/VPN/代理，不交换 token、不创建会话。
4. **令牌最小化**：token 端点的 access token 仅在内存中用于调用 Google userinfo 端点（`openid email profile`），不请求离线访问/refresh token，不返回前端、不持久化。用户以不可变 `sub` 归属：`id = google:<sub>`、数据目录 `google-<sub>`；用户名/邮箱/头像变化不改变数据归属。
5. **桌面浏览器选择**：Electron 的 `setWindowOpenHandler` 对路径为 `/o/oauth2/v2/auth` 的 Google 授权 URL 优先启动系统 Chrome（`LOOMWORK_CHROME_PATH` 可覆盖，Windows/macOS/Linux 使用标准安装路径），找不到 Chrome 时回退 `shell.openExternal`；其他外链继续使用默认浏览器。应用窗口不导航到授权页，也不创建第二个 Electron 窗口。浏览器模式下点击登录会在当前浏览器打开新标签页。
6. **模式边界**：Google 登录只在非 demo 的认证模式启用；`WORKLOOM_AUTH_MODE=demo` 仍只显示两个本地预览档案。CSP 头像域增加 `https://*.googleusercontent.com`。

## 后果

- 正面：用户可在 GitHub 之外使用 Google 账号进入独立隔离的本地工作区；公开客户端采用 PKCE，不依赖前端持有令牌；系统 Chrome 与本地服务职责清晰，回调页不泄露会话。
- 负面：真实使用需要在 Google Cloud 创建 Desktop app OAuth 客户端并把 Client ID（必要时加 Client Secret）配置到 `.env`；这不能由应用自动完成。没有 Chrome 的机器会回退默认浏览器，仍可完成 Google 授权。
- 边界：相关授权与 token/用户信息请求同样遵守 15 秒超时；本机无法访问 Google 登录或 token 端点时显示网络/失败提示并恢复登录按钮。Google 登录不代表已接入其他 Chrome 账号体系或 Chrome 浏览器资料读取。
