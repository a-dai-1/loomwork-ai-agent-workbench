# ADR-0002: GitHub OAuth Device Flow 与公开客户端

- 状态：接受
- 日期：2026-12-29

## 背景

开源客户端不能安全持有 OAuth Client Secret。桌面/本地应用同时需要在不暴露密钥的前提下识别 GitHub 用户。

## 决策

使用 OAuth 2.0 Device Flow，仅配置公开的 `GITHUB_CLIENT_ID`。`device_code` 保存在本地服务内存，前端仅获得一次性用户码与验证链接。换取 access token 后只调用 `/user` 获取不可变 GitHub ID 与公开资料，随即丢弃 access token。本地会话采用随机令牌 + HttpOnly Cookie，服务端仅保存摘要。

## 后果

- 正面：无 Client Secret；兼容桌面与本地服务；GitHub 重命名不会破坏数据归属。
- 负面：用户需要多一步在 GitHub 输入一次性代码；部署者需在 OAuth App 启用 Device Flow。
- 安全：`device_code`、access token 不返回前端、不落盘；生产必须使用 HTTPS 与 Secure Cookie。
