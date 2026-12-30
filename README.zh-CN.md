# LoomWork

**本地优先的开源桌面 AI 工作台。** 自带模型，连接 MCP 工具，把现有 HTTP API 变成带审批的 Agent 工具，按需加载技能，把数据留在自己的机器上。LoomWork 使用 Electron + React + TypeScript，主进程内嵌本地回环服务；同时保留浏览器模式。

[English](./README.md) · [产品方案](./docs/zh-CN/01-product-spec.md) · [工程规范](./docs/zh-CN/02-engineering-standards.md) · [AI 工作台可执行方案](./docs/zh-CN/03-ai-workbench-plan.md)

![LoomWork 桌面窗口](./docs/assets/desktop-chat.png)

## 为什么做 LoomWork

很多 AI 客户端停留在聊天层；真正的工作需要工具、权限、记忆，以及一条诚实的 Agent 能力边界。LoomWork v0.1 先交付一条可信的本地 Agent 基座：

- **本地优先**：会话、模型密钥、MCP 配置与技能按用户保存为本地 JSON；界面偏好保存在 IndexedDB。无数据库、无遥测、不依赖自建云端。
- **清晰的身份边界**：支持 GitHub OAuth Device Flow 与 Chrome / Google OAuth 登录；公开客户端使用 PKCE，Google token 不落盘；本地数据按不可变的 GitHub 数字 ID 或 Google `sub` 归属，用户名/邮箱修改也不会丢数据。
- **工具必须经许可**：外部 MCP 工具默认逐次审批，只有用户明确为某服务开启自动执行才会跳过审批；API 连接器写操作始终需要审批。内置 MCP 工具按工具逐个设置审批：只读查看类默认免审批，写入、删除、网络请求等默认需要审批。用户拒绝会如实回传给模型。
- **现有 API 不改代码即可成为工具**：导入 OpenAPI 或 Swagger 文档创建连接器。读接口可提供给 Agent；写接口默认关闭，启用后每次都需要审批，审批窗口展示字段修改前后，提交前核对当前资源，写后回读验证，并保留可审计的限时回档路径。
- **从核心开始开源**：Apache-2.0、严格 TypeScript、中英双语、自动化测试与文档。

## 功能状态

| 模块 | v0.1 状态 | 说明 |
| --- | --- | --- |
| GitHub 身份 | 已实现 | Device Flow，仅 `read:user`；HttpOnly Cookie；服务端只保存会话令牌摘要；不持久化 GitHub access token |
| Chrome / Google 登录 | 已实现（需配置） | 登录页始终显示 **使用 Chrome 登录 / Continue with Chrome**（未配置时禁用并在按钮下提示设置 `GOOGLE_CLIENT_ID`）：Google OAuth 2.0 Authorization Code + PKCE，系统 Chrome 打开 Google 授权页，经 `127.0.0.1` 回环回调与原页面轮询完成登录；按 Google `sub` 隔离数据；不持久化 access token |
| 本地预览模式 | 已实现（显式开启） | 两个隔离的本地档案，用于体验与 UI 测试；未设置 `WORKLOOM_AUTH_MODE=demo` 时绝不启用 |
| 模型设置 | 已实现 | DeepSeek / OpenAI / Ollama / OpenRouter 预设、Base URL、只写 API Key、模型列表、默认模型、连接测试、流式对话与推理强度降级。在右侧内容区的设置页中编辑当前活动配置；后端多服务商 API 与存储格式保留 |
| 外部 MCP 服务 | 已实现 | stdio / Streamable HTTP / SSE；工具发现、状态与重连；密钥掩码；真实工具调用 |
| 内置 MCP | 已实现 | 固定的本地 **LoomWork 内置 MCP**，不能编辑、停用、删除，也不能开启服务级自动审批。17 个工具按当前账号逐个保存审批设置：只读查看类默认免审批，写入、删除、网络请求等默认需要审批。工具覆盖每用户工作区文件、受限 HTTP 请求、API 连接器与技能管理；连接器凭据以及敏感请求头、查询参数和 JSON 字段在审批视图与对话历史中脱敏 |
| 工具审批 | 已实现 | 执行前审批、拒绝后继续、外部 MCP 可按服务开启自动执行、内置 MCP 逐工具审批开关、一次性审批；API 连接器写操作始终需要审批 |
| API 连接器 | 已实现（首版） | 导入 OpenAPI 3.x / Swagger 2.0 的 JSON/YAML 并测试连接，把接口作为 Agent 工具。每个连接器单独一个标签页，卡片与变更审计只展示当前标签页对应的内容。四步新手引导只在首次空列表进入时自动展示一次，之后可从设置页随时重新打开。读能力默认启用，写能力默认关闭；凭据加密保存且永不回传。每次写入经字段级预览、审批、提交前状态复核、写后回读验证、审计，并在完全可映射且连接器未变化时支持 24 小时内回档。首版仅支持 JSON 请求体，认证支持无需认证、Bearer 和自定义请求头 |
| 工具使用策略 | 已实现（内部化） | 工具调用规范只在本地服务端注入模型，覆盖外部 MCP、内置 MCP 与连接器工具；无界面/API 入口，不写入会话、不返回前端 |
| 技能 | 已实现 | 新建、编辑、启停、删除、导入/导出 `SKILL.md`；目录注入 + `load_skill` 按需加载；不预置内置技能模板 |
| 知识库 | 仅入口 | 明确标记“待开发”；不提供伪装的上传、检索或注入 |
| 对话 | 已实现 | 桌面形态：44px 顶栏、280px 会话侧栏、欢迎建议、模型选择、深度思考工具栏、流式正文/思考、工具时间线、审批、停止生成并保存部分结果；界面支持新建/切换/删除会话（重命名 API 保留） |
| 国际化 | 已实现 | 简体中文 / 英文完整覆盖；错误码与日期本地化；语言选择持久化 |
| 外观与通用设置 | 已实现 | 已登录侧栏底部“知识库”下方分隔线后的独立 **设置** 行（图标 + 文字）在右侧内容区打开设置页：亮色 / 暗色主题（默认暗色）、CN / EN 语言、通用字体大小 12/14/16/20/24 px 预设及 10–32 px 自定义整数；顶栏语言切换已移除，语言在设置中调整；修改即时生效并保存到 IndexedDB |
| 持久化 | 已实现 | 每用户本地 JSON 原子写入；浏览器 IndexedDB 仅保存界面偏好；JSON 与 IndexedDB 是仅有的存储 |
| 桌面外壳 | 已实现 | Electron 45 窗口启动同一套本地服务（随机回环端口）；渲染进程启用沙箱、最小预加载桥；外链交由系统浏览器打开；浏览器模式保留 |

![LoomWork 工具审批界面](./docs/assets/chat-approval.png)

更多界面：[Electron 登录窗口](./docs/assets/desktop-login.png) · [Electron 对话外壳](./docs/assets/desktop-chat.png) · [Electron Device Flow 登录（假上游）](./docs/assets/desktop-github-login-device.png) · [Electron Chrome 登录入口（假上游）](./docs/assets/desktop-google-login.png) · [登录页](./docs/assets/login.png) · [GitHub Device Flow 登录（假上游）](./docs/assets/github-login-device.png) · [未配置 Google 时的 Chrome 登录提示](./docs/assets/login-chrome-unconfigured.png) · [Chrome / Google 登录入口](./docs/assets/google-login.png) · [Google 登录回调成功页](./docs/assets/google-login-success.png) · [Google 登录等待超时提示](./docs/assets/google-login-timeout.png) · [欢迎页](./docs/assets/chat-welcome.png) · [模型设置页](./docs/assets/model-settings.png) · [含内置 MCP 的 MCP 服务页](./docs/assets/mcp-settings.png) · [内置 MCP 逐工具审批](./docs/assets/mcp-builtin-settings.png) · [API 连接器标签页](./docs/assets/connector-tabs.png) · [API 连接器页](./docs/assets/connector-settings.png) · [API 连接器新手引导](./docs/assets/connector-guide.png) · [引导第 4 步](./docs/assets/connector-guide-rollback.png) · [连接器导入表单](./docs/assets/connector-form.png) · [连接器审批预览](./docs/assets/chat-connector-approval.png) · [连接器变更审计](./docs/assets/connector-change.png) · [连接器回档后](./docs/assets/connector-rolled-back.png) · [技能页](./docs/assets/skill-settings.png) · [知识库页](./docs/assets/kb-settings.png) · [外观设置页（暗色）](./docs/assets/appearance-settings.png) · [外观设置页（亮色）](./docs/assets/appearance-settings-light.png) · [移动端设置页](./docs/assets/settings-mobile.png) · [亮色主题](./docs/assets/chat-light.png) · [亮色主题 24px](./docs/assets/chat-light-24.png) · [亮色主题对话](./docs/assets/chat-light-messages.png) · [回答与工具时间线](./docs/assets/chat.png) · [中文界面](./docs/assets/chat-zh.png) · [移动端](./docs/assets/chat-mobile.png)

## 快速开始

### 环境要求

- Node.js **22.12 或更高**
- npm 10+
- 可用的桌面会话；无头 Linux 需在 Xvfb 下运行 Electron
- 可选：Chrome / Chromium，用于 UI 冒烟测试（浏览器模式也可用最新版 Chrome、Edge、Firefox、Safari）

### 1. 安装

```bash
npm ci
```

### 2. 不配置 GitHub，直接体验桌面应用

本地预览必须显式开启，数据目录也彼此隔离。启动 Electron 开发窗口：

```bash
npm run dev:demo
```

该命令先构建 Electron 主进程/预加载产物，再启动 API（`http://127.0.0.1:8787`）与 Vite（`http://localhost:5173`），最后打开加载 Vite 渲染层的 Electron 窗口。数据保存到 `.data/demo`，提供 `Alex Chen` 与 `Maya Lin` 两个本地档案。通过侧栏底部的 **Models** 打开模型设置，可配置任意 OpenAI 兼容服务；连接测试会真实请求你填写的 `/chat/completions`。侧栏“知识库”下方分隔线后的独立 **设置** 行打开 **显示与通用设置**，可切换主题、语言和通用字体大小。

以构建后的桌面应用方式运行：

```bash
npm run desktop:build
npm run desktop:start:demo
```

生产模式的桌面入口会在随机回环端口启动内嵌本地服务，并加载构建后的渲染层。此演示脚本的数据目录为 `.data/desktop-demo`（桌面默认使用 Electron 用户数据目录）。

浏览器模式仍然可用：

```bash
npm run dev:web:demo                  # Vite + API，打开 http://localhost:5173
npm run build && npm run start:demo   # 构建后的单服务，打开 http://127.0.0.1:8787
```

> **不要在不可信网络或公网启用预览模式。** 它只是本地体验入口，不是认证机制。

### 3. 接入 GitHub 登录

可以在登录页直接配置（本地桌面使用推荐），也可以用环境变量配置（适合部署自动化）。

**方式 A — 登录页配置**

1. 在 GitHub **Settings → Developer settings → OAuth Apps** 新建 OAuth App，并开启 **Device Flow**。LoomWork 只使用公开的 **Client ID**，不需要 Client Secret 或回调地址。
2. 以正常 GitHub 模式启动 LoomWork（不是预览/demo 模式），并确保没有设置非空的 `GITHUB_CLIENT_ID`。
3. 在登录页填写 **GitHub Client ID**，点击 **保存并启用 GitHub 登录**。输入会校验后以原子方式写入 `<dataDir>/auth-config.json`，并立即启用 GitHub 登录，无需重启。界面见 [github-setup.png](./docs/assets/github-setup.png)。

**方式 B — 环境变量配置**

按上述步骤创建 OAuth App（或使用已有 App）并开启 **Device Flow**，然后：

1. 从模板创建本地环境文件：

   ```bash
   cp .env.example .env
   ```

2. 把 OAuth App 中公开的 **Client ID** 填入 `.env`：

   ```bash
   GITHUB_CLIENT_ID=你的公开ClientID
   ```

3. 正常启动：

   ```bash
   npm run dev                                  # Electron 窗口 + Vite + API
   # 或构建桌面应用：
   npm run desktop:build && npm run desktop:start
   # 或运行浏览器版工作台：
   npm run build && npm start
   ```

应用只申请 `read:user` 权限。GitHub access token 仅用于读取一次公开资料，不返回浏览器、不落盘、登录后即丢弃。桌面版中 Device Flow 的验证链接会通过系统浏览器打开。非空的环境变量或 `.env` 中的 `GITHUB_CLIENT_ID` 优先于登录页保存的值。页面保存的 Client ID 是公开标识，位于 `<dataDir>/auth-config.json`，文件中不包含 Client Secret 或 access token。以后如需修改页面保存的 ID，请编辑或删除 `auth-config.json`；只有尚未配置 Client ID 时登录页才显示配置表单。Device Flow 协议、首次配置表单、文件持久化与本地会话链路均已使用本地假 GitHub 上游完成自动化验证；**真实 GitHub 授权需要部署者提供自己的公开 Client ID**，仓库不内置任何 Client ID 或密钥。全部配置项见 [`.env.example`](./.env.example)。

### 4. 接入 Chrome / Google 登录（可选）

登录页始终显示 **使用 Chrome 登录 / Continue with Chrome**，与 GitHub 登录并存。配置 Google OAuth 前该按钮为禁用状态，按钮下方会提示在 `.env` 中设置 `GOOGLE_CLIENT_ID`（Desktop app）；配置后按钮可点击：

1. 在 [Google Cloud Console](https://console.cloud.google.com/) 的 **APIs & Services → OAuth consent screen** 配置同意屏幕（按需选择 External/Internal），并添加 `openid`、`email`、`profile` 范围。
2. 在 **Credentials → Create credentials → OAuth client ID** 创建客户端，应用类型选择 **Desktop app**。
3. 把 Client ID 写入 `.env`：

   ```bash
   GOOGLE_CLIENT_ID=你的DesktopClientID
   # Google 的 Desktop app 客户端在部分场景会要求 token 交换携带 client_secret；
   # 若出现该提示，再把 Google 提供的 Client Secret 写入本机 .env：
   # GOOGLE_CLIENT_SECRET=你的DesktopClientSecret
   ```

4. 重启应用后点击 **使用 Chrome 登录**。桌面版会优先在系统 Chrome 打开 Google 授权页；在 Google 页面完成授权后，Chrome 回跳本地回环回调页，LoomWork 页面自动完成登录。未找到 Chrome 时回退到系统默认浏览器；可用 `LOOMWORK_CHROME_PATH` 指定 Chrome 路径。浏览器模式会在当前浏览器的新标签页打开。
5. 登录页默认最多等待授权 120 秒；若 Chrome 中页面无法打开或一直未完成授权，会自动停止等待、关闭等待面板并提示检查网络/VPN/代理，登录按钮恢复可用。等待时长可通过 `GOOGLE_LOGIN_WAIT_TIMEOUT_MS`（1000–900000 毫秒）调整。

Google 流程采用 OAuth 2.0 Authorization Code + PKCE（S256），回调地址为 `http://127.0.0.1:<本地端口>/api/auth/google/callback`，Desktop app 客户端无需额外配置外部域名。回调页只展示登录结果，不接收或保存 Google access token；token 仅在内存中用于读取一次 `sub`、邮箱、姓名与头像，随后丢弃。LoomWork 的本地会话仍由本服务通过轮询响应设置 HttpOnly / SameSite=Lax Cookie，用户数据按不可变 Google `sub` 保存在 `google-<sub>` 目录。真实 Google 授权需要你提供自己的 OAuth Client ID；仓库不包含任何 Google 凭据。Google 同意屏幕、项目配额与账号安全由 Google 管理。未配置时登录页的禁用 Chrome 按钮下方会直接说明获取与配置步骤，并可打开 Google Cloud Console 凭据页面。

### 5. 把现有 API 接入为 Agent 工具

首次打开且连接器列表为空时，LoomWork 会自动展示四步新手引导：准备 API 文档、添加并测试连接器、在对话中调用、查看验证与回档。看过之后本机会记住，不再自动弹出；之后可以随时点击设置页中的 **新手引导** 重新查看。走完最后一步点击 **开始添加连接器** 会直接进入表单。截图见 [引导第 1 步](./docs/assets/connector-guide.png) 与 [引导第 4 步](./docs/assets/connector-guide-rollback.png)。

1. 在已登录侧栏底部打开 **API 连接器**，选择 **添加连接器**。
2. 填写基础地址，选择认证方式（**无需认证**、**Bearer 令牌**或**自定义请求头**），填写凭据，并粘贴或载入 OpenAPI 3.x / Swagger 2.0 的 JSON 或 YAML 文档。无法表示的接口会以导入提示列出，不会被静默丢弃。
3. 保存后点击 **测试**。连接测试会调用一个无必填参数的只读接口。
4. 每个连接器显示在自己的标签页中。读操作默认提供给 Agent；写操作会保持隐藏，直到你在当前连接器的卡片中逐个启用。卡片与下方的 **变更审计** 都只属于当前标签页。
5. 在对话中提出操作请求。写操作会弹出审批窗口，展示请求方法/路径、字段修改前后、回读接口和是否可回档。批准后 LoomWork 会先再次读取资源，再提交写入，然后回读验证，并把结果记入该连接器的 **变更审计**。点击 **回档** 会用同样方式写回记录中的旧值并验证恢复结果。

**首版范围与边界**

- 支持文档：OpenAPI 3.x 与 Swagger 2.0，JSON 或 YAML。支持请求：HTTP + JSON 对象请求体（顶层字段映射为工具参数）、原始类型的路径/查询/请求头参数，以及无需认证、Bearer 或自定义请求头认证。响应验证识别 `data` 中的资源对象或响应根对象。
- 首版不包含：multipart/文件上传、OAuth 流程或外部令牌代理、GraphQL/SOAP/gRPC、领域编排、RBAC/策略包、企业共享凭据或团队网关。Cookie/formData 参数、非 JSON 请求体、`oneOf`/`anyOf` 组合请求体、带请求体的 GET/HEAD 会带导入提示跳过。
- 验证链接由导入器自动规划：对非 DELETE 写操作，寻找必填输入是写操作必填输入子集的只读接口，并优先路径最接近的接口。响应字段改名或被转换、回读对象缺少字段、或没有可用回读接口时，写入会标记为**未验证**，并且不提供回档。
- 只有每个变更字段都有可比较旧值、连接器与相关能力仍启用且未变化、回读验证成功、且未超过 24 小时回档窗口时，才提供回档。回档会先核对当前值再写入，并验证恢复结果。失败会记录为失败变更，不会静默重试。
- 连接器凭据使用 AES-256-GCM 加密保存，不返回给界面或 HTTP API。设置 `LOOMWORK_CONNECTOR_SECRET_KEY` 可提供固定的 32 字节密钥；未设置时 LoomWork 在用户数据目录生成本地密钥文件。
- 删除连接器，或改变其地址、认证或相关接口形态后，旧变更将不可回档。已删除连接器的审计记录仍保留在带“已删除”标识的历史标签页中，但回档按钮会被禁用。待审批动作绑定已准备的参数和连接器配置，两者任一变化都会使审批失效。

### 6. 打包 Windows 与 macOS 应用

LoomWork 使用 [electron-builder](https://www.electron.build/) 生成可分发的桌面安装包。需要 Node.js 22.12+，并先执行 `npm ci` 安装依赖：

```bash
npm run dist:win   # Windows x64：NSIS 安装程序 + zip
npm run dist:mac   # macOS x64 + arm64：dmg + zip；必须在 macOS 上运行
```

| 平台 | 写入 `release/` 的产物 |
| --- | --- |
| Windows x64 | `LoomWork-0.1.0-win-x64-setup.exe`（NSIS 向导式安装程序：默认按当前用户安装、可更改安装目录、创建桌面与开始菜单快捷方式、卸载时保留用户数据）和 `LoomWork-0.1.0-win-x64.zip` |
| macOS x64 / arm64 | `LoomWork-0.1.0-mac-x64.dmg`、`LoomWork-0.1.0-mac-arm64.dmg` 及对应的 `.zip` |

两个命令都会先构建渲染层与 Electron 产物，再以 `--publish never` 运行 electron-builder，输出到被 Git 忽略的 `release/` 目录。配置位于 [electron-builder.json](./electron-builder.json)；[build/icon.png](./build/icon.png)（1024×1024）由 electron-builder 转换为 Windows 与 macOS 应用图标。Windows 产物需在 Windows 构建，macOS 产物需在 macOS（本机 Mac 或 macOS CI）构建；macOS 分别构建 x64 与 arm64，不是 Universal 通用二进制。仓库不包含 Release CI 或自动更新通道。

在 Windows 上，请将应用安装或解压到仅含 ASCII 字符的路径。当应用路径包含非 ASCII 字符（例如中文用户名）时，Electron 45 可能无法启动；NSIS 安装程序支持在安装向导中更改安装目录。

如果本地构建位于受限或沙箱工作区内，生成的文件可能继承 **Low** 完整性级别（`icacls <文件>` 会显示 `Mandatory Label\Low Mandatory Level`）。Windows 会以低完整性启动这样的安装程序，可能导致安装失败或静默退出。运行前请把安装包和 zip 复制到普通目录（如桌面或下载文件夹；复制会去除继承的标签）。本地构建也可以对生成的安装包执行 `icacls <安装包路径> /setintegritylevel Medium` 提升标签。这只会影响受限工作区中的本地构建，不影响应用代码或正常下载。

首次构建会下载 Electron 运行时以及 NSIS/winCodeSign 工具。若 GitHub Release 下载缓慢或被阻断，可设置 `ELECTRON_MIRROR`（例如 `https://npmmirror.com/mirrors/electron/`）与 `ELECTRON_BUILDER_BINARIES_MIRROR`（例如 `https://npmmirror.com/mirrors/electron-builder-binaries/`）后重试。镜像属于可选的第三方下载源，请使用你信任的来源。

默认产物**未签名**。Windows SmartScreen 可能提示风险，macOS Gatekeeper 在常规分发前需要 Developer ID 签名与公证。请通过 electron-builder 的标准环境变量提供你自己的凭据：Windows `.pfx` 或 macOS `Developer ID Application` 证书使用 `CSC_LINK` + `CSC_KEY_PASSWORD`；发布时进行 Apple 公证还需 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`（或 App Store Connect API Key 变量）等。仓库不包含证书、凭据、签名脚本或发布令牌。

配置不会写入安装包。GitHub 的公开 Client ID 可在登录页填写，并保存到已安装应用数据目录中的 `<dataDir>/auth-config.json`（无需重启）。桌面主进程也会读取进程环境变量与工作目录中的 `.env`；安装后的应用请通过系统/用户环境变量设置可选的 Google 凭据（或从包含 `.env` 的目录启动）。非空的 `GITHUB_CLIENT_ID` 环境变量优先于页面保存的值。在打包版本中本地体验可设置 `WORKLOOM_AUTH_MODE=demo`（可选 `WORKLOOM_DATA_DIR`）。切勿把真实凭据放入仓库、安装包或共享构建产物。

### 启动失败时

- 桌面启动器与 Electron 冒烟默认使用 `node_modules` 里的 Electron。若 Electron 启动后立即退出且没有任何输出，先运行 `node scripts/run-electron.mjs --version`，正常应打印 Electron 版本。若不能，请在 `.env` 中把启动器指向一个可信的 Electron 45 可执行文件：

  ```bash
  LOOMWORK_ELECTRON_PATH=C:/path/to/electron.exe
  ```

  启动器与全部 Electron 冒烟都会从环境变量或 `.env` 读取该值。可以把项目的 Electron 运行时复制到不受限的目录后再指向它。Windows 上请把运行时放在仅含 ASCII 字符的路径下：工作区路径含非 ASCII 字符时，Electron 可能立即退出。
- 开发模式与单服务浏览器模式的本地 API 使用 `8787` 端口，Vite 使用 `5173`。出现端口占用错误通常表示有旧的 LoomWork 服务仍在运行；先停止它，或改用其他 `WORKLOOM_PORT`。构建后的桌面命令（`desktop:start`、`desktop:start:demo`）内嵌服务会自行选择空闲回环端口，不占用 8787。
- 如果界面一直停在“正在加载…”：普通本地请求会在 60 秒后超时并提示“本地服务响应超时”；模型输出在 60 秒内没有任何数据时会停止等待并提示“模型服务长时间没有响应”。若 GitHub 登录在约 15 秒后提示“无法连接 GitHub，请检查网络或代理后重试。”，说明当前网络无法访问 `github.com:443`，请检查网络、VPN 或代理（桌面内置服务不会自动继承仅浏览器使用的代理）。
- 无头 Linux 请在 `xvfb-run` 下运行 Electron。

### 配置项

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `WORKLOOM_HOST` | `127.0.0.1` | 浏览器/单服务模式的监听地址；桌面壳始终只绑定随机回环端口 |
| `WORKLOOM_PORT` | `8787` | 浏览器/单服务模式端口；桌面壳会选取空闲回环端口 |
| `WORKLOOM_DATA_DIR` | 桌面：Electron 用户数据目录；Web：`~/.workloom` | JSON 数据目录；相对路径相对进程工作目录解析 |
| `GITHUB_CLIENT_ID` | 未设置 | 公开的 GitHub OAuth App Client ID（需开启 Device Flow）；非空时优先于登录页写入 `auth-config.json` 的值 |
| `GOOGLE_CLIENT_ID` | 未设置 | Google OAuth Desktop app 的公开 Client ID；设置后登录页显示 Chrome / Google 登录 |
| `GOOGLE_CLIENT_SECRET` | 未设置 | 可选；Google Desktop app 客户端 token 交换需要的 Client Secret，只保存在本机环境或 `.env`，不返回浏览器、不落盘到用户数据 |
| `WORKLOOM_AUTH_MODE` | `github` | 仅本地预览时设为 `demo` |
| `WORKLOOM_COOKIE_SECURE` | `false` | 通过 HTTPS 提供服务时设为 `true` |
| `WORKLOOM_APP_ORIGIN` | 当前请求 Host | 允许发起状态变更请求的精确 Origin |
| `WORKLOOM_ALLOWED_HOSTS` | 仅回环地址 | 额外允许的 Host 名称 |
| `LOOMWORK_ELECTRON_PATH` | electron 包自带二进制 | 可选的 Electron 45 可执行文件绝对路径，供桌面启动器与 Electron 冒烟使用；可从环境变量或 `.env` 读取 |
| `LOOMWORK_CHROME_PATH` | 自动查找标准 Chrome 安装路径 | 可选的 Chrome 可执行文件绝对路径；桌面版 Chrome 登录优先使用它，未找到则回退默认浏览器 |
| `GOOGLE_LOGIN_WAIT_TIMEOUT_MS` | `120000` | 检测前端等待浏览器授权的最长时间（1000–900000 毫秒）；超时后自动结束等待并提示网络/代理问题 |
| `LOOMWORK_CONNECTOR_SECRET_KEY` | 每用户生成的密钥文件 | 可选的 32 字节 base64 或 64 位十六进制密钥，用于加密保存 API 连接器凭据；密钥丢失后已保存凭据不可恢复 |

Google 登录的测试/开发覆盖项：`GOOGLE_AUTH_BASE`（默认 `https://accounts.google.com`）、`GOOGLE_TOKEN_BASE`（默认 `https://oauth2.googleapis.com`）、`GOOGLE_USERINFO_BASE`（默认 `https://openidconnect.googleapis.com`）。生产环境请使用官方 HTTPS 地址。

## 架构与数据

```text
Electron 主进程
   ├─ 在 127.0.0.1:<随机端口> 启动内嵌 Express 服务
   └─ BrowserWindow（contextIsolation + sandbox，最小 preload）
         │  同源 /api、HttpOnly Cookie、NDJSON 对话事件
         ▼
React SPA（生产为 Vite 构建产物；开发期加载 Vite 开发服务器）
   ▼
内嵌本地 Node 服务（Express，仅回环）
   ├─ GitHub Device Flow 与本地会话
   ├─ 模型服务存储与 OpenAI 兼容流式客户端
   ├─ MCP 管理器（官方 @modelcontextprotocol/sdk）
   ├─ 内置在进程内的 MCP：工作区文件、HTTP 请求、API 连接器与技能管理工具
   ├─ API 连接器网关：OpenAPI 导入、凭据加密、读写工具、回读验证与回档审计
   ├─ Agent 运行时：技能、工具循环、审批、取消
   └─ 每用户 JSON：users/gh-<id>/
   ▼
模型 API · GitHub · 用户配置的 MCP 服务 · API 连接器
```

同一套服务与 SPA 也可以不经过 Electron，直接在浏览器中运行（`npm run dev:web`、`npm start`），仅外壳不同。

### 内置本地 MCP

**MCP 服务** 设置页始终在外部服务上方展示固定的 **LoomWork 内置 MCP** 卡片。它不能编辑、启停、重连或删除，也没有服务级自动审批开关。17 个本地化工具各自带审批开关：只读查看类默认免审批，写入、删除、网络请求等默认需要审批。这些选择按当前账号保存，并应用于之后的 Agent 运行。卡片还会显示当前用户的文件工作区路径。

- **工作区文件**：`files_list`、`files_read`、`files_write`、`files_delete`。文件位于 `<dataDir>/users/<storageKey>/workspace/`，确切路径显示在内置 MCP 卡片中。只接受该目录内的相对路径，绝对路径、越出目录的路径穿越和符号链接都会被拒绝。读写为 UTF-8 文本，大小有界；`files_read` 支持按字符偏移分页。`files_write` 会自动创建缺失的父目录；删除非空目录需要显式设置 `recursive=true`。
- **HTTP 请求**：`http_request` 支持 GET/POST/PUT/PATCH/DELETE/HEAD，可带请求头、原始文本或 JSON 对象请求体，并有有界的超时时间。只接受不含内嵌凭据的 http(s) 地址，阻止链路本地与已知云元数据主机。**不自动跟随重定向**：3xx 响应会连同 `Location` 返回，由 Agent 决定是否再次请求并重新审批。响应有大小限制，过大时会截断并附带元数据。敏感请求头、查询参数和 JSON 字段在审批视图与对话历史中显示为掩码，执行时仍使用模型提供的真实参数。
- 内置 HTTP 请求与连接器请求的目标地址都会做两层校验：规范化主机名（含末尾带点的 FQDN），并检查 DNS 返回的全部地址，阻止链路本地与已知云元数据网段（含 IPv4-mapped IPv6 形式）；仍不跟随重定向。
- **API 连接器管理**：`connectors_list`（连接器与精简后的接口信息）、`connectors_changes`（变更记录，可按连接器过滤）、`connectors_create`、`connectors_update`、`connectors_set_enabled`、`connectors_set_capability_enabled`。新增/修改可用 `specText` 内联传入 API 文档，或用 `specPath` 指定工作区内的文档文件；Bearer/自定义请求头凭据也可以由工具提供，并在审批视图和对话历史中脱敏。通过工具创建或修改连接器会复用界面的导入校验、凭据加密和回档安全规则。首版中删除连接器、连接测试和回档仍只通过界面操作。
- **技能管理**：`skills_list`、`skills_get`、`skills_create`、`skills_update`、`skills_set_enabled`、`skills_delete`。列表不返回完整指令正文，`skills_get` 按 ID 返回完整技能内容。

内置服务在进程内提供，其定义不写入 `mcp-servers.json`；该文件只额外保存每用户的内置工具审批覆盖值。`GET /api/mcp` 继续在 `servers` 中返回外部 MCP 服务，并在单独的 `builtin` 字段返回这个不可变的内置条目；`PATCH /api/mcp/builtin/tools/:toolName` 用于更新单个工具的 `requiresApproval` 选择。

### 本地数据目录

```text
<dataDir>/
├── meta.json
├── users.json
├── sessions.json                  # 只保存令牌 SHA-256 摘要
├── auth-config.json               # 登录页配置的公开 GitHub Client ID（不含密钥）
└── users/
    └── gh-<githubId>/
        ├── providers.json         # 含本地 API Key
        ├── mcp-servers.json       # 外部服务；内置工具审批覆盖值
        ├── skills.json
        ├── connectors.json        # 加密凭据与导入的能力
        ├── connector-changes.json # 写入审计、验证与回档数据
        ├── connector-secrets.key  # 未设置环境变量时生成的每用户密钥
        ├── workspace/             # 内置 MCP 文件工具的每用户工作区
        └── chat/
            ├── conversations.json
            └── messages/<id>.json
```

桌面方式启动时 `<dataDir>` 默认是 Electron 用户数据目录；浏览器与单服务模式默认 `~/.workloom`；`WORKLOOM_DATA_DIR` 可同时覆盖两者。浏览器 IndexedDB（`workloom-preferences`）只保存语言、主题、通用字体大小、深度思考开关、推理强度，以及 API 连接器新手引导是否已展示。**不使用 localStorage / sessionStorage 保存任何业务数据或偏好。**

### 必须了解的安全边界

- 模型 API Key 与 MCP env/headers 是**本地 JSON 中的明文**，请保护好操作系统账户与数据目录。所有 API 响应只返回掩码或存在标记，绝不回传明文。
- API 连接器凭据在本地 JSON 中**加密保存**（AES-256-GCM），不会由 API 返回。未设置 `LOOMWORK_CONNECTOR_SECRET_KEY` 时使用数据目录中的每用户密钥文件；密钥丢失会使这些凭据不可恢复。
- 连接器基础地址只接受 http(s)，拒绝内嵌凭据，并阻止链路本地与已知云元数据地址；不跟随重定向。连接器需要调用本地或内网 API，因此有意允许这些地址；只导入你信任的 API 文档与端点。
- MCP 工具以本机用户权限运行，只连接你信任的服务与命令。stdio 子进程只继承 SDK 的安全默认环境变量和用户显式配置，不继承 LoomWork 自身进程环境。
- 内置 MCP 固定且不可修改，也不能开启服务级自动审批；逐工具审批设置按用户保存。只读查看类默认免审批，写入、删除、网络请求等默认需要审批。它的文件工具被限制在每用户工作区，拒绝绝对路径、路径穿越与符号链接；HTTP 工具阻止链路本地/云元数据地址且不跟随重定向。请检查你把哪些工具设为了免审批，因为这些工具可能无需确认就读文件或发起网络请求。
- 内置工具中的敏感参数（连接器凭据、敏感 HTTP 请求头/查询参数/JSON 字段）在审批视图、工具时间线和持久化的对话历史中会替换为 `***`；执行仍使用模型提供的原始参数。
- 外部 MCP 工具默认必须审批；自动执行是按服务开启的高风险选项，界面用琥珀色开关明确提示。内置 MCP 按工具设置审批（只读默认免审批，高风险默认需审批）；API 连接器写操作在首版中始终需要审批，没有自动执行入口。
- 连接器写入会在审批时展示字段级预览，提交前复核资源，写后回读验证。无法映射到可读响应的字段保持“未验证”，且不提供回档。写入失败会以“无法确认结果”的边界记录在审计中，不会被描述为成功。
- 内部 MCP 策略同时由运行时控制（审批、超时、步数上限、结果截断）强制执行，不只依赖提示词；CI 扫描前端产物，确保不包含策略正文。
- 本地服务包含 Host 白名单、状态变更请求的 Origin / `Sec-Fetch-Site` 校验、1 MB JSON 上限、HttpOnly + SameSite Cookie、API `no-store` 与生产 CSP；不开启 CORS。
- 仅在尚未配置 GitHub 时，登录页才能保存公开的 GitHub Client ID；值会校验后原子写入 `auth-config.json`。非空环境变量优先，文件不接受也不保存 Client Secret 或 access token。
- Electron 渲染进程启用沙箱与上下文隔离，不启用 Node 集成；preload 只暴露冻结的运行时信息；主进程阻止跨源导航并把外链交给系统浏览器打开（Google 授权 URL 优先打开系统 Chrome，找不到时回退默认浏览器），不提供任意 IPC 或文件系统桥。
- 不要把本地服务直接暴露到互联网。团队部署请在可信反向代理后终止 TLS，设置 `WORKLOOM_COOKIE_SECURE=true`，并阅读 [SECURITY.md](./SECURITY.md)。

## 质量与测试

```bash
npm run check          # 类型检查 → Lint → 格式检查 → 测试 → Web/服务端构建 → Electron 构建 → 产物扫描
npm run dist:win       # Windows x64 NSIS 安装程序 + zip；默认未签名
npm run dist:mac       # macOS x64 + arm64 dmg + zip；必须在 macOS 上运行
npm run test:myblog    # 可选的真实 myBlog 联调；需要本机 myBlog 后端运行在 127.0.0.1:3002
npm run test:ui        # 无头 Chrome 浏览器冒烟；需先执行构建
npm run test:github-ui # 本地假 GitHub 上游的 Device Flow 登录页冒烟；需先执行构建
npm run test:google-ui # 本地假 Google 上游的 Chrome / Google 登录页冒烟；需先执行构建
npm run test:electron  # 真实 Electron 冒烟；需先执行 desktop:build，并具备图形环境
npm run test:electron:github # 本地假上游的 Electron Device Flow 登录冒烟；需先执行 desktop:build，并具备图形环境
npm run test:electron:google # 本地假上游的 Electron Chrome / Google 登录冒烟；需先执行 desktop:build，并具备图形环境
```

默认测试套件当前包含 19 个测试文件、85 项测试：84 项通过，1 项需要本机 myBlog 的可选联调用例默认跳过（启用后在真实 myBlog 上单独通过）。自动化覆盖：

- 本地假上游完整跑通 GitHub Device Flow、pending 轮询、HttpOnly Cookie、登出、令牌不落盘；
- GitHub 登录页首次配置：Client ID 校验、`auth-config.json` 原子持久化、环境变量优先级、保存后立即启用 Device Flow、重复配置拦截、预览模式拒绝，以及损坏文件回退；
- 模型服务、MCP、技能、会话、审批、运行的跨用户访问拒绝与数据隔离；
- JSON 原子写入、损坏文件保护与路径穿越防护；
- OpenAI SSE 分片解析、思考增量、工具调用增量聚合、非流式兜底、推理强度 400 重试；
- 模型流空闲超时（`MODEL_TIMEOUT`）与本地 API 请求超时（`REQUEST_TIMEOUT`），确保上游停住时不会无限 loading；
- Google OAuth：Authorization Code + PKCE（S256）、loopback 回调、state 单次使用与无效 state 拒绝、授权取消/上游失败提示、可选 Desktop client secret 不泄露、Google access token 不持久化、按不可变 `sub` 隔离与改名后数据归属；
- 真实 stdio、Streamable HTTP 与 SSE MCP 服务、密钥掩码、环境隔离、编辑时保留掩码密钥；
- OpenAPI/Swagger 导入（JSON/YAML、`$ref` 解析、不支持操作的导入提示、验证链接规划），以及连接器网关的凭据隔离、参数校验、审批绑定、写前冲突检查、回读验证、审计、回档与回档禁用条件、Bearer/自定义请求头认证，以及对 HTTP 错误与 HTTP 200 `success:false` 的处理；
- 内置 MCP：固定条目不可修改、逐工具默认审批分类、覆盖值保存与重载持久化、只读工具自动执行、修改类工具需审批、工作区文件 CRUD 与路径/符号链接隔离、HTTP 请求的重定向/敏感字段处理与安全边界、连接器新增/修改/启停/列表/变更记录、技能 CRUD/启停、历史参数脱敏与拒绝执行；
- 完整 Agent 循环：审批、拒绝、自动执行、技能加载、取消并保存部分结果、错误处理、内部策略不泄露；以及长任务覆盖：12 步任务突破旧的 8 步上限、`finish_reason=length` 自动续写、20,000 字符工具结果完整回传、超过提高后的上限时附带明确总量与续取提示、80 步上限时保存部分正文并以 `limitReached` 标记；
- 安全边界单元测试：末尾带点的元数据主机名、链路本地/云元数据 IP（含 IPv4-mapped IPv6）、DNS 别名地址检查、Google 授权源白名单，以及受信任来源的剪贴板权限策略；
- 双语键与占位符一致性，以及源码禁止 localStorage/sessionStorage 的扫描。
- 外观偏好校验（字号预设与自定义边界），以及侧栏设置入口/分隔线、顶栏无语言切换、统一自绘下拉框、主题、语言、字号、非法自定义输入和刷新持久化的浏览器冒烟覆盖。
- 技能初始状态：新用户列表为空，遗留内置记录不展示，Agent 用例自行创建所需自定义技能。

`npm run test:ui` 会驱动构建后的浏览器模式完成：登录（顶栏无语言切换、无悬浮设置按钮）→ 模型设置页（预设、连接测试、保存）→ MCP 设置页中不可编辑的 LoomWork 内置 MCP 卡片（无服务级启停/编辑/删除控件；17 个工具的审批开关，验证只读/高风险默认值、切换后保存并恢复）以及真实 stdio 外部服务 → API 连接器首次自动出现的新手引导（跳过、刷新页面确认不再自动弹出、从 Guide 重新打开、逐步查看四步）→ 载入 OpenAPI 文件、测试连接并启用写能力 → 创建第二个连接器，验证标签页切换、卡片隔离和保存后选中状态 → 技能设置页（新用户为空状态）与知识库页 → 知识库下方独立 **设置** 行（位置、图标与分隔线断言；亮/暗主题、CN/EN、20/18/24 字号与非法自定义输入）→ 刷新验证主题与字号持久化 → 真实审批弹窗 → 通过设置页切换中文 → 第二用户数据隔离 → 重新登录验证数据仍在 → 移动端视口。六个入口均断言在右侧内容区以 `role=region` 页面渲染、没有弹窗遮罩或对话框、侧栏高亮当前页；另验证从侧栏直接切换设置页，以及移动端选择设置页会收起抽屉、页面头部保留侧栏开关。末尾连接器写入流程覆盖：真实审批窗口中的字段差异预览、批准后写入并验证、按当前标签页过滤的变更审计，以及在界面中回档并恢复上游值。截图输出到 [`docs/assets`](./docs/assets)。Chrome 不在默认位置时设置 `CHROME_PATH`。

`npm run test:myblog` 是对本机 myBlog 后端（`127.0.0.1:3002`）的可选真实联调。测试在该后端的本地 `.env` 中读取 `JWT_SECRET`，在内存中签发短时令牌，启用导入的读取与更新能力，读取一篇临时草稿文章，经 Agent 审批流程修改标题，回读真实验证，再回档恢复标题并删除临时记录。验证所用的 myBlog 版本自身 `POST /api/blog/create` 因 `posts.postsId` 没有默认值/自增而返回 500；因此测试夹具直接插入一条带唯一标题的自有草稿记录，并在结束后精确删除这一条。测试不修改 myBlog 源码、表结构或既有文章。未设置 `LOOMWORK_MYBLOG_LIVE=1` 时，该测试在 `npm test` 中跳过。

`npm run test:github-ui` 以 GitHub 模式（非 demo、未配置 Google 且未配置 Client ID）启动构建后的应用，并连接本地假 GitHub 上游，驱动登录页：首次 GitHub 配置表单、非法 Client ID 提示、把 Client ID 保存到 `auth-config.json`、GitHub 登录入口立即出现、Chrome 登录入口可见但禁用且显示配置提示、一次性代码与验证链接、`authorization_pending` 后重试、自动登录、HttpOnly 会话 Cookie、刷新后保持登录、登出、`sessions.json` 中不含 access token、按 GitHub 数字 ID 隔离数据；输出 [github-setup.png](./docs/assets/github-setup.png)，同时检查真实 GitHub 要求的请求头。这是 Device Flow 与首次配置的界面级契约测试，**真实 GitHub 授权仍需要部署者提供公开 Client ID**。

`npm run test:google-ui` 以非 demo 模式同时配置 GitHub 与假 Google 上游，验证登录页同时显示 **Continue with GitHub** 与 **Continue with Chrome**、点击 Chrome 登录后在系统浏览器/新标签页打开 Google 授权页、回环回调成功、原页面自动登录、HttpOnly/SameSite=Lax Cookie、刷新保持登录、登出，以及 PKCE verifier、redirect URI、token 与 userinfo 请求契约；同时检查 `sessions.json` 不包含 access token、数据按 Google `sub` 归属。它还模拟授权页一直不返回授权结果，断言等待超时后关闭等待面板、显示超时提示、恢复 Chrome 登录按钮、不交换 token、不创建会话，并输出 [google-login-timeout.png](./docs/assets/google-login-timeout.png)。它不会访问真实 Google。

`npm run test:electron` 通过 Playwright 启动构建后的 Electron 应用，验证内嵌回环服务可访问、preload 桥存在、桌面窗口显示登录页，并可在预览模式登录进入聊天壳，同时输出两张 `desktop-*.png` 截图。无头 Linux 请用 `xvfb-run` 运行。单元、集成、浏览器与 Electron 测试都不会访问真实 GitHub、模型服务或第三方 MCP。

`npm run test:electron:github` 以 GitHub 模式启动 Electron，连接共享的本地假 GitHub 上游，验证 Device Flow 代码页、点击 **Open GitHub** 时将验证链接交给系统浏览器（测试中在进程内记录，不实际启动浏览器）且不新开第二个 Electron 窗口、自动登录与刷新保持。输出 `docs/assets/desktop-github-login-device.png`。两个 GitHub 登录冒烟共用 `scripts/fake-github-upstream.mjs`，都不会访问真实 GitHub。

`npm run test:electron:google` 以 GitHub + Google 双提供方模式启动 Electron，连接共享的本地假 Google 上游，验证登录页同时显示两个入口；点击 Chrome 登录后授权 URL 交给 Chrome 启动器（测试中进程内记录，不实际启动 Chrome）、LoomWork 窗口不导航且不出现第二个窗口；测试模拟系统 Chrome 跟随 Google 回环重定向后，应用自动登录为 Google 用户、刷新保持登录，access token 不落盘。输出 `docs/assets/desktop-google-login.png`。浏览器与 Electron 的 Google 冒烟共用 `scripts/fake-google-upstream.mjs`，不会访问真实 Google。

## 国际化

完整 `zh-CN` 与 `en-US` 词典位于 [`src/client/locales`](./src/client/locales)。界面静态文案、按钮、空状态、错误、警告与 ARIA 标签均已本地化；服务端返回稳定错误码，由客户端翻译。登录后打开侧栏“知识库”下方的 **设置** 行，在 **显示与通用设置** 页中切换 CN/EN；切换立即生效，并通过 IndexedDB 持久化。顶栏不再提供语言切换。技能由用户自行创建或导入，系统不预置内置模板。

贡献文案时请同时更新两份词典，保持插值占位符一致，并运行 `npm test`。

## 文档

| 文档 | 内容 |
| --- | --- |
| [产品方案与验收规范](./docs/zh-CN/01-product-spec.md) | 范围、需求编号、验收标准、明确的非目标 |
| [工程规范](./docs/zh-CN/02-engineering-standards.md) | 架构、数据/API 契约、安全规则、测试、发布流程 |
| [AI 工作台可执行方案](./docs/zh-CN/03-ai-workbench-plan.md) | 把 Agent 基座发展为受治理的企业工作台的落地计划 |
| [验收记录](./docs/zh-CN/04-acceptance-report.md) | 需求追踪、验证命令与证据 |
| [API 中台自动化方案](./docs/zh-CN/05-api-middle-platform-automation-plan.md)（[PDF](./docs/exports/LoomWork-企业中台API自动化方案-v0.3-20261229.pdf)） | 通用多中台连接器工厂与零改造旁路接入的设计方案。首个本地纵向切片（OpenAPI/Swagger 导入、凭据加密、读工具、带预览/审批/回读验证/审计/限时回档的写操作）已实现；协议适配器、策略包、企业网关与其余路线图仍为设计。PDF 为 v0.3 设计快照，首版实现记录见 Markdown 附录 B |
| [架构决策记录](./docs/adr) | 本地优先架构（部分被取代）、GitHub Device Flow、持久化、隐藏提示词策略、Electron 桌面壳、Chrome / Google 登录 |
| [更新日志](./CHANGELOG.md) / [路线图](./ROADMAP.md) | 版本变化与后续里程碑 |

详细设计文档目前以简体中文撰写，英文读者可先阅读 [English project overview](./docs/en/OVERVIEW.md)；欢迎补充完整英文翻译。

## 当前状态与路线图

v0.1.0 是基座版本。初始本地 Web 基线随后扩展了 Electron 桌面外壳和参考项目形态的深色交互：顶栏、会话侧栏，以及从侧栏在右侧内容区打开的六个设置页（模型、MCP、技能、API 连接器、知识库、外观与通用设置）。配置不再以弹窗承载；工具审批、删除与回档确认等需要打断操作的交互仍保留为弹窗。知识库有意保持为**开发中入口**，不提供伪装的上传器或玩具检索。AI 工作台方案给出了如何在基座之上构建受控动作层、策略引擎、审批、审计与持久化记忆；API 中台自动化专题方案描绘了更完整的“通用多中台、零改造旁路接入”方向，其中首个本地连接器切片已实现（见第 5 节），而协议适配器、领域能力包、企业策略/RBAC 与团队网关仍是后续工作。该实现由 API 文档驱动，没有对 myBlog 或商品业务硬编码。

后续里程碑：

1. 知识库：本地捕获、检索、引用与可选持久化记忆。
2. 分发：Windows 与 macOS 安装包的代码签名/公证与自动更新（当前已提供未签名的 `dist:win` / `dist:mac` 打包），以及可选的系统钥匙串集成。
3. 企业工作台试点：SSO、任务型连接器、dry-run、审批绑定、幂等写入、审计与评测门禁。
4. 连接器 v2：multipart/素材上传、OAuth 或令牌代理、更完整的 OpenAPI 特性、可配置的验证字段映射、幂等键与策略包。

## 参与贡献

请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。安全问题按 [SECURITY.md](./SECURITY.md) 私下报告，不要在公开 Issue 中披露利用细节。

## 许可证

[Apache License 2.0](./LICENSE)。可个人或商业使用、修改与分发，需遵守许可证条款。

## 致谢

LoomWork 的功能范围、本地优先理念与桌面交互参考了 [`qqqsdx/chat-desktop`](https://gitee.com/qqqsdx/chat-desktop)（AGPL-3.0）。LoomWork 为独立实现，不复制该项目的源代码、界面文案、技能文本或提示词内容。参考项目使用自建手机号登录；LoomWork 改用 GitHub Device Flow。LoomWork 的桌面壳启动内嵌本地服务，并将 MCP 提示词有意收敛为服务端内部策略。交互对齐覆盖应用外壳、侧栏、欢迎区、输入区与设置区；按用户后续要求，侧栏六个配置入口已改为右侧内容区页面，审批与确认类交互仍为弹窗；未引入参考项目中的附件、语音、招聘/简历功能与内置 MCP 服务。
