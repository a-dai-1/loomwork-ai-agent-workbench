# LoomWork 工程规范

> 文档版本：0.1.4（Electron 桌面版 + 移除默认技能种子）  
> 日期：2026-12-29  
> 适用范围：v0.1 及后续版本；任何偏离必须在 `docs/adr/` 中记录。

## 1. 架构决策

### 1.1 Electron 桌面壳 + 内嵌本地服务（保留浏览器模式）

```text
┌──────────────────────── Electron main process ────────────────────────┐
│ createApp() → Express on 127.0.0.1:<random port>                     │
│ BrowserWindow：contextIsolation + sandbox，无 Node integration       │
│ preload：仅暴露只读 window.loomworkDesktop（平台/版本）              │
│ 外链系统浏览器 · 阻止跨源导航 · 单实例锁 · 关闭时释放 MCP           │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ loadURL 同源 http://127.0.0.1:<port>
┌───────────────────────────────▼───────────────────────────────────────┐
│ React SPA (Vite, TypeScript)                                          │
│  · 顶栏 / 会话侧栏 / 右侧内容区   · 设置以页面打开                    │
│  · i18next 国际化                 · IndexedDB：仅 UI 偏好              │
│  · fetch NDJSON 处理 Agent 事件流                                   │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ HTTP /api (Cookie, same-origin)
┌───────────────────────────────▼───────────────────────────────────────┐
│ Local Node Service (Express, 127.0.0.1)                               │
│  Auth · Providers · MCP Manager · Skills · Agent Runtime · Approvals  │
│  JSON atomic stores scoped by authenticated user                      │
└──────┬───────────────────────┬──────────────────────┬─────────────────┘
       │ OpenAI-compatible     │ GitHub OAuth         │ MCP stdio/HTTP/SSE
       ▼                       ▼                      ▼
  Model APIs             github.com (Device Flow)   User-configured servers
```

- 生产桌面启动：`dist/electron/main.cjs` 在回环随机端口创建内嵌 Express 服务，并让 `BrowserWindow` 加载 `dist/web`；开发模式（`LOOMWORK_DEV_SERVER_URL`）加载 Vite 开发服务器，`/api` 由 Vite 代理到独立 API 进程。
- 数据目录：桌面模式默认 Electron `userData`；浏览器/单服务模式默认 `~/.workloom`；`WORKLOOM_DATA_DIR` 均可覆盖。数据 Schema 完全相同。
- 浏览器模式保留：`npm run dev:web`（开发）与 `npm run build && npm start`（构建后单服务），仅外壳不同。
- 服务端（认证、模型、MCP、技能、Agent、持久化）不感知外壳；客户端渲染层仍只通过同源 `/api` 访问服务端。
- 迁移理由与安全边界详见 [ADR-0005](../adr/0005-electron-desktop-shell.md)；[ADR-0001](../adr/0001-local-first-web-workbench.md) 作为初始 Web 基线记录，已被部分取代。

### 1.2 技术栈与版本基线

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 运行时 | Node.js ≥ 22.12 | 使用内置 `fetch`、`AbortController`、`crypto` |
| 语言 | TypeScript 5.9，`strict` | 前端、服务端、测试全部类型检查 |
| 本地服务 | Express 5 + Zod 4.6 | JSON API；不引入 ORM/数据库 |
| MCP | `@modelcontextprotocol/sdk` 1.32.x | stdio / Streamable HTTP / SSE 官方客户端 |
| 前端 | React 19 + Vite 6 | 单页应用 + 右侧设置页与阻断式对话框，不引入前端路由 |
| 桌面壳 | Electron 45 + tsup（CJS 产物） | 主进程内嵌本地服务、最小 preload；`BrowserWindow` 启用沙箱与上下文隔离 |
| 打包 | electron-builder 26 + NSIS / DMG | 未签名的 Windows NSIS/zip 与 macOS dmg/zip；asar 打包，macOS 产物必须在 macOS 构建 |
| 国际化 | i18next 27 + react-i18next 18 | 完整双语字典，测试校验键一致 |
| Markdown | react-markdown 10 + remark-gfm 4 | 禁用原始 HTML，安全渲染 |
| 图标 | lucide-react | 本地打包，不依赖图标字体网络 |
| 测试 | Vitest 5 + Node 内置断言 + Playwright Core | 真实 HTTP、真实 MCP stdio 进程、无头 Chrome 与真实 Electron 冒烟 |
| 质量 | ESLint 9 + typescript-eslint + Prettier | CI 与本地一致 |

版本以 `package-lock.json` 锁定；升级主版本需单独 PR，并更新本表与变更记录。

## 2. 仓库结构

```text
.
├── .github/                       # CI、Issue/PR 模板
├── docs/
│   ├── zh-CN/                     # 产品方案、工程规范、工作台方案
│   ├── adr/                       # 架构决策记录
│   └── assets/                    # 界面截图
├── src/
│   ├── electron/                  # Electron 主进程与 preload
│   │   ├── main.ts                # 内嵌服务、窗口安全、生命周期
│   │   └── preload.ts             # 仅暴露只读运行时信息
│   ├── client/                    # React SPA
│   │   ├── components/            # 弹窗、确认框与六个设置页组件（模型/MCP/技能/连接器/知识库/外观）
│   │   ├── locales/               # zh-CN / en-US 字典
│   │   ├── lib/                   # API 客户端、IndexedDB 偏好、外观应用、i18n、格式化
│   │   ├── pages/                 # LoginPage、ChatPage
│   │   └── styles/                # 设计令牌与全局样式
│   ├── server/
│   │   ├── auth/                  # GitHub Device Flow、会话、用户
│   │   ├── chat/                  # Agent 循环、OpenAI 流解析、消息存储、内部策略
│   │   ├── mcp/                   # 官方 SDK 封装、密钥掩码、脱敏
│   │   ├── providers/             # 模型服务配置与连接测试
│   │   ├── skills/                # 技能存储（仅用户创建或导入）
│   │   ├── routes/                # HTTP 路由
│   │   ├── storage/               # 原子 JSON、路径、用户上下文
│   │   ├── app.ts                 # 应用装配（便于测试注入配置）
│   │   └── index.ts               # 加载环境、监听端口、优雅退出
│   └── shared/                    # 跨端类型、常量、Markdown 解析纯函数
├── scripts/
│   ├── run-electron.mjs           # 启动 Electron（清理 ELECTRON_RUN_AS_NODE）
│   ├── electron-binary.mjs        # 解析 Electron 可执行文件（支持 .env 覆盖）
│   ├── fake-github-upstream.mjs   # 登录冒烟共享的本地假 GitHub 上游
│   ├── ui-smoke.mjs               # 无头 Chrome 浏览器冒烟
│   ├── github-login-smoke.mjs     # GitHub 模式 + 假上游的 Device Flow 登录页冒烟
│   ├── electron-smoke.mjs         # 真实 Electron 冒烟
│   ├── electron-github-smoke.mjs  # Electron + 假上游的 Device Flow 登录冒烟
│   └── verify-dist.mjs            # 构建产物隔离与策略扫描
├── tests/
│   ├── fixtures/                  # 真实 MCP stdio 测试服务
│   ├── helpers/                   # 假 GitHub/模型上游、API 客户端
│   ├── integration/               # HTTP 级集成测试
│   └── unit/                      # 存储、流解析、提示词隔离等单元测试
├── index.html
├── vite.config.ts
├── vitest.config.ts
├── tsup.config.ts
├── tsup.electron.config.ts
├── eslint.config.js
├── tsconfig.*.json
└── package.json
```

分层规则：

- `shared/` 不得导入 `client/` 或 `server/`，不得包含 Node 专属模块。
- `client/` 只能通过 `/api` 访问服务端，不直接读写用户 JSON，不导入 `server/`。
- `server/` 不得依赖 `client/`；所有用户数据访问必须经过带用户上下文的存储类。
- `electron/` 只负责装配本地服务与窗口外壳；主进程可导入 `server/` 以启动内嵌服务，渲染层代码不得获得 Node 或任意 IPC 能力。
- 所有外部输入（HTTP body、路径参数、MCP 配置）在边界处使用 Zod 校验。

## 3. 本地数据与持久化规范

### 3.1 数据目录

默认值：桌面模式为 Electron `userData` 目录，浏览器/单服务模式为 `~/.workloom`；可通过 `WORKLOOM_DATA_DIR` 覆盖；相对路径相对进程工作目录解析。禁止把数据目录放入仓库跟踪范围（`.gitignore`）。

```text
<dataDir>/
├── meta.json                      # { schemaVersion: 1 }
├── users.json                     # 用户资料索引（含内部 storageKey）
├── sessions.json                  # 会话令牌摘要
└── users/
    └── gh-<githubId>/             # 或 google-<sub> / demo-<profile>，由服务端生成
        ├── providers.json         # 模型服务与当前选择（含 API Key）
        ├── mcp-servers.json       # 外部 MCP 配置（含 env/headers 密钥）与内置工具审批覆盖值
        ├── skills.json            # 技能列表
        ├── chat/
        │   ├── conversations.json # 会话索引
        │   └── messages/<conversationId>.json
        └── (未来) knowledge/      # JSON 元数据 + 记忆索引；大文件内容 IndexedDB
```

### 3.2 JSON 写入规则

- 统一使用 `writeJsonAtomic`：序列化 → 写入同目录临时文件 → `fsync` → `rename` 原子替换。
- 读取：文件不存在返回调用方给定默认值；JSON 损坏或 Schema 不符则抛错并记录不含敏感数据的日志，**不得静默覆盖**。
- 所有目录创建使用 `mkdir(..., { recursive: true })`。
- POSIX 下数据目录权限 `0700`、文件权限 `0600`；Windows 依赖用户配置目录 ACL。文档必须声明敏感文件为本地明文。
- 路径只能由服务端生成：ID 采用 UUID 或通过正则白名单校验；存储层再次调用 `path.resolve` 并断言目标位于用户根目录内，防路径穿越。
- 用户隔离键使用内部 `storageKey`（GitHub 为 `gh-<numericId>`），绝不使用可变登录名或邮箱作为目录名。

### 3.3 客户端 IndexedDB

- 数据库：`workloom-preferences`，对象仓库：`preferences`，键：`ui`。
- 仅存 UI 偏好：`locale`、`theme`、`fontSize`、`reasoningEnabled`、`reasoningEffort`。
- 旧记录缺字段时按默认值回填（暗色主题、14 px）；启动时在 `initI18n` 中调用 `applyUiAppearance`，将主题写入 `<html data-theme>`、字号写入 `--ui-font-size` 后再渲染 React，避免已保存的亮色主题出现明显闪烁。
- 使用原生 IndexedDB 的 Promise 封装，失败时回退到内存默认值，不阻塞应用启动。
- **禁止使用 localStorage / sessionStorage 保存用户数据或偏好**；会话仅由 HttpOnly Cookie 承载。
- 未来知识库的大文件二进制与索引缓存可使用 IndexedDB，但需在数据 Schema 升级时做迁移。

### 3.4 敏感数据

- 模型 API Key、MCP env/headers 属于本地机密，只在本地 JSON 中明文保存，界面与 API 只返回掩码/存在标记。
- 严禁在日志、错误响应、测试快照或前端状态中输出完整密钥。
- GitHub access token 只存在于 Device Flow 内存流程中，用户资料获取后即丢弃。
- Google access token 只存在于授权码交换后的内存流程中，用于一次 `openid email profile` userinfo 读取后即丢弃；不请求 refresh token，不写入会话、用户文件或日志。
- MCP stdio 子进程环境只使用 SDK 提供的默认安全环境 + 用户配置，避免继承本地服务进程的环境密钥。

## 4. 认证与会话规范

### 4.1 GitHub Device Flow

1. `POST /api/auth/github/start`：服务端调用 `POST {GITHUB_OAUTH_BASE}/login/device/code`，参数 `client_id`、`scope=read:user`；保存 `device_code` 于内存 flow 表（5–15 分钟过期）；仅返回 `flowId`、`userCode`、`verificationUri`、`expiresIn`、`interval`。
2. `POST /api/auth/github/poll`：服务端用 `flowId` 找到 `device_code`，调用 `POST {GITHUB_OAUTH_BASE}/login/oauth/access_token`（`grant_type=urn:ietf:params:oauth:grant-type:device_code`）；处理 `authorization_pending`、`slow_down`、`expired_token`、`access_denied`。成功后调用 `GET {GITHUB_API_BASE}/user`，要求返回数字 `id`。
3. 创建/更新用户、生成随机会话令牌、保存摘要、设置 Cookie、返回公开用户资料与认证选项。
4. `PUT /api/auth/github/config`（登录页首次配置）：仅在 `authMode=github` 且当前没有 Client ID 时可用；校验公开 Client ID（8–128 位字母、数字或 `. _ -`），以原子 JSON 写入 `<dataDir>/auth-config.json`（`schemaVersion: 1`，文件仅含公开 Client ID），随后更新内存中的 OAuth 配置，立即启用 `/github/start` 与 `/github/poll`，无需重启。已配置时返回 409 `GITHUB_ALREADY_CONFIGURED`；demo 模式返回 403 `GITHUB_SETUP_UNAVAILABLE`；写入失败返回 500 `AUTH_CONFIG_WRITE_FAILED`。该接口与其他 `/api/auth/*` 一样受 Host 和 Origin/`Sec-Fetch-Site` 校验保护。
5. 启动时 `loadConfig` 按“非空 `GITHUB_CLIENT_ID` 环境变量/`.env` > `auth-config.json`”的顺序解析 Client ID；缺失、损坏、不支持版本或非法 Client ID 的文件被忽略并记录通用警告，登录页回到未配置状态并可重新保存。
6. Client ID 是公开标识，不是密钥；本项目不使用 Client Secret。部署者必须在 GitHub OAuth App 中启用 Device Flow。
7. 为便于测试，`GITHUB_OAUTH_BASE` / `GITHUB_API_BASE` 可配置；生产必须为 GitHub 官方 HTTPS 地址。

### 4.2 Chrome / Google 登录（OAuth 2.0 Authorization Code + PKCE）

1. `POST /api/auth/google/start`：仅在非 demo 模式且配置 `GOOGLE_CLIENT_ID` 时可用。服务端生成随机 `flowId`、单次 `state`、PKCE `code_verifier` 与 S256 `code_challenge`，保存于内存 flow 表（10 分钟 TTL、最多 100 个）；根据 `WORKLOOM_APP_ORIGIN` 或请求 Host 计算回环回调 `http://127.0.0.1:<port>/api/auth/google/callback`，返回 `flowId`、Google 授权 URL、`expiresIn`、`interval`（1 秒）与 `waitTimeoutMs`（默认 120000）。授权 URL 包含 `client_id`、`redirect_uri`、`response_type=code`、`scope=openid email profile`、`state`、`code_challenge`、`code_challenge_method=S256`、`prompt=select_account`，**不包含 client secret**。
2. `GET /api/auth/google/callback`：验证 `state` 对应未过期且仍为 pending 的 flow，并立即消费 state。`access_denied` 标记为 denied；缺失 code 或上游失败标记为 error；成功时以 `application/x-www-form-urlencoded` 向 `{GOOGLE_TOKEN_BASE}/token` 交换 token（`code`、`client_id`、`code_verifier`、`grant_type=authorization_code`、`redirect_uri`；配置了 `GOOGLE_CLIENT_SECRET` 时附带），随后携带 Bearer access token 调用 `{GOOGLE_USERINFO_BASE}/v1/userinfo`。回调只返回静态双语结果 HTML（`no-store`），不设置会话 Cookie、不把 token 或资料放入页面。
3. `POST /api/auth/google/poll`：校验 UUID `flowId`；pending 返回 `{status:"pending"}`；denied/error 返回对应状态并删除 flow；成功则创建/更新 Google 用户（`google:<sub>`、`google-<sub>`）、签发本地会话并设置 HttpOnly/SameSite=Lax Cookie，返回与 GitHub 相同的 `{status:"authenticated", user, authConfig}`；重放返回 `{status:"expired"}`。
4. 上游 token/userinfo 请求设置 15 秒超时；日志只输出 HTTP 状态/错误名，不输出 token、code 或 client secret。`GOOGLE_CLIENT_SECRET` 可选，只从本机环境/`.env` 读取；`GOOGLE_AUTH_BASE` / `GOOGLE_TOKEN_BASE` / `GOOGLE_USERINFO_BASE` 仅供测试覆盖，生产必须是官方 HTTPS 端点；`GOOGLE_LOGIN_WAIT_TIMEOUT_MS`（1000–900000）控制原页面等待授权时长，默认 120000。客户端等待超时后调用停止轮询、恢复登录入口并显示超时/网络提示，不产生会话；超时与失败不得创建会话。

### 4.3 会话

- Cookie 名 `workloom_session`；值 = 32 字节随机数 base64url；HttpOnly；SameSite=Lax；Path=/；Max-Age 30 天；仅当 `WORKLOOM_COOKIE_SECURE=true` 时加 Secure（本地 HTTP 默认不加，反向代理 HTTPS 时必须开启）。
- `sessions.json` 只存 `sha256(token)`、`userId`、时间戳。过期清理在读取会话与启动时进行。
- 认证中间件解析 Cookie → 查会话 → 查用户 → 注入 `req.user`；无有效会话返回 `401 AUTH_REQUIRED`。
- 登出删除当前会话并 `Set-Cookie` 过期；不影响同用户的其他会话。
- 服务端不信任任何请求体/查询参数中的用户标识。

### 4.4 本地预览模式（Demo）

- 仅由 `WORKLOOM_AUTH_MODE=demo` 显式开启，启动日志输出显著警告；生产部署文档禁止启用。
- 两个固定档案 `alex`、`maya`，分别生成 `demo:alex`、`demo:maya` 用户与独立 `demo-*` 数据目录；用于本地体验和自动化 UI 验证。
- 公开认证配置接口明确返回 `demoEnabled`，界面显示“本地预览”标记。

### 4.5 Web 安全

- 默认仅监听 `127.0.0.1`；Host 头仅允许 `localhost`、`127.0.0.1`、`::1` 及配置白名单（DNS Rebinding 防护）。
- 状态变更请求若带 `Origin`，必须与允许来源（请求 Host 或 `WORKLOOM_APP_ORIGIN`）一致；`Sec-Fetch-Site: cross-site` 直接拒绝。
- JSON 请求体上限 1 MB；上传不在 v0.1（Markdown 解析发生在浏览器）。
- 响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Cross-Origin-Opener-Policy: same-origin`、权限策略禁用不需要的设备能力；生产 HTML 带 CSP（允许自身脚本/样式、GitHub 与 `*.googleusercontent.com` 头像域、禁止内联脚本）。
- 本地应用不会开启 CORS；开发期由 Vite 同源代理 `/api` 到本地服务。
- 内置 `http_request` 与连接器在发起请求前必须规范化主机名（移除 FQDN 末尾点），检查已知云元数据主机名，并对字面 IP 与 DNS 全部解析结果阻止链路本地/已知元数据地址（含 IPv4-mapped IPv6）；私有与回环目标按产品设计允许，重定向保持禁用。

### 4.6 Electron 桌面安全

- `BrowserWindow` 必须保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；禁止在渲染进程启用 Node、关闭沙箱或在页面中使用远程内容。
- preload 只通过 `contextBridge` 暴露冻结的静态运行信息（`window.loomworkDesktop`）；不得暴露任意 IPC、文件系统、Shell 或命令执行桥。新增桌面能力必须走最小化、白名单化的 IPC，并记录威胁与测试。
- `setWindowOpenHandler` 拒绝在应用内创建新窗口。普通 `http/https` 外链交给 `shell.openExternal`；仅源为 `https://accounts.google.com`（或显式配置的 `GOOGLE_AUTH_BASE` 源）、路径为 `/o/oauth2/v2/auth`、无内嵌凭据的 http(s) Google 授权 URL 才优先启动系统 Chrome（使用 `LOOMWORK_CHROME_PATH` 或标准安装路径，作为单个参数传给 `spawn`，不经过 shell），找不到 Chrome 时回退 `shell.openExternal`；其它域名/路径按普通外链处理，`will-navigate` 阻止跨源导航。仅 `LOOMWORK_SMOKE_TEST=1` 时在主进程暴露 Chrome 启动记录钩子供 Playwright 冒烟使用，不得在生产设置。
- `session.defaultSession.setPermissionRequestHandler` 与 `setPermissionCheckHandler` 默认拒绝所有权限，只允许受信任应用源（当前窗口同源）的 `clipboard-sanitized-write`（用于登录一次性代码与回答复制）；新增需要权限的 Web API 必须显式评审、加入白名单并测试。
- 主进程启用单实例锁并移除非必要应用菜单；关闭窗口时先中止运行、关闭 MCP 客户端并停止内嵌服务。
- `LOOMWORK_DEV_SERVER_URL` 仅用于开发模式加载 Vite；`LOOMWORK_OPEN_DEVTOOLS=1` 仅用于本地诊断。生产启动不得设置这些变量，也不得启用远程调试端口。
- 桌面启动器与 Electron 冒烟支持用 `LOOMWORK_ELECTRON_PATH`（环境变量或 `.env`）覆盖 Electron 可执行文件；该值必须指向可信的 Electron 运行时，不得由工作区内容在未提示用户的情况下改写。
- 内嵌服务仍只绑定 `127.0.0.1` 随机端口，沿用 Host/Origin 校验、会话 Cookie、CSP 与现有 API 边界；Electron 外壳不会放宽任何服务端安全策略。

## 5. API 规范

### 5.1 约定

- 基础路径 `/api`；请求与响应为 JSON（流式接口除外）；字段使用 `camelCase`。
- 成功：直接返回资源或 `{ items, ... }`；删除成功返回 `204`。
- 失败统一信封：

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Human-readable developer message", "details": "optional" } }
```

- `code` 稳定且可枚举，前端以 `errors.<CODE>` 本地化；`message` 仅作未知错误的兜底，不直接作为主要 UI 文案。
- 输入校验失败：`400 VALIDATION_ERROR`；未认证：`401 AUTH_REQUIRED`；无权限/不属于当前用户：`404 *_NOT_FOUND`（避免泄露其他用户资源是否存在）；冲突：`409 *_NAME_TAKEN` / `CONVERSATION_BUSY`；不存在路由：`404 NOT_FOUND`；超大请求：`413 PAYLOAD_TOO_LARGE`；未知异常：`500 INTERNAL_ERROR`，不返回堆栈。
- 所有 `/api` 响应默认 `Cache-Control: no-store`。

### 5.2 路由清单（v0.1）

| 方法 | 路径 | 认证 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | 否 | 健康检查与版本 |
| GET | `/api/auth/config` | 否 | GitHub / Google / 预览模式可用性与演示档案 |
| POST | `/api/auth/github/start` | 否 | 启动 Device Flow |
| POST | `/api/auth/github/poll` | 否 | 轮询并建立会话 |
| POST | `/api/auth/google/start` | 否 | 启动 Google OAuth（PKCE），返回授权 URL 与 flowId |
| GET | `/api/auth/google/callback` | 否 | Google 回环回调；返回静态结果页，不设置会话 Cookie |
| POST | `/api/auth/google/poll` | 否 | 轮询 Google 授权结果并建立会话 |
| POST | `/api/auth/demo` | 否 | 预览模式登录（仅 demo 模式） |
| GET | `/api/auth/me` | 是 | 当前用户 |
| POST | `/api/auth/logout` | 是 | 登出当前会话 |
| GET/POST | `/api/providers` | 是 | 读取状态 / 新增模型服务 |
| PUT/DELETE | `/api/providers/:id` | 是 | 更新 / 删除模型服务 |
| PUT | `/api/providers/selection` | 是 | 设置当前服务与模型 |
| POST | `/api/providers/test` | 是 | 测试草稿或已保存配置 |
| GET/POST | `/api/mcp` | 是 | 外部服务列表与只读内置条目 / 新增外部服务 |
| PUT/PATCH/DELETE | `/api/mcp/:id` | 是 | 全量编辑 / 开关与自动执行 / 删除 |
| PATCH | `/api/mcp/builtin/tools/:toolName` | 是 | 设置单个内置工具的 `requiresApproval`；未知工具拒绝，服务条目本身仍不可修改 |
| POST | `/api/mcp/:id/reconnect` | 是 | 重连 |
| POST | `/api/mcp/test` | 是 | 连接测试（不落盘、不影响运行态） |
| GET/POST | `/api/skills` | 是 | 列表 / 新增 |
| PUT/DELETE | `/api/skills/:id` | 是 | 部分更新 / 删除 |
| GET | `/api/conversations` | 是 | 会话摘要列表 |
| GET/PATCH/DELETE | `/api/conversations/:id` | 是 | 详情 / 重命名 / 删除 |
| POST | `/api/chat` | 是 | 发起 Agent 运行，返回 NDJSON 事件流 |
| POST | `/api/runs/:runId/approvals/:approvalId` | 是 | 批准或拒绝工具调用 |
| POST | `/api/runs/:runId/cancel` | 是 | 请求停止运行；保持事件流以返回已保存的部分结果 |
| GET | `/api/knowledge` | 是 | 返回知识库占位/规划状态 |

### 5.3 NDJSON 流事件

`POST /api/chat` 响应 `application/x-ndjson; charset=utf-8`，每行一个 JSON 对象：

| 事件 `type` | 负载 | 说明 |
| --- | --- | --- |
| `run_started` | `runId`, `conversationId`, `userMessage` | 运行与已保存的用户消息 |
| `conversation_updated` | `conversation` | 新建或标题更新后的摘要 |
| `thinking_delta` | `delta` | 思考流增量 |
| `text_delta` | `delta` | 正文流增量 |
| `tool_call` | `toolCall`（`id/name/serverName/toolName/arguments/status`） | 工具开始或状态变化 |
| `approval_required` | `approvalId`, `toolCall` | 等待用户审批；同一工具在 `/api/runs/...` 处理 |
| `tool_result` | `toolCallId`, `status`, `resultPreview`, `durationMs` | 工具完成/拒绝/失败 |
| `done` | `message`, `conversation` | 最终保存的助手消息与会话摘要 |
| `cancelled` | `conversation` | 运行在产生任何助手内容之前被停止；不保存空的助手消息 |
| `error` | `code`, `message` | 流开始后的运行错误 |

审批接口：`POST /api/runs/:runId/approvals/:approvalId`，Body `{ "approved": true }`；仅运行所属用户可处理；审批项一次性消费；运行中止/结束后挂起审批自动失效。停止接口：`POST /api/runs/:runId/cancel`，无请求体；服务端中止上游请求、保存已生成部分（标记 `aborted: true`），并尽力通过原事件流发送 `done` 或 `cancelled`；只有该运行所属用户可停止。

### 5.4 Agent 运行规范

1. 校验输入（非空、长度上限）与当前模型；加载/创建会话并先保存用户消息。
2. 构建系统提示：LoomWork 基础角色与诚实原则 + 启用技能目录（标题、描述、标识）+ 内部 MCP 工具策略（仅当存在 MCP 工具时）。
3. 组装工具：`load_skill`（存在启用技能时）+ 已连接 MCP 服务导出的工具。
4. 最多 80 次模型请求。每次流式调用累加正文、思考与工具调用；每次模型请求从发起、等待响应头到响应体读取结束受 60 秒空闲超时约束，每收到一个数据块重置计时器；超时以 `MODEL_TIMEOUT` 错误事件结束并中止上游请求。存在工具调用时顺序执行，再进入下一轮。若模型返回的 `finish_reason` 为 `length` 且没有工具调用，将本段正文追加到助手消息和步骤，并向模型追加一条续写指令（要求从停止处继续且不重复已输出内容），然后进入下一轮；自动续写同样计入 80 次上限。
5. MCP 工具执行前走审批：外部 MCP 服务默认审批（除非该服务 `autoApprove=true`）；内置 MCP 按当前用户的逐工具选择审批，只读查看类默认免审批，写入、删除、网络请求等默认需审批；API 连接器写操作始终审批。拒绝记录为工具结果“用户拒绝”，模型基于此继续回答。
6. 保存助手消息（`content`、`thinking`、工具时间线、供上下文重放的 `steps`、模型名、是否中止、是否达到步数上限 `limitReached`）；流式发送 `done`。达到 80 次上限时不以错误事件结束：保存当前正文、工具时间线与步骤，为未完成的工具调用补齐占位结果，标记 `limitReached: true`，前端在助手气泡内提示用户可发送“继续”。
7. 上下文重放：用户消息 → 助手消息按步骤展开为 OpenAI 的 assistant(`tool_calls`) 与 tool 消息；仅保留最近 20 条 UI 消息；工具结果存储与回传上限 120,000 字符、时间线预览上限 20,000 字符。仅当超过上限时截断，并在内容末尾附带 `[Tool result truncated: <totalChars> characters total; only the beginning is included. Request a narrower range, paginate the result, or add filters to retrieve the rest.]`，不使用无法判断数据是否结束的静默省略号。
8. 系统提示、内部策略与完整历史绝不通过事件或接口返回前端；错误详情对密钥与令牌脱敏。
9. 客户端断开/用户停止：中止上游 fetch；已生成部分尽量保存并标记 `aborted: true`，并为未完成的工具调用补齐“已取消”的工具结果，保证后续上下文可重放；若尚未生成任何助手内容，不保存空的助手消息。

### 5.5 SSE 解析与兼容

- 按行解析 `data:`，兼容 CRLF、跨 chunk 边界与多行事件；忽略注释与 `[DONE]`。
- `delta.content` 为正文，`delta.reasoning_content` 或 `delta.thinking` 为思考。
- `delta.tool_calls` 按 `index` 聚合 `id`、`function.name`、`function.arguments`；一个响应可返回多个工具调用。
- 若上游返回 `application/json`（未按流式响应），解析 `choices[0].message` 作为单块响应。
- 推理强度：`reasoning_effort` 遇 HTTP 400 时去掉该字段重试一次；其余错误抛出并带状态码，详情脱敏截断。

### 5.6 连接测试与超时

- 模型连接：15 秒超时，`max_tokens: 1`，不保存任何测试请求内容。
- MCP 连接/列工具：20 秒；工具调用：60 秒；关闭：单服务最多 3 秒。
- Agent 总运行不设硬超时，依赖用户停止；单次模型流由上游控制，fetch 使用 AbortSignal 与请求取消联动。

## 6. 前端规范

### 6.1 路由与状态

- 客户端不使用 URL 路由：应用由顶层 `App` 挂载顶栏 `AppHeader`，其下根据认证状态显示 `LoginPage` 或 `ChatPage`；`ChatPage` 用 `settingsPage` 状态在右侧内容区切换聊天与六个设置页（`models` / `mcp` / `skills` / `connectors` / `knowledge` / `appearance`），不新增独立 URL 路由。设置页激活时聊天视图（顶栏、消息区、输入区）不渲染，侧栏保留并以 `aria-current="page"` 标记当前入口；“新对话”、选择会话、页头返回（列表视图）或页脚“返回对话”回到聊天。MCP、技能与连接器的新建/编辑视图和连接器引导在所属设置页内切换，页头返回回到列表；工具审批、删除确认与回档确认继续使用 `Modal`/`ConfirmDialog` 对话框。
- 认证状态由顶层 `App` 管理；启动时请求 `/api/auth/me` 与 `/api/auth/config`；任何 API 返回 401 时清理用户状态并回到登录页。
- 数据通过 `lib/api.ts` 访问；组件不直接调用 `fetch`（流式对话由 `streamChat` 封装）。
- `lib/api.ts` 的普通请求默认使用 60 秒 `AbortSignal.timeout`，并与调用方信号组合；超时映射为 `ApiError('REQUEST_TIMEOUT', 504)`。`streamChat` 不使用这 60 秒总超时（长时间流式回答与等待审批是合法状态），而由服务端模型空闲超时与用户取消控制。
- 会话侧栏在桌面端可收起，窄屏转为抽屉；运行中的 Agent 禁用切换/新建/删除，提供明确停止按钮；离开页面时中断连接。
- 通用设置入口位于 `ChatPage` 侧栏底部“知识库”下方分隔线后的“设置”行（图标 + 文字），仅登录后可见，在右侧内容区打开 `AppearanceSettings` 设置页。主题与字号变更立即调用 `applyUiAppearance` 并持久化；语言由设置页中的 `i18n.changeLanguage` 切换，并监听 `languageChanged` 写入 `locale`。顶栏不渲染语言切换，登录页不提供外观设置入口。

### 6.2 国际化

- 字典位于 `src/client/locales/zh-CN.ts` 与 `en-US.ts`，TS 类型由中文词典推导；`i18n.ts` 初始化资源。
- 要求键集完全一致；新增文案必须同时更新两种语言；`tests/unit/i18n.test.ts` 校验缺失键与空值。
- UI 组件不得硬编码用户可见文案（品牌名、语言原生名称、用户输入与模型输出除外）；`aria-label`、`title`、Toast、确认框与错误兜底同样需要翻译。
- `document.documentElement.lang` 随语言切换；`<title>` 与主要标题本地化。
- 服务端不返回面向用户的本地化文案；错误以错误码由前端映射；用户可见文案全部由客户端词典提供。服务端不生成内置技能或本地化技能模板。

### 6.3 样式与组件

- 设计令牌集中在 `styles/tokens.css`，样式按 `base/components/layout/login/chat/pages` 分层；类名采用语义化 BEM 风格（如 `chat-sidebar__header`）。支持深色（默认）与亮色两套主题，亮色通过 `:root[data-theme='light']` 覆盖令牌；交互范围遵循 [ADR-0005](../adr/0005-electron-desktop-shell.md)。
- 字体缩放：`html` 的 `font-size` 来自 `--ui-font-size`，界面 `font-size` 统一使用 `rem`；字号调整即时缩放全部文字，图标尺寸保持独立。侧栏宽度使用 `clamp(280px, 20rem, 380px)` 随字号自适应。
- 侧栏底部在业务配置入口（模型设置 / MCP 服务 / 技能 / 知识库）与通用设置入口之间使用分隔线；通用设置入口必须包含图标和文字。模型、推理强度、默认模型等下拉框统一使用 `Select` 包装（`.select-shell`），由组件绘制箭头并提供一致的悬停、聚焦与禁用状态；不依赖浏览器默认外观。
- 通用组件：`Modal`、`ConfirmDialog`、`Switch`、`Toast`、`Logo`、`Spinner`、`Avatar`、`InlineNotice`、`Select`、`ToolTimeline`，以及 `ModelSettings`、`McpSettings`、`SkillSettings`、`ConnectorSettings`、`KbSettings`、`AppearanceSettings` 六个设置页组件。`Modal` 的默认 `variant="modal"` 保留 Portal、遮罩、滚动锁定、焦点循环与 Esc/恢复焦点行为；`variant="page"` 在右侧内容区原位渲染 `<section role="region">`（`aria-labelledby` 指向页面标题），不使用 Portal、遮罩、滚动锁定或焦点陷阱，提供侧栏开关、返回箭头、独立滚动内容区与固定页脚。六个设置组件的外层均使用 `variant="page"`，其内部的删除/回档确认与对话审批继续使用默认模态弹窗。
- 设置页布局：六个设置页共用一致的全宽内容列，不再使用按页面变化的 `md/lg/xl` 最大宽度；页头、内容区、页脚及表单输入框左右均为 24px 视觉边距。内容滚动容器使用 `scrollbar-gutter: stable`，`Modal` 在页面模式通过 `useLayoutEffect` 测量 `offsetWidth - clientWidth` 得到实际滚动条宽度并写入 `--settings-scrollbar-width`，内容右侧内边距按 `24px - 实际滚动条宽度` 计算，使不同页面在有无竖向滚动条时左右边界一致；`test:ui` 对此几何关系做数值断言。
- 图标按钮必须有 `aria-label` 与可见的悬停/焦点样式；表单输入必须关联 `<label>`。
- 阻断式 `Modal` 使用 Portal 渲染到 `body`，打开时锁定滚动、聚焦首项、Esc 关闭、恢复触发元素焦点，并实现 Tab 焦点循环；页面模式挂载时聚焦页面区域（`preventScroll`），卸载时恢复先前焦点，标题随内部视图（列表/表单/引导）更新。
- `prefers-reduced-motion: reduce` 时关闭非必要动画。
- 图片仅用于用户头像（GitHub 域名）并设置 `referrerPolicy="no-referrer"`；头像失败显示首字母回退。

### 6.4 安全渲染

- 不启用 `rehype-raw`；不把模型输出插入 `dangerouslySetInnerHTML`。
- Markdown 链接统一添加 `target="_blank" rel="noopener noreferrer"`；图片不自动加载外部未知资源（可显示为链接文本）。
- API Key 密码框使用 `autoComplete="off"`，编辑时留空不显示原值。
- 不在 URL 查询参数或 `console` 中放置 Token、API Key 或用户私密数据。

## 7. 代码与协作规范

### 7.1 TypeScript

- `strict: true`、`noUnusedLocals`、`noUnusedParameters`、`noFallthroughCasesInSwitch`、`verbatimModuleSyntax`。
- 优先 `unknown` + 收窄，避免 `any`；外部 SDK 边界可最小化局部断言并注释原因。
- 类型导入使用 `import type`；共享类型集中在 `src/shared/types.ts`。
- 公共函数与复杂逻辑提供简洁英文注释；不写与代码重复的注释。

### 7.2 命名与文件

- 文件：React 组件 PascalCase `.tsx`；其他 kebab/camelCase `.ts`；测试 `*.test.ts`。
- 变量/函数 camelCase，类型/组件 PascalCase，常量 UPPER_SNAKE_CASE。
- 每个模块职责单一；路由文件只做校验、调用服务、序列化。

### 7.3 错误处理

- 服务端业务错误统一抛 `AppError(code, httpStatus, message)`；路由不拼接用户可见文案。
- 禁止空 `catch {}` 吞错；可预期失败需记录或转换为稳定错误。
- 网络请求与工具调用必须设置超时或中止信号。
- 未知错误由集中错误中间件记录（脱敏）并返回 `INTERNAL_ERROR`。

### 7.4 日志

- 仅使用 `console.info/warn/error` 输出结构化、可读的服务端日志；禁止打印请求体、Cookie、Authorization、API Key、env/headers 值。
- 启动日志输出监听地址、数据目录（不含密钥）、认证模式；demo 模式输出警告。

### 7.5 格式与 Lint

- Prettier：单引号、分号、行宽 100、末尾逗号 all、LF。
- ESLint：`@eslint/js` recommended、`typescript-eslint` recommended、react-hooks、react-refresh（仅客户端）。
- 不允许提交带 ESLint error 的代码；warning 应在 PR 中说明或修复。
- `npm run format:check` 必须在 CI 中通过。

### 7.6 Git 与 PR

- 分支：`main` 保护；功能分支 `feat/<scope>`、修复 `fix/<scope>`、文档 `docs/<scope>`。
- 提交信息遵循 Conventional Commits：`feat(auth): ...`、`fix(mcp): ...`、`docs: ...`、`test: ...`、`chore: ...`。
- PR 必须：说明动机与变更、关联 Issue、列出测试命令与结果、涉及界面时附截图、涉及安全边界时说明威胁与缓解。
- 不提交 `.env`、`data/`、`.data*/`、`.tmp/`、用户配置、真实令牌、构建产物。

## 8. 测试规范

### 8.1 分层

| 层级 | 工具 | 覆盖重点 |
| --- | --- | --- |
| 单元 | Vitest | 原子 JSON、路径隔离、OpenAI SSE 解析（分片/推理/工具/JSON 兜底）、Markdown 技能解析、i18n 键一致、字号预设与归一化、密钥掩码/脱敏 |
| 集成 | Vitest + 真实本地 HTTP + 假上游 | GitHub Device Flow、登录页 GitHub Client ID 首次配置与 `auth-config.json` 持久化，以及 Google OAuth（PKCE、loopback 回调、state 单次/无效 state、取消/错误、可选 client secret、sub 隔离）、会话 Cookie、401、两用户隔离、模型服务 CRUD 与测试、MCP API、技能（初始为空、遗留内置记录过滤、CRUD、校验与隔离）、对话流与审批、真实 MCP stdio 工具调用 |
| 构建 | `tsc --noEmit`、`vite build`、`tsup`、`tsup --config tsup.electron.config.ts` | 前后端与 Electron 主进程/预加载类型、生产构建、前端产物不含内部 MCP 策略正文 |
| 浏览器冒烟 | Playwright Core + 无头 Chrome | demo 登录、GitHub 首次配置表单与 `auth-config.json` 写入、GitHub Device Flow 登录页（假上游）、未配置 Google 时可见但禁用的 Chrome 入口与配置/凭据页提示、Chrome / Google 登录页（假上游，双入口、PKCE、自动登录、等待超时提示与恢复）、顶栏无语言下拉与无悬浮设置按钮、侧栏知识库下方的设置行及分隔线、统一自绘下拉框、六个右侧设置页（`role=region`、无弹窗遮罩/对话框、侧栏当前项高亮、页面间直接切换、移动端抽屉收起）、亮/暗主题、CN/EN、字号预设与自定义、真实 MCP 工具审批、持久化、i18n、用户隔离、移动端视口 |
| 桌面冒烟 | Playwright `_electron` + 真实 Electron | 内嵌回环服务、preload 桥、桌面登录页、预览登录与聊天壳；GitHub 模式下的 Device Flow 代码页、外链交由系统浏览器、不新开窗口、自动登录与刷新保持；Google 模式下 Chrome 启动交接、回环回调、不新开窗口、自动登录与刷新保持 |
| 手工验收 | 本地 demo 模式 + Electron / 浏览器 | 真实窗口尺寸、视觉、侧栏设置入口与下拉框、通过设置切换语言、审批弹窗、刷新/重启持久化 |

### 8.2 测试编写规则

- 测试必须使用 `fs.mkdtemp` 创建临时数据目录并在结束后清理；不得读取或污染真实用户数据。
- 所有外部网络使用本地假上游（`127.0.0.1` 随机端口）；禁止在自动化测试中访问真实 GitHub/模型/第三方 MCP。
- 认证测试必须覆盖错误/过期/跨用户路径；涉及密钥的断言必须同时验证响应中不存在明文。
- Agent 测试使用真实 MCP SDK 启动 stdio 测试服务，模型与 GitHub 使用假上游；审批由测试在流读取过程中调用 HTTP 接口完成。
- Electron 冒烟使用隔离数据目录与 demo 模式或本地假 GitHub 上游，不访问真实网络；桌面壳变更必须重新验证 `contextIsolation`、`sandbox`、`nodeIntegration` 与 preload 暴露面。
- 界面偏好测试必须覆盖非法值回退、刷新后保持与亮色主题下的关键界面；偏好只能进入 IndexedDB，不得写入服务端 JSON、localStorage 或 sessionStorage。
- 技能相关测试不得依赖预置模板，必须在用例内自行创建所需技能；须覆盖新用户初始为空以及遗留 `source=builtin` 记录不展示。
- 新功能必须同时添加成功路径、校验失败路径与至少一个安全边界测试。

### 8.3 质量门禁

`npm run check` 等价于：

```text
typecheck → lint → format:check → test → build → build:electron → verify:dist（前端/Electron 产物密钥与策略泄漏扫描）
```

CI 在 push / pull_request 上执行同一命令。任何门禁失败不得合并。

UI 变更额外运行 `npm run test:ui`；登录页或 Device Flow 交互变更额外运行 `npm run test:github-ui`；Chrome / Google 登录变更额外运行 `npm run test:google-ui`；桌面壳变更额外运行 `npm run test:electron`，涉及桌面登录或外链时再运行 `npm run test:electron:github` / `npm run test:electron:google`。它们需要先前的构建产物，浏览器冒烟需要 Chrome/Chromium，Electron 冒烟需要图形环境（无头 Linux 使用 Xvfb）。`verify:dist` 同时检查 `dist/electron/main.cjs`、`preload.cjs` 存在且 preload 桥名称正确。

## 9. 发布与版本

- 版本遵循 SemVer；当前 `0.1.0` 为初始开发版，随后合入 Electron 桌面外壳与交互对齐（见 `CHANGELOG.md` 的 Unreleased）。
- `CHANGELOG.md` 遵循 Keep a Changelog；每次发布更新 `Added / Changed / Fixed / Security`。
- 发布检查：需求验收表、数据 Schema 兼容性（`meta.json` 的 `schemaVersion`）、依赖安全公告、许可证与第三方声明、README 截图更新，以及目标平台打包与打包应用启动冒烟。
- 破坏性数据迁移必须提供只增不减的 migration 与回滚说明。
- 不发布 npm 包；可通过源码运行（`npm run desktop:build && npm run desktop:start`）或未签名的安装包分发：Windows x64 使用 `npm run dist:win` 生成 NSIS 与 zip，macOS 使用 `npm run dist:mac` 生成 x64/arm64 的 dmg 与 zip（必须在 macOS 构建）。后续补充代码签名/公证、自动更新与容器打包。

## 10. 开源治理与安全披露

- 许可证：Apache-2.0；贡献即表示同意按该许可证发布，除非贡献者明确声明。
- 行为准则：Contributor Covenant 2.1 要点纳入 `CODE_OF_CONDUCT.md`。
- 安全漏洞：按 `SECURITY.md` 私下通过 GitHub Security Advisory 报告，不在公开 Issue 披露利用细节。
- 依赖更新：Dependabot 或人工月度审查；升级 MCP SDK、Express、React、Vite 主版本需跑完整门禁与手工验收。
- 发布者：仓库维护者在 GitHub Releases 发布附校验和的源码包；不包含任何用户数据或密钥。

## 11. Definition of Done

一个需求只有同时满足以下条件才算完成：

1. 产品方案中对应验收标准已满足。
2. 通过类型检查、Lint、格式检查、相关自动化测试与构建。
3. 更新了必要的双语文案、README/文档与变更日志。
4. 不引入新的密钥泄漏、跨用户访问或静默数据覆盖风险；边界输入有校验。
5. 涉及 UI 时在桌面与窄屏手工验证并保留截图（如适用）。

## 12. 需求映射（实现后核对）

| 需求域 | 主要实现 | 主要测试 |
| --- | --- | --- |
| AUTH | `server/auth/*`、`routes/auth.ts` | `tests/integration/auth.test.ts` |
| MODEL / CHAT | `server/providers/*`、`server/chat/*`、`routes/chat.ts` | `tests/integration/agent.test.ts`、`tests/unit/openai.test.ts` |
| MCP | `server/mcp/*`、`routes/mcp.ts` | `tests/integration/mcp.test.ts` |
| PROMPT | `src/server/chat/prompt-policy.ts` | `tests/unit/prompt-isolation.test.ts`、`scripts/verify-dist.mjs` |
| SKILL | `server/skills/*`、`shared/skill-markdown.ts` | `tests/integration/skills.test.ts`、`tests/unit/skill-markdown.test.ts` |
| KB | `routes/knowledge.ts`、`client/components/KbSettings.tsx` | API 断言 + 手工验收 |
| I18N | `client/locales/*`、`client/lib/i18n.ts` | `tests/unit/i18n.test.ts` |
| DATA | `server/storage/*`、`client/lib/prefs.ts` | `tests/unit/json-store.test.ts`、手工刷新验收 |
| UX-03 / UX-04 | `client/styles/*`、`client/components/Select.tsx`、`client/components/AppearanceSettings.tsx`、`client/lib/prefs.ts`、`client/lib/appearance.ts`、`client/pages/ChatPage.tsx`、`shared/appearance.ts` | `tests/unit/preferences.test.ts`、`scripts/ui-smoke.mjs`、截图验收 |
| DESKTOP | `src/electron/*`、`scripts/run-electron.mjs`、`tsup.electron.config.ts` | `npm run build:electron`、`npm run test:electron`、`verify:dist` |
| OSS | 根目录文档、`.github/` | CI、`npm run check`、`npm run test:ui`、`npm run test:electron`、人工审查 |
