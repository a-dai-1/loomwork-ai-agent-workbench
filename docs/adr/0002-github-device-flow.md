# ADR-0002: GitHub OAuth Device Flow 与公开客户端

- 状态：Superseded（已被取代）— 2026-12-31 按用户要求移除全部登录、账号、会话、Cookie 与按用户隔离；GitHub Device Flow、登录页、用户/会话存储及相关配置已删除，本记录仅保留为历史决策
- 日期：2026-12-29

## 背景

开源客户端不能安全持有 OAuth Client Secret。桌面/本地应用同时需要在不暴露密钥的前提下识别 GitHub 用户。

## 决策

使用 OAuth 2.0 Device Flow，仅配置公开的 `GITHUB_CLIENT_ID`。`device_code` 保存在本地服务内存，前端仅获得一次性用户码与验证链接。换取 access token 后只调用 `/user` 获取不可变 GitHub ID 与公开资料，随即丢弃 access token。本地会话采用随机令牌 + HttpOnly Cookie，服务端仅保存摘要。

## 后果

- 正面：无 Client Secret；兼容桌面与本地服务；GitHub 重命名不会破坏数据归属。
- 负面：用户需要多一步在 GitHub 输入一次性代码；部署者需在 OAuth App 启用 Device Flow。
- 安全：`device_code`、access token 不返回前端、不落盘；生产必须使用 HTTPS 与 Secure Cookie。

## 后续变更

2026-12-31 起，LoomWork 改为**无需登录的单一本地通用工作区**：打开应用直接操作，配置保存在 `<dataDir>/workspace/`，不再读取 `GITHUB_CLIENT_ID`、`auth-config.json` 或 `sessions.json`。旧账号数据在首次升级时从最近使用的档案自动迁移，旧目录保留作备份。安全边界改为操作系统账户、默认回环绑定、Host/Origin 校验与工具审批，不再包含身份认证。详见产品方案 0.1.8 与工程规范 4.1。
