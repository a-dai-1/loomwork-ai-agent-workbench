# LoomWork

**本地优先的开源桌面 AI 工作台。** 自带模型，连接 MCP 工具，把现有 HTTP API 变成可按接口配置审批的 Agent 工具，按需加载技能，把数据留在自己的机器上。LoomWork 使用 Electron + React + TypeScript，主进程内嵌本地回环服务；同时保留浏览器模式。

[English](./README.md) · [界面预览](#界面预览) · [快速开始](#快速开始) · [架构与数据](#架构与数据) · [质量与测试](#质量与测试)

[产品方案](./docs/zh-CN/01-product-spec.md) · [工程规范](./docs/zh-CN/02-engineering-standards.md) · [AI 工作台可执行方案](./docs/zh-CN/03-ai-workbench-plan.md)

![LoomWork 桌面窗口（中文界面）](./docs/assets/desktop-chat-zh.png)

*本页使用中文界面截图；英文界面截图见 [README.md](./README.md) 的 Screenshots 图库。*

## 为什么做 LoomWork

很多 AI 客户端停留在聊天层；真正的工作需要工具、权限、记忆，以及一条诚实的 Agent 能力边界。LoomWork v0.1 先交付一条可信的本地 Agent 基座：

- **本地优先**：会话、模型密钥、MCP 配置、连接器与技能统一保存在一份本地 JSON 工作区中；界面偏好保存在 IndexedDB。无数据库、无遥测、不依赖自建云端。
- **无需登录，一个本地工作区**：打开应用即可操作。使用同一数据目录的本地窗口与浏览器标签共享模型、工具、连接器、技能、会话与审批设置；没有账号、会话或按用户隔离的档案。
- **工具必须经许可**：外部 MCP 工具默认逐次审批，只有用户明确为某服务开启自动执行才会跳过审批；API 连接器的所有接口默认可用，并按接口提供审批开关：GET 默认无需批准，其他方法默认需要批准。内置 MCP 工具按工具逐个设置审批：只读查看类默认免审批，写入、删除、网络请求等默认需要审批。用户拒绝会如实回传给模型。
- **现有 API 不改代码即可成为工具**：导入 OpenAPI 3.x 或 Swagger 2.0 文档创建连接器。所有接口默认可用；GET 默认无需批准，其他方法默认需要批准，每个接口都有独立的“可用”和“需要批准”开关。写入会展示修改前后差异、提交前核对当前资源、写后回读验证，并保留可审计的限时回档路径；开启批准时先等待你的批准。也可以用当前配置的模型从接口说明、仓库源码或粘贴文本生成文档。
- **从核心开始开源**：Apache-2.0、严格 TypeScript、中英双语、自动化测试与文档。

## 功能状态

| 模块 | v0.1 状态 | 说明 |
| --- | --- | --- |
| 本地工作区 | 已实现 | 直接进入，无登录页、账号、会话或按用户档案；使用同一数据目录的本地窗口与浏览器标签共享全部配置与会话。首次从旧的分账号版本升级时，自动把最近使用的旧档案复制到新工作区，旧目录保留作备份 |
| 模型设置 | 已实现 | DeepSeek / OpenAI / Ollama / OpenRouter 预设、Base URL、只写 API Key、模型列表、默认模型、连接测试、流式对话与推理强度降级。已保存的密钥重新进入时显示“已保存密钥”与掩码占位，点击“更改 API Key”才显示空输入框并可取消；保存时留空继续保留原密钥。在右侧内容区的设置页中编辑当前活动配置；后端多服务商 API 与存储格式保留 |
| 外部 MCP 服务 | 已实现 | stdio / Streamable HTTP / SSE；工具发现、状态与重连；密钥掩码；真实工具调用 |
| 内置 MCP | 已实现 | 固定的本地 **LoomWork 内置 MCP**，不能编辑、停用、删除，也不能开启服务级自动审批。17 个工具统一在本机保存审批设置：只读查看类默认免审批，写入、删除、网络请求等默认需要审批。工具覆盖本地工作区文件、受限 HTTP 请求、API 连接器与技能管理；连接器凭据以及敏感请求头、查询参数和 JSON 字段在审批视图与对话历史中脱敏 |
| 工具审批 | 已实现 | 执行前审批、拒绝后继续、外部 MCP 可按服务开启自动执行、内置 MCP 逐工具审批开关、一次性审批；API 连接器按接口配置调用审批（GET 默认无需批准，其他方法默认需要批准） |
| API 连接器 | 已实现（首版） | 导入 OpenAPI 3.x / Swagger 2.0 的 JSON/YAML 并测试连接，把接口作为 Agent 工具。每个连接器单独一个标签页，卡片与变更审计只展示当前标签页对应的内容。四步新手引导只在首次空列表进入时自动展示一次，之后可从设置页随时重新打开。所有接口默认可用，每个接口都有“可用”和“需要批准”开关：GET 默认无需批准，其他方法默认需要批准；凭据加密保存且永不回传。每次写入都会准备字段级预览、提交前复核状态、写后回读验证并记录审计；开启批准时先等待你的批准。完全可映射且连接器未变化时支持 24 小时内回档。首版仅支持 JSON 请求体，认证支持无需认证、Bearer 和自定义请求头。表单还可以用**当前配置的模型**分析上传的接口说明、仓库源码或粘贴的文本，生成 OpenAPI 3.x 或 Swagger 2.0 草案；在确认弹窗中点击使用前不会填入文档。表单与每个已保存连接器卡片都提供**表格查看**，按操作展开嵌套入参并显示位置、类型、是否必填与用途说明 |
| 工具使用策略 | 已实现（内部化） | 工具调用规范只在本地服务端注入模型，覆盖外部 MCP、内置 MCP 与连接器工具；无界面/API 入口，不写入会话、不返回前端 |
| 技能 | 已实现 | 新建、编辑、启停、删除、导入/导出 `SKILL.md`；目录注入 + `load_skill` 按需加载；不预置内置技能模板 |
| 知识库 | 仅入口 | 明确标记“待开发”；不提供伪装的上传、检索或注入 |
| 对话 | 已实现 | 桌面形态：44px 顶栏、280px 会话侧栏、说明模型 / MCP 工具 / API 连接器 / 技能能力的欢迎页与三张推荐提示词卡片（点击填入输入框）、模型选择、深度思考工具栏、流式正文/思考、工具时间线、审批、停止生成并保存部分结果；界面支持新建/切换/删除会话（重命名 API 保留） |
| 国际化 | 已实现 | 简体中文 / 英文完整覆盖；错误码与日期本地化；语言选择持久化 |
| 外观与通用设置 | 已实现 | 侧栏底部“知识库”下方分隔线后的独立 **设置** 行（图标 + 文字）在右侧内容区打开设置页：亮色 / 暗色主题（默认暗色）、CN / EN 语言、通用字体大小 12/14/16/20/24 px 预设及 10–32 px 自定义整数；顶栏语言切换已移除，语言在设置中调整；修改即时生效并保存到 IndexedDB |
| 持久化 | 已实现 | 所有业务数据共用一个本地 JSON 工作区并原子写入；浏览器 IndexedDB 仅保存界面偏好；JSON 与 IndexedDB 是仅有的存储 |
| 桌面外壳 | 已实现 | Electron 45 窗口启动同一套本地服务（随机回环端口）；渲染进程启用沙箱、最小预加载桥；外链交由系统浏览器打开；浏览器模式保留 |

## 界面预览

以下截图均为**中文界面**；英文界面截图见 [README.md](./README.md) 的 Screenshots 图库。

### 对话与本地工作区

| 欢迎页 | MCP 工具审批 |
| --- | --- |
| [![欢迎页](./docs/assets/chat-welcome-zh.png)](./docs/assets/chat-welcome-zh.png) | [![MCP 工具审批](./docs/assets/chat-approval-zh.png)](./docs/assets/chat-approval-zh.png) |
| **中文对话与工具时间线** | **亮色主题** |
| [![中文对话与工具时间线](./docs/assets/chat-zh.png)](./docs/assets/chat-zh.png) | [![亮色主题欢迎页](./docs/assets/chat-light-zh.png)](./docs/assets/chat-light-zh.png) |

更多对话视图：[Electron 中文窗口](./docs/assets/desktop-chat-zh.png) · [亮色主题 24px](./docs/assets/chat-light-24-zh.png) · [亮色主题对话](./docs/assets/chat-light-messages-zh.png) · [移动端对话](./docs/assets/chat-mobile-zh.png) · [移动端设置页](./docs/assets/settings-mobile-zh.png)

### API 连接器

| 操作卡片：可用与需要批准开关 | AI 生成文档确认 |
| --- | --- |
| [![API 连接器页](./docs/assets/connector-settings-zh.png)](./docs/assets/connector-settings-zh.png) | [![AI 生成文档确认](./docs/assets/connector-ai-review-zh.png)](./docs/assets/connector-ai-review-zh.png) |
| **嵌套入参表格** | **连接器写入审批** |
| [![嵌套 API 文档表格](./docs/assets/api-doc-table-zh.png)](./docs/assets/api-doc-table-zh.png) | [![连接器写入审批](./docs/assets/chat-connector-approval-zh.png)](./docs/assets/chat-connector-approval-zh.png) |

更多连接器视图：[标签页](./docs/assets/connector-tabs-zh.png) · [新手引导第 1 步](./docs/assets/connector-guide-zh.png) · [引导第 4 步](./docs/assets/connector-guide-rollback-zh.png) · [导入表单](./docs/assets/connector-form-zh.png) · [AI 源内容](./docs/assets/connector-ai-input-zh.png) · [变更审计](./docs/assets/connector-change-zh.png) · [回档后](./docs/assets/connector-rolled-back-zh.png)

### 模型、MCP、技能与设置

| 模型设置 | MCP 服务与内置工具 |
| --- | --- |
| [![模型设置](./docs/assets/model-settings-zh.png)](./docs/assets/model-settings-zh.png) | [![MCP 服务与内置 MCP](./docs/assets/mcp-settings-zh.png)](./docs/assets/mcp-settings-zh.png) |
| **内置 MCP 逐工具审批** | **外观与通用设置** |
| [![内置 MCP 逐工具审批](./docs/assets/mcp-builtin-settings-zh.png)](./docs/assets/mcp-builtin-settings-zh.png) | [![外观与通用设置](./docs/assets/appearance-settings-zh.png)](./docs/assets/appearance-settings-zh.png) |

更多视图：[亮色外观设置](./docs/assets/appearance-settings-light-zh.png) · [技能](./docs/assets/skill-settings-zh.png) · [知识库](./docs/assets/kb-settings-zh.png)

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

### 2. 运行应用

没有登录页，也不需要选择账号。启动 Electron 开发窗口：

```bash
npm run dev
```

该命令先构建 Electron 主进程/预加载产物，再启动 API（`http://127.0.0.1:8787`）与 Vite（`http://localhost:5173`），最后打开加载 Vite 渲染层的 Electron 窗口。窗口直接进入唯一的本地工作区。通过侧栏底部的 **模型设置** 打开模型设置页，可配置任意 OpenAI 兼容服务；连接测试会真实请求你填写的 `/chat/completions`。侧栏“知识库”下方分隔线后的独立 **设置** 行打开 **显示与通用设置**，可切换主题、语言和通用字体大小。

以构建后的桌面应用方式运行：

```bash
npm run desktop:build
npm run desktop:start
```

生产模式的桌面入口会在随机回环端口启动内嵌本地服务，并加载构建后的渲染层。数据默认保存到 Electron 用户数据目录；可用 `WORKLOOM_DATA_DIR` 指定其他位置。

浏览器模式仍然可用：

```bash
npm run dev:web                       # Vite + API，打开 http://localhost:5173
npm run build && npm start            # 构建后的单服务，打开 http://127.0.0.1:8787
```

> **请保持本地使用。** LoomWork 没有登录或授权层，不要把 HTTP 服务暴露到不可信网络或公网；任何能访问该服务的人都可以操作已配置的模型、工具、连接器和可访问的本地文件。

### 3. 把现有 API 接入为 Agent 工具

首次打开且连接器列表为空时，LoomWork 会自动展示四步新手引导：准备 API 文档、添加并测试连接器、在对话中调用、查看验证与回档。看过之后本机会记住，不再自动弹出；之后可以随时点击设置页中的 **新手引导** 重新查看。走完最后一步点击 **开始添加连接器** 会直接进入表单。截图见 [引导第 1 步](./docs/assets/connector-guide-zh.png) 与 [引导第 4 步](./docs/assets/connector-guide-rollback-zh.png)。

1. 在侧栏底部打开 **API 连接器**，选择 **添加连接器**。
2. 填写基础地址，选择认证方式（**无需认证**、**Bearer 令牌**或**自定义请求头**），填写凭据，并粘贴或载入 OpenAPI 3.x / Swagger 2.0 的 JSON 或 YAML 文档。无法表示的接口会以导入提示列出，不会被静默丢弃。
3. 如果想从其他材料整理文档，点击 **AI 生成**：可以多选文本类文件、选择整个仓库文件夹或粘贴内容，并填写简短的补充说明。界面会显示当前配置的模型，源内容会发送给该模型并转换为 OpenAPI 3.x 或 Swagger 2.0 JSON 草案。确认弹窗展示文档摘要、接口数量、导入提示、可展开的原始 JSON 和嵌套入参表格；点击 **使用此文档** 才会填入表单（名称为空时使用文档标题，基础地址为空时采用 `servers` 或 Swagger `host`/`basePath` 的建议值），也可以 **返回修改源内容** 或 **不使用**。只有保存表单后连接器才会创建。源内容会发送给你配置的模型服务，不会作为源文件保存在本地工作区；PDF、Word、图片等二进制文档会被跳过。
4. 编辑时或已保存连接器的卡片上可以点击 **表格查看**：每个接口显示方法、路径、用途、读写类型和入参数量，展开后以表格展示请求参数与 JSON 请求体字段的嵌套关系、位置、类型/格式/枚举、是否必填和说明。表格不展示响应结构。
5. 保存后点击 **测试**。连接测试会调用一个无必填参数的只读接口。
6. 每个连接器显示在自己的标签页中。所有接口默认提供给 Agent，当前连接器的卡片中每个接口都有 **可用** 和 **需要批准** 两个开关：GET 接口默认无需批准；POST、PUT、PATCH、DELETE、HEAD 默认需要批准。关闭某个接口的批准后，调用时不再弹出确认窗口；Agent 仍会为写操作准备预览，并在写后验证。卡片与下方的 **变更审计** 都只属于当前标签页。
7. 在对话中提出操作请求。默认开启批准的非 GET 方法会弹出审批窗口，展示请求方法/路径、调用参数；写操作还会展示字段修改前后、回读接口和是否可回档。批准后 LoomWork 会先再次读取资源，再提交写入，然后回读验证，并把结果记入该连接器的 **变更审计**。点击 **回档** 会用同样方式写回记录中的旧值并验证恢复结果。

**首版范围与边界**

- 支持文档：OpenAPI 3.x 与 Swagger 2.0，JSON 或 YAML。支持请求：HTTP + JSON 对象请求体（顶层字段映射为工具参数）、原始类型的路径/查询/请求头参数，以及无需认证、Bearer 或自定义请求头认证。响应验证识别 `data` 中的资源对象或响应根对象。
- 接口能力策略：导入后所有接口默认启用；GET 默认无需批准，其他 HTTP 方法默认需要批准。可在连接器卡片中逐个停用接口或修改是否需要批准。审批要求保存在本地，不通过内置 MCP 管理工具提供修改入口。旧版 version 1 连接器文件会做一次迁移：旧默认下被关闭的写接口变为可用，而被明确停用的读接口和非默认审批值会保留，之后按 HTTP 方法推导审批默认值。
- AI 生成文档只接受文本类来源：接口说明、cURL 示例、源码、Markdown、JSON/YAML、HTML/XML、CSV 等。最多 40 个来源，每个来源最多 80,000 字符、合计最多 160,000 字符，补充说明最多 2,000 字符；选择文件夹时会跳过 `node_modules`、`.git`、`dist`、`build`、`out`、`coverage`、`vendor`、`target` 等依赖或构建目录。模型可以返回 OpenAPI 3.x 或 Swagger 2.0 JSON 对象（提示词默认优先 OpenAPI 3.0.3；必要时可回退解析 YAML），再由与手动输入相同的导入器校验。模型回复可以带任意语言标记的 Markdown 代码围栏、说明文字、`//`/块注释或尾随逗号；解析器会提取配对的 JSON 对象和未加围栏的 YAML。若模型因输出长度限制停止，LoomWork 会自动要求它从截断处继续（最多续写 3 次）；非截断回复仍无法得到可用文档时，会带上原始来源进行一次格式修正重试。请求不携带工具定义，可取消，总超时为 5 分钟。源内容中的提示词注入文本会按不可信数据处理；提示词要求排除凭据请求头、不得编造接口。LoomWork 不持久化源文本，配置的模型服务会收到这些内容用于分析。
- 表格查看只展示**请求入参**（路径/查询/请求头参数与 JSON 请求体），包含名称、位置、解析后的基础/对象/数组类型、格式/枚举、是否必填和说明，嵌套对象与数组字段会按层级缩进。每个操作最多显示 300 个字段、最多展开 7 层，达到上限时会显示截断提示。
- 首版不包含：multipart/文件上传、OAuth 流程或外部令牌代理、GraphQL/SOAP/gRPC、领域编排、RBAC/策略包、企业共享凭据或团队网关。Cookie/formData 参数、非 JSON 请求体、`oneOf`/`anyOf` 组合请求体、带请求体的 GET/HEAD 会带导入提示跳过。
- 验证链接由导入器自动规划：对非 DELETE 写操作，寻找必填输入是写操作必填输入子集的只读接口，并优先路径最接近的接口。响应字段改名或被转换、回读对象缺少字段、或没有可用回读接口时，写入会标记为**未验证**，并且不提供回档。
- 只有每个变更字段都有可比较旧值、连接器与相关能力仍启用且未变化、回读验证成功、且未超过 24 小时回档窗口时，才提供回档。回档会先核对当前值再写入，并验证恢复结果。失败会记录为失败变更，不会静默重试。
- 连接器凭据使用 AES-256-GCM 加密保存，不返回给界面或 HTTP API。设置 `LOOMWORK_CONNECTOR_SECRET_KEY` 可提供固定的 32 字节密钥；未设置时 LoomWork 在本地工作区生成密钥文件。
- 删除连接器，或改变其地址、认证或相关接口形态后，旧变更将不可回档。已删除连接器的审计记录仍保留在带“已删除”标识的历史标签页中，但回档按钮会被禁用。待审批动作绑定已准备的参数和连接器配置，两者任一变化都会使审批失效。

### 4. 打包 Windows 与 macOS 应用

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

首次构建会下载 Electron 运行时以及 NSIS/winCodeSign 工具。在 Windows 上，`npm run dist:win` 会创建被 Git 忽略的 `.tmp` 目录，并把 `TEMP`、`TMP`、`TMPDIR` 指向该目录来执行前端/Electron 构建与 electron-builder，避免受限终端中临时文件访问失败。脚本在未设置环境变量时默认把 `ELECTRON_MIRROR` 设为 `https://npmmirror.com/mirrors/electron/`，把 `ELECTRON_BUILDER_BINARIES_MIRROR` 设为 `https://npmmirror.com/mirrors/electron-builder-binaries/`。这两个第三方镜像默认值只用于打包工具下载；可将变量改为其他镜像或官方 GitHub 下载地址来覆盖。

默认产物**未签名**。Windows SmartScreen 可能提示风险，macOS Gatekeeper 在常规分发前需要 Developer ID 签名与公证。请通过 electron-builder 的标准环境变量提供你自己的凭据：Windows `.pfx` 或 macOS `Developer ID Application` 证书使用 `CSC_LINK` + `CSC_KEY_PASSWORD`；发布时进行 Apple 公证还需 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`（或 App Store Connect API Key 变量）等。仓库不包含证书、凭据、签名脚本或发布令牌。

配置不会写入安装包。安装后的应用直接进入 Electron 用户数据目录下的本地工作区；模型、MCP、连接器凭据等配置由你在应用内创建。可用进程环境变量或工作目录中的 `.env` 设置 `WORKLOOM_DATA_DIR` 改用其他位置。切勿把真实凭据放入仓库、安装包或共享构建产物。

### 启动失败时

- 桌面启动器与 Electron 冒烟默认使用 `node_modules` 里的 Electron。若 Electron 启动后立即退出且没有任何输出，先运行 `node scripts/run-electron.mjs --version`，正常应打印 Electron 版本。若不能，请在 `.env` 中把启动器指向一个可信的 Electron 45 可执行文件：

  ```bash
  LOOMWORK_ELECTRON_PATH=C:/path/to/electron.exe
  ```

  启动器与全部 Electron 冒烟都会从环境变量或 `.env` 读取该值。可以把项目的 Electron 运行时复制到不受限的目录后再指向它。Windows 上请把运行时放在仅含 ASCII 字符的路径下：工作区路径含非 ASCII 字符时，Electron 可能立即退出。
- 开发模式与单服务浏览器模式的本地 API 使用 `8787` 端口，Vite 使用 `5173`。出现端口占用错误通常表示有旧的 LoomWork 服务仍在运行；先停止它，或改用其他 `WORKLOOM_PORT`。构建后的桌面命令（`desktop:start`）内嵌服务会自行选择空闲回环端口，不占用 8787。
- 如果界面一直停在“正在加载…”：普通本地请求会在 60 秒后超时并提示“本地服务响应超时”；模型输出在 60 秒内没有任何数据时会停止等待并提示“模型服务长时间没有响应”。
- 无头 Linux 请在 `xvfb-run` 下运行 Electron。

### 配置项

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `WORKLOOM_HOST` | `127.0.0.1` | 浏览器/单服务模式的监听地址；桌面壳始终只绑定随机回环端口 |
| `WORKLOOM_PORT` | `8787` | 浏览器/单服务模式端口；桌面壳会选取空闲回环端口 |
| `WORKLOOM_DATA_DIR` | 桌面：Electron 用户数据目录；Web：`~/.workloom` | JSON 数据目录；相对路径相对进程工作目录解析 |
| `WORKLOOM_ALLOW_REMOTE` | `false` | 绑定非回环地址时必须显式开启。LoomWork 没有登录，远程暴露等于开放全部本地工具能力，只应在具有可信外部网络边界时启用 |
| `WORKLOOM_APP_ORIGIN` | 当前请求 Host | 允许发起状态变更请求的精确 Origin |
| `WORKLOOM_ALLOWED_HOSTS` | 仅回环地址 | 额外允许的 Host 名称 |
| `LOOMWORK_ELECTRON_PATH` | electron 包自带二进制 | 可选的 Electron 45 可执行文件绝对路径，供桌面启动器与 Electron 冒烟使用；可从环境变量或 `.env` 读取 |
| `LOOMWORK_CONNECTOR_SECRET_KEY` | 工作区内生成的密钥文件 | 可选的 32 字节 base64 或 64 位十六进制密钥，用于加密保存 API 连接器凭据；密钥丢失后已保存凭据不可恢复 |

## 架构与数据

```text
Electron 主进程
   ├─ 在 127.0.0.1:<随机端口> 启动内嵌 Express 服务
   └─ BrowserWindow（contextIsolation + sandbox，最小 preload）
         │  同源 /api、NDJSON 对话事件
         ▼
React SPA（生产为 Vite 构建产物；开发期加载 Vite 开发服务器）
   ▼
内嵌本地 Node 服务（Express，仅回环）
   ├─ 单一本地工作区（无登录、无会话）
   ├─ 模型服务存储与 OpenAI 兼容流式客户端
   ├─ MCP 管理器（官方 @modelcontextprotocol/sdk）
   ├─ 内置在进程内的 MCP：工作区文件、HTTP 请求、API 连接器与技能管理工具
   ├─ API 连接器网关：OpenAPI 导入、凭据加密、读写工具、回读验证与回档审计
   ├─ Agent 运行时：技能、工具循环、审批、取消
   └─ 共享本地 JSON：workspace/
   ▼
模型 API · 用户配置的 MCP 服务 · API 连接器
```

同一套服务与 SPA 也可以不经过 Electron，直接在浏览器中运行（`npm run dev:web`、`npm start`），仅外壳不同。

### 内置本地 MCP

**MCP 服务** 设置页始终在外部服务上方展示固定的 **LoomWork 内置 MCP** 卡片。它不能编辑、启停、重连或删除，也没有服务级自动审批开关。17 个本地化工具各自带审批开关：只读查看类默认免审批，写入、删除、网络请求等默认需要审批。这些选择统一保存在本机工作区，并应用于之后的 Agent 运行。卡片还会显示本地工作区内的文件沙箱路径。

- **工作区文件**：`files_list`、`files_read`、`files_write`、`files_delete`。文件位于 `<dataDir>/workspace/workspace/`，确切路径显示在内置 MCP 卡片中。只接受该目录内的相对路径，绝对路径、越出目录的路径穿越和符号链接都会被拒绝。读写为 UTF-8 文本，大小有界；`files_read` 支持按字符偏移分页。`files_write` 会自动创建缺失的父目录；删除非空目录需要显式设置 `recursive=true`。
- **HTTP 请求**：`http_request` 支持 GET/POST/PUT/PATCH/DELETE/HEAD，可带请求头、原始文本或 JSON 对象请求体，并有有界的超时时间。只接受不含内嵌凭据的 http(s) 地址，阻止链路本地与已知云元数据主机。**不自动跟随重定向**：3xx 响应会连同 `Location` 返回，由 Agent 决定是否再次请求并重新审批。响应有大小限制，过大时会截断并附带元数据。敏感请求头、查询参数和 JSON 字段在审批视图与对话历史中显示为掩码，执行时仍使用模型提供的真实参数。
- 内置 HTTP 请求与连接器请求的目标地址都会做两层校验：规范化主机名（含末尾带点的 FQDN），并检查 DNS 返回的全部地址，阻止链路本地与已知云元数据网段（含 IPv4-mapped IPv6 形式）；仍不跟随重定向。
- **API 连接器管理**：`connectors_list`（连接器与精简后的接口信息）、`connectors_changes`（变更记录，可按连接器过滤）、`connectors_create`、`connectors_update`、`connectors_set_enabled`、`connectors_set_capability_enabled`。新增/修改可用 `specText` 内联传入 API 文档，或用 `specPath` 指定工作区内的文档文件；Bearer/自定义请求头凭据也可以由工具提供，并在审批视图和对话历史中脱敏。通过工具创建或修改连接器会复用界面的导入校验、凭据加密和回档安全规则。首版中删除连接器、连接测试和回档仍只通过界面操作。
- **技能管理**：`skills_list`、`skills_get`、`skills_create`、`skills_update`、`skills_set_enabled`、`skills_delete`。列表不返回完整指令正文，`skills_get` 按 ID 返回完整技能内容。

内置服务在进程内提供，其定义不写入 `mcp-servers.json`；该文件只额外保存共享的内置工具审批覆盖值。`GET /api/mcp` 继续在 `servers` 中返回外部 MCP 服务，并在单独的 `builtin` 字段返回这个不可变的内置条目；`PATCH /api/mcp/builtin/tools/:toolName` 用于更新单个工具的 `requiresApproval` 选择。

### 本地数据目录

```text
<dataDir>/
├── meta.json
├── workspace/                     # 唯一的共享本地工作区
│   ├── providers.json             # 含本地 API Key
│   ├── mcp-servers.json           # 外部服务；内置工具审批覆盖值
│   ├── skills.json
│   ├── connectors.json            # 加密凭据、能力、可用与审批开关
│   ├── connector-changes.json     # 写入审计、验证与回档数据
│   ├── connector-secrets.key      # 未设置环境变量时生成的密钥
│   ├── workspace/                 # 内置 MCP 文件工具沙箱
│   └── chat/
│       ├── conversations.json
│       └── messages/<id>.json
└── users/、users.json             # 升级前的旧分账号数据；自动迁移后保留
```

从旧版本首次升级启动时，LoomWork 会把最近使用的单个旧档案目录（`users/<storageKey>/`）以原子重命名方式复制到 `workspace/`。旧的 `users/` 目录、`users.json`、`sessions.json` 与 `auth-config.json` 不再作为有效配置读取，但会原样保留作备份；不会合并多个旧档案，也不会自动删除它们。桌面方式启动时 `<dataDir>` 默认是 Electron 用户数据目录；浏览器与单服务模式默认 `~/.workloom`；`WORKLOOM_DATA_DIR` 可同时覆盖两者。浏览器 IndexedDB（`workloom-preferences`）只保存语言、主题、通用字体大小、深度思考开关、推理强度，以及 API 连接器新手引导是否已展示。**不使用 localStorage / sessionStorage 保存任何业务数据或偏好。**

### 必须了解的安全边界

- 模型 API Key 与 MCP env/headers 是**本地 JSON 中的明文**，请保护好操作系统账户与数据目录。所有 API 响应只返回掩码或存在标记，绝不回传明文。
- API 连接器凭据在本地 JSON 中**加密保存**（AES-256-GCM），不会由 API 返回。未设置 `LOOMWORK_CONNECTOR_SECRET_KEY` 时使用本地工作区中的密钥文件；密钥丢失会使这些凭据不可恢复。
- 连接器基础地址只接受 http(s)，拒绝内嵌凭据，并阻止链路本地与已知云元数据地址；不跟随重定向。连接器需要调用本地或内网 API，因此有意允许这些地址；只导入你信任的 API 文档与端点。
- MCP 工具以本机用户权限运行，只连接你信任的服务与命令。stdio 子进程只继承 SDK 的安全默认环境变量和用户显式配置，不继承 LoomWork 自身进程环境。
- 内置 MCP 固定且不可修改，也不能开启服务级自动审批；逐工具审批设置统一保存在本机工作区。只读查看类默认免审批，写入、删除、网络请求等默认需要审批。它的文件工具被限制在本地工作区沙箱，拒绝绝对路径、路径穿越与符号链接；HTTP 工具阻止链路本地/云元数据地址且不跟随重定向。请检查你把哪些工具设为了免审批，因为这些工具可能无需确认就读文件或发起网络请求。
- 内置工具中的敏感参数（连接器凭据、敏感 HTTP 请求头/查询参数/JSON 字段）在审批视图、工具时间线和持久化的对话历史中会替换为 `***`；执行仍使用模型提供的原始参数。
- 外部 MCP 工具默认必须审批；自动执行是按服务开启的高风险选项，界面用琥珀色开关明确提示。内置 MCP 按工具设置审批（只读默认免审批，高风险默认需审批）；API 连接器的所有接口默认可用，调用审批按接口设置（GET 默认无需批准，其他方法默认需要批准），且不能通过内置 MCP 工具修改审批要求。
- 连接器写入会在审批时展示字段级预览，提交前复核资源，写后回读验证。无法映射到可读响应的字段保持“未验证”，且不提供回档。写入失败会以“无法确认结果”的边界记录在审计中，不会被描述为成功。
- 内部 MCP 策略同时由运行时控制（审批、超时、步数上限、结果截断）强制执行，不只依赖提示词；CI 扫描前端产物，确保不包含策略正文。
- 本地服务包含 Host 白名单、状态变更请求的 Origin / `Sec-Fetch-Site` 校验、1 MB JSON 上限、API `no-store` 与生产 CSP；不开启 CORS。
- **没有登录，也没有本地客户端之间的授权边界。** 登录页、账号、会话、Cookie、GitHub Device Flow 与用户档案均已移除。任何能打开应用或访问 HTTP 服务的人，都可以使用已配置的模型、工具、连接器、API Key 与内置文件工作区。请保持服务仅绑定回环地址（`WORKLOOM_HOST=127.0.0.1`），并保护好操作系统账户与数据目录。
- Electron 渲染进程启用沙箱与上下文隔离，不启用 Node 集成；preload 只暴露冻结的运行时信息；主进程阻止跨源导航并把外链交给系统浏览器打开，不提供任意 IPC 或文件系统桥。
- 不要把本地服务直接暴露到互联网。绑定到非回环地址必须显式设置 `WORKLOOM_ALLOW_REMOTE=true`；如果没有独立可信的网络边界，这等于向所有能访问该地址的人开放全部本地工具能力。请阅读 [SECURITY.md](./SECURITY.md)。

## 质量与测试

```bash
npm run check          # 类型检查 → Lint → 格式检查 → 测试 → Web/服务端构建 → Electron 构建 → 产物扫描
npm run dist:win       # Windows x64 NSIS 安装程序 + zip；默认未签名
npm run dist:mac       # macOS x64 + arm64 dmg + zip；必须在 macOS 上运行
npm run test:myblog    # 可选的真实 myBlog 联调；需要本机 myBlog 后端运行在 127.0.0.1:3002
npm run test:ui        # 无头 Chrome 浏览器冒烟；需先执行构建
npm run test:electron  # 真实 Electron 冒烟；需先执行 desktop:build，并具备图形环境
```

默认测试套件当前包含 18 个测试文件、88 项测试：87 项通过，1 项需要本机 myBlog 的可选联调用例默认跳过（启用后在真实 myBlog 上单独通过）。自动化覆盖：

- 直接本地工作区：认证接口返回 404、无需 Cookie 即共享模型服务与技能、不生成会话或登录文件、默认只绑定回环地址且远程需显式开启、最近使用的旧档案以原子方式迁移并保留旧数据；
- JSON 原子写入、损坏文件保护与路径穿越防护；
- OpenAI SSE 分片解析、思考增量、工具调用增量聚合、非流式兜底、推理强度 400 重试；
- 模型流空闲超时（`MODEL_TIMEOUT`）与本地 API 请求超时（`REQUEST_TIMEOUT`），确保上游停住时不会无限 loading；
- 真实 stdio、Streamable HTTP 与 SSE MCP 服务、密钥掩码、环境隔离、编辑时保留掩码密钥；
- OpenAPI/Swagger 导入（JSON/YAML、`$ref` 解析、不支持操作的导入提示、验证链接规划），以及连接器网关的凭据隔离、参数校验、审批绑定、写前冲突检查、回读验证、审计、回档与回档禁用条件、Bearer/自定义请求头认证，以及对 HTTP 错误与 HTTP 200 `success:false` 的处理；
- AI API 文档检查与生成：粘贴文档的嵌套表格预览；按当前活动模型/服务转换带代码围栏的模型回复且不保存连接器；请求不含工具定义；系统提示声明源内容不可信；Swagger 2.0 输出与 jsonc 围栏、注释和尾随逗号容错；`finish_reason=length` 时自动续写；一次格式修正重试；无效/空回复错误；无模型拒绝；源内容总大小限制；长任务生成的自定义客户端超时；
- 连接器能力策略：所有接口默认启用；GET 默认无需批准、其他方法默认需要批准；逐接口的可用与审批开关；开启批准后的 GET 调用需批准、关闭批准后的写操作无需批准；旧版能力策略的一次性迁移（保留明确停用的读接口与非默认审批值）；内置 MCP 拒绝修改审批要求的请求；
- 内置 MCP：固定条目不可修改、逐工具默认审批分类、覆盖值保存与重载持久化、只读工具自动执行、修改类工具需审批、工作区文件 CRUD 与路径/符号链接隔离、HTTP 请求的重定向/敏感字段处理与安全边界、连接器新增/修改/启停/列表/变更记录、技能 CRUD/启停、历史参数脱敏与拒绝执行；
- 完整 Agent 循环：审批、拒绝、自动执行、技能加载、取消并保存部分结果、错误处理、内部策略不泄露；以及长任务覆盖：12 步任务突破旧的 8 步上限、`finish_reason=length` 自动续写、20,000 字符工具结果完整回传、超过提高后的上限时附带明确总量与续取提示、80 步上限时保存部分正文并以 `limitReached` 标记；
- 安全边界单元测试：末尾带点的元数据主机名、链路本地/云元数据 IP（含 IPv4-mapped IPv6）、DNS 别名地址检查，以及受信任来源的剪贴板权限策略；
- 双语键与占位符一致性，以及源码禁止 localStorage/sessionStorage 的扫描。
- 外观偏好校验（字号预设与自定义边界），以及侧栏设置入口/分隔线、顶栏无语言切换、统一自绘下拉框、主题、语言、字号、非法自定义输入和刷新持久化的浏览器冒烟覆盖。
- 技能初始状态：新本地工作区列表为空，遗留内置记录不展示，Agent 用例自行创建所需自定义技能。

`npm run test:ui` 会直接打开构建后的浏览器应用，确认没有登录页或账号控件，再完成：模型设置页（预设、连接测试、保存、已保存密钥的掩码/更改/取消）→ 欢迎页能力说明与推荐提示词 → MCP 设置页中不可编辑的 LoomWork 内置 MCP 卡片（无服务级启停/编辑/删除控件；17 个工具的审批开关，验证只读/高风险默认值、切换后保存并恢复）以及真实 stdio 外部服务 → API 连接器首次自动出现的新手引导（跳过、刷新页面确认不再自动弹出、从 Guide 重新打开、逐步查看四步）→ 点击 **AI 生成**，上传两个文本文件（并确认图片被跳过）、粘贴内容与补充说明，断言显示当前模型，审查表格中的嵌套字段、类型与缩进，展开原始 JSON，返回修改源内容后重新生成，并点击 **使用此文档**；确认确认前表单始终保持为空、确认后才填入，随后打开表单 **表格查看**，取消表单丢弃该文档并继续原有的本地文件导入流程。保存后还会打开连接器的 **表格查看**，验证解析后的类型、字段说明、无说明时的占位符和嵌套请求体字段。随后断言所有接口默认可用、GET 默认“无需批准”、非 GET 默认“需批准”，并分别切换“可用”和“需要批准”开关关闭再打开以验证持久化。其余覆盖包括测试连接 → 创建第二个连接器，验证标签页切换、卡片隔离和保存后选中状态 → 技能设置页（新工作区为空状态）与知识库页 → 知识库下方独立 **设置** 行（位置、图标与分隔线断言；亮/暗主题、CN/EN、20/18/24 字号与非法自定义输入）→ 刷新验证主题与字号持久化 → 真实审批弹窗 → 通过设置页切换中文 → 无 Cookie 的全新浏览器上下文直接看到共享配置与会话 → 移动端视口。六个设置入口均断言在右侧内容区以 `role=region` 页面渲染、没有弹窗遮罩或对话框、侧栏高亮当前页；另验证从侧栏直接切换设置页，以及移动端选择设置页会收起抽屉、页面头部保留侧栏开关。末尾连接器写入流程覆盖：真实审批窗口中的字段差异预览、批准后写入并验证、按当前标签页过滤的变更审计，以及在界面中回档并恢复上游值。截图输出到 [`docs/assets`](./docs/assets)：包括本 README 使用的中文界面截图（文件名以 `-zh` 结尾，另含中文对话图 `chat-zh.png`）以及 [README.md](./README.md) 使用的英文截图。Chrome 不在默认位置时设置 `CHROME_PATH`。

`npm run test:myblog` 是对本机 myBlog 后端（`127.0.0.1:3002`）的可选真实联调。测试在该后端的本地 `.env` 中读取 `JWT_SECRET`，在内存中签发短时令牌，启用导入的读取与更新能力，读取一篇临时草稿文章，经 Agent 审批流程修改标题，回读真实验证，再回档恢复标题并删除临时记录。验证所用的 myBlog 版本自身 `POST /api/blog/create` 因 `posts.postsId` 没有默认值/自增而返回 500；因此测试夹具直接插入一条带唯一标题的自有草稿记录，并在结束后精确删除这一条。测试不修改 myBlog 源码、表结构或既有文章。未设置 `LOOMWORK_MYBLOG_LIVE=1` 时，该测试在 `npm test` 中跳过。

`npm run test:electron` 通过 Playwright 启动构建后的 Electron 应用，验证内嵌回环服务可访问、preload 桥存在，以及桌面窗口无需登录即可直接进入聊天壳，并输出英文 `docs/assets/desktop-chat.png` 与中文 `docs/assets/desktop-chat-zh.png`。无头 Linux 请用 `xvfb-run` 运行。单元、集成、浏览器与 Electron 测试都不会访问外部模型服务或第三方 MCP。

## 国际化

完整 `zh-CN` 与 `en-US` 词典位于 [`src/client/locales`](./src/client/locales)。界面静态文案、按钮、空状态、错误、警告与 ARIA 标签均已本地化；服务端返回稳定错误码，由客户端翻译。打开侧栏“知识库”下方的 **设置** 行，在 **显示与通用设置** 页中切换 CN/EN；切换立即生效，并通过 IndexedDB 持久化。顶栏不再提供语言切换。技能由用户自行创建或导入，系统不预置内置模板。

贡献文案时请同时更新两份词典，保持插值占位符一致，并运行 `npm test`。

## 文档

| 文档 | 内容 |
| --- | --- |
| [产品方案与验收规范](./docs/zh-CN/01-product-spec.md) | 范围、需求编号、验收标准、明确的非目标 |
| [工程规范](./docs/zh-CN/02-engineering-standards.md) | 架构、数据/API 契约、安全规则、测试、发布流程 |
| [AI 工作台可执行方案](./docs/zh-CN/03-ai-workbench-plan.md) | 把 Agent 基座发展为受治理的企业工作台的落地计划 |
| [验收记录](./docs/zh-CN/04-acceptance-report.md) | 需求追踪、验证命令与证据 |
| [API 中台自动化方案](./docs/zh-CN/05-api-middle-platform-automation-plan.md)（[PDF](./docs/exports/LoomWork-企业中台API自动化方案-v0.3-20261229.pdf)） | 通用多中台连接器工厂与零改造旁路接入的设计方案。首个本地纵向切片（OpenAPI/Swagger 导入、凭据加密、读工具、带预览/审批/回读验证/审计/限时回档的写操作）已实现；协议适配器、策略包、企业网关与其余路线图仍为设计。PDF 为 v0.3 设计快照，首版实现记录见 Markdown 附录 B |
| [架构决策记录](./docs/adr) | 本地优先架构（部分被取代）、持久化、隐藏提示词策略、Electron 桌面壳；已被取代的 GitHub 登录 ADR 作为历史保留 |
| [更新日志](./CHANGELOG.md) / [路线图](./ROADMAP.md) | 版本变化与后续里程碑 |

详细设计文档目前以简体中文撰写，英文读者可先阅读 [English project overview](./docs/en/OVERVIEW.md)；欢迎补充完整英文翻译。

## 当前状态与路线图

v0.1.0 是基座版本。初始本地 Web 基线随后扩展了 Electron 桌面外壳和参考项目形态的深色交互：顶栏、会话侧栏，以及从侧栏在右侧内容区打开的六个设置页（模型、MCP、技能、API 连接器、知识库、外观与通用设置）。应用现在无登录、无按用户隔离，打开即进入唯一的本地工作区。配置不再以弹窗承载；工具审批、删除与回档确认等需要打断操作的交互仍保留为弹窗。知识库有意保持为**开发中入口**，不提供伪装的上传器或玩具检索。AI 工作台方案给出了如何在基座之上构建受控动作层、策略引擎、审批、审计与持久化记忆；API 中台自动化专题方案描绘了更完整的“通用多中台、零改造旁路接入”方向，其中首个本地连接器切片已实现（见第 3 节），而协议适配器、领域能力包、企业策略/RBAC 与团队网关仍是后续工作。该实现由 API 文档驱动，没有对 myBlog 或商品业务硬编码。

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

LoomWork 的功能范围、本地优先理念与桌面交互参考了 [`qqqsdx/chat-desktop`](https://gitee.com/qqqsdx/chat-desktop)（AGPL-3.0）。LoomWork 为独立实现，不复制该项目的源代码、界面文案、技能文本或提示词内容。参考项目使用自建手机号登录；LoomWork 有意采用无需登录的本地工作区。LoomWork 的桌面壳启动内嵌本地服务，并将 MCP 提示词有意收敛为服务端内部策略。交互对齐覆盖应用外壳、侧栏、欢迎区、输入区与设置区；按用户后续要求，侧栏六个配置入口已改为右侧内容区页面，审批与确认类交互仍为弹窗；未引入参考项目中的附件、语音、招聘/简历功能与内置 MCP 服务。
