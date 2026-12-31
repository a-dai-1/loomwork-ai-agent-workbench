# LoomWork v0.1.0 验收记录（含 Electron 桌面迁移、外观设置、API 连接器、内置 MCP、逐工具审批/标签页、右侧设置页、超时加固、Agent 长任务改进与无登录本地工作区）

> 日期：2026-12-31
> 验收基线：[产品方案与验收规范](./01-product-spec.md)、[工程规范](./02-engineering-standards.md)、[AI 工作台可执行方案](./03-ai-workbench-plan.md)  
> 后续更新（2026-12-30）：Chrome / Google 登录已按最新要求完整移除，见第 18 节；此前各节中涉及该功能及其测试的内容仅作为当时的历史验收记录保留。
> 后续更新（2026-12-31）：全部登录、GitHub Device Flow、本地预览账号、会话 Cookie 与按用户隔离已移除，改为打开即用的单一本地通用工作区，见第 20 节；第 1–19 节中涉及登录、账号、Cookie、GitHub Client ID、预览档案与登录冒烟的内容均为当时的历史记录，不再代表当前实现。
> 结论：v0.1.0 初始范围内的 P0/P1/P2 需求已实现并通过自动化与浏览器冒烟验证；随后完成 Electron 桌面迁移与参考项目交互对齐，并通过真实 Electron 冒烟。此前已完成外观与通用设置（亮色/暗色主题、CN/EN、通用字号）以及界面修订：移除顶栏语言切换与悬浮设置按钮、将通用设置入口迁移至侧栏“知识库”下方的独立“设置”行、统一优化模型与推理强度等下拉框，并移除内置技能种子。**API 连接器首版**已落地通用 OpenAPI/Swagger 文档导入、加密凭据、连接测试、读写能力开关、审批前字段预览、审批绑定与写前复核、写后回读验证、变更审计和 24 小时限时回档；已通过类型检查、**81 项默认通过测试**、构建与浏览器/Electron 冒烟，并使用本机真实 myBlog 后端完成了读取、审批更新、验证、回档与清理的真实联调。联调同时发现 myBlog 自身 `POST /api/blog/create` 因 `posts.postsId` 无默认值返回 HTTP 500，已作为外部缺陷如实记录，未修改 myBlog 源码、表结构或既有文章。**内置 MCP 与连接器整改已完成用户提出的四项问题**：API 连接器四步新手引导只在首次空列表进入时自动展示一次，已展示状态保存在本机；连接器改为按连接器分标签页展示；变更审计只跟随当前标签页过滤，已删除连接器的审计保留在归档标签页；内置 MCP 的 17 个工具支持逐个设置是否需要审批，只读查看类默认免审批、写入/删除/网络请求等默认需审批，覆盖值按用户保存。**界面调整**：侧栏底部的模型、MCP 服务、技能、API 连接器、知识库与“设置”六个配置入口均改为在右侧内容区以页面展示，不再打开弹窗；聊天主区在页面上方被替换，侧栏保持可见并标记当前页，页头提供侧栏开关、返回箭头和标题，页脚提供“返回对话”与原有操作。MCP/技能/连接器的表单与新手引导留在所属设置页内，工具审批、删除与回档确认仍保留弹窗。**加载问题排查与超时加固**：确认当前 GitHub 登录等待来自 `github.com:443` 不可达（约 15 秒超时后提示网络原因）；同时修复模型请求/流无空闲超时与普通本地 API 无默认超时的问题，模型 60 秒无数据或本地 API 60 秒无响应会结束 loading 并给出本地化错误。**Chrome / Google 登录**：在 GitHub Device Flow 之外新增 **使用 Chrome 登录 / Continue with Chrome**；采用 Google OAuth 2.0 Authorization Code + PKCE，系统 Chrome 打开授权页，经本机 loopback 回调与原始页面轮询自动登录；Web 与 Electron 冒烟均已通过，真实 Google 登录需要部署者配置自己的 Desktop OAuth Client ID。**Agent 长任务**：单次运行步数上限由 8 提升至 80，工具结果与时间线预览上限均提升 10 倍；模型因输出长度停止时自动续写，工具结果截断时附带总量与续取说明，达到步数上限时保留已生成内容与工具步骤并提示可继续，不再丢弃中间结果。知识库实际功能、签名安装包、企业策略/RBAC 与团队网关仍按文档明确为后续范围。GitHub OAuth App `LoomWork Local` 已在本机创建，公开 Client ID 已写入被忽略的 `.env`，应用内嵌服务向真实 GitHub 发起 Device Flow 已返回成功；真实 GitHub 账号的最终授权与登录后状态仍待用户完成。

## 1. 自动化验证结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck` | 通过（client + server/tests/electron 两个项目） |
| Lint | `npm run lint` | 通过，无 error / warning |
| 格式检查 | `npm run format:check` | 通过 |
| 单元与集成测试 | `npm run test` | **18 个测试文件、82 项测试：81 项通过，1 项真实 myBlog 联调用例默认跳过**；`npm run test:myblog` 单独通过 1 项 |
| 生产构建 | `npm run build`、`npm run build:electron` | 通过；前端 2576 个模块转换为 4 个客户端产物文件；服务端 ESM 单文件 258.19 KB；Electron 主进程 `main.cjs` 268.85 KB 与 `preload.cjs` 构建成功（CJS，无 `import.meta` 告警） |
| 产物隔离扫描 | `npm run verify:dist` | 通过：客户端产物不含内部 MCP 策略标记/正文；服务端与 Electron 产物包含策略；Electron 入口与 preload 桥产物存在 |
| 浏览器端到端冒烟 | `npm run test:ui` | 通过：登录（顶栏无语言下拉与悬浮设置按钮）→ 模型设置页（预设/连接测试/保存，默认模型下拉框；断言在右侧内容区以 `role=region` 页面渲染、无弹窗遮罩或对话框、侧栏高亮当前页且聊天输入区不可见；保存后回到对话）→ MCP 设置页（固定的 LoomWork 内置 MCP 卡片：无服务级启停/编辑/删除/重连控件；17 个工具各自带审批开关，验证只读/高风险默认值并切换持久化；真实 stdio 连接、测试、展开工具）→ API 连接器页首次自动出现的新手引导（跳过、刷新后不再自动出现、从 Guide 重新打开、逐步查看四步）→ API 连接器载入 OpenAPI 文件、自动建议基础地址、保存、启用写能力、连接测试 → 创建第二个连接器，验证两个标签页、保存后选中新标签页、仅显示当前卡片 → 技能设置页（新用户空状态，不预置模板）与知识库页 → 侧栏“知识库”下方分隔线后的独立“设置”行（图标 + 文字）→ 外观设置页的亮色/暗色主题、CN/EN、字号 20 → 自定义 18 → 24 px、非法自定义字号不生效、刷新后主题与字号保留、亮色对话与工具时间线 → 真实 MCP 审批弹窗 → 工具执行 → 刷新持久化 → 通过设置页切换中文 → 第二用户隔离 → 重新登录数据保留 → 移动端视口（顶栏菜单按钮打开抽屉、选择知识库页后抽屉自动收起、页头侧栏开关可见、返回对话）。末尾连接器写入流程：对话触发 → 审批窗口展示字段差异/回读接口/回档提示 → 批准后写入并回读验证 → 变更审计只显示当前标签页记录（切换到第二连接器时为 0 条并隐藏已验证记录）→ 在界面中回档并恢复上游值；再验证从侧栏直接切换到其他设置页时右侧内容原位替换与当前项高亮 |
| GitHub 登录页端到端冒烟 | `npm run test:github-ui` | 通过：GitHub 模式（非 demo）连接本地假上游 → 仅显示 GitHub 入口 → 一次性代码与验证链接 → `authorization_pending` 重试后自动登录 → HttpOnly 会话 Cookie → 刷新保持登录 → 登出；`sessions.json` 不含 access token；数据按 GitHub 数字 ID 归属；验证真实 GitHub 所需请求头 |
| Chrome / Google 登录页端到端冒烟 | `npm run test:google-ui` | 通过：非 demo 模式同时配置 GitHub 与假 Google 上游 → 登录页同时显示 GitHub 与 Chrome 两个入口及分隔线 → 点击 Chrome 登录自动打开新标签页供 Google 授权 → PKCE(S256) 授权、回环回调、token/userinfo 请求契约 → 原页面自动登录为 Chrome Smoke → HttpOnly/SameSite=Lax Cookie → 刷新保持登录 → 登出恢复双入口；`sessions.json` 不含 Google access token，数据按 Google `sub` 归属 |
| 桌面端到端冒烟 | `npm run test:electron`（Electron 45.8.3） | 通过：内嵌回环服务、preload 桥、登录页、demo 登录与聊天壳、5 个侧栏配置入口 + 知识库下方分隔线与独立设置入口、模型选择器、顶栏无语言切换；渲染层无未预期错误 |
| GitHub + Electron 登录冒烟 | `npm run test:electron:github`（Electron 45.8.3） | 通过：GitHub 模式内嵌服务 → 一次性代码 → 点击“Open GitHub”调用系统浏览器打开验证 URL（测试中进程内记录）且不新开第二个窗口 → pending 轮询后自动登录 → 刷新保持登录；上游请求头与表单契约正确 |
| Chrome / Google + Electron 登录冒烟 | `npm run test:electron:google`（Electron 45.8.3） | 通过：GitHub + Google 双提供方 → 两个登录入口均显示 → 点击 Chrome 登录后授权 URL 交给 Chrome 启动器（测试中进程内记录，不实际启动 Chrome）且 LoomWork 窗口不导航、不新开窗口 → 模拟系统 Chrome 跟随 Google 回环重定向 → 自动登录为 Chrome Smoke → 刷新保持登录；PKCE、token/userinfo 契约正确，access token 不落盘 |
| 完整质量门禁 | `npm run check` | 通过（以上 typecheck、lint、format:check、test、build、build:electron、verify:dist 组合） |

> 浏览器层 `test:ui`、`test:github-ui`、`test:google-ui` 使用 Playwright Core 驱动隔离的 Chrome 无头实例，不触碰用户已有浏览器资料：`test:ui` 使用 demo 档案，GitHub 冒烟连接本地假 GitHub 上游，Google 冒烟连接本地假 Google 上游。三个 Electron 冒烟由 Playwright `_electron` 启动构建后的桌面应用：demo 冒烟使用本地预览档案，GitHub 冒烟记录 `shell.openExternal` 收到的验证链接，Google 冒烟在 `LOOMWORK_SMOKE_TEST=1` 下记录主进程 Chrome 启动器收到的授权 URL 并模拟系统 Chrome 跟随回环重定向，均不实际启动外部浏览器。六个冒烟均使用隔离数据目录。实测环境为 Windows；无头 Linux 需以 Xvfb 运行 Electron。上述冒烟未访问真实 GitHub、Google、模型服务或第三方 MCP；真实 myBlog 联调通过 `npm run test:myblog` 单独执行，见第 9 节。

## 2. 测试覆盖清单

| 测试文件 | 数量 | 覆盖要点 |
| --- | --- | --- |
| `tests/unit/json-store.test.ts` | 3 | 缺失文件回退、原子写入无残留临时文件、损坏 JSON 不覆盖原文件、路径穿越与存储键白名单 |
| `tests/unit/openai.test.ts` | 6 | SSE 任意分片、思考与正文增量、工具调用增量聚合、非流式 JSON 兜底、推理参数 400 重试、API Key 脱敏、流内错误事件、模型流空闲超时（`MODEL_TIMEOUT`） |
| `tests/unit/client-api.test.ts` | 1 | 本地 API 请求挂起时在 60 秒后以 `REQUEST_TIMEOUT` 收敛，避免设置页/启动状态无限加载 |
| `tests/unit/security-boundaries.test.ts` | 6 | 元数据主机名规范化（大小写与尾点）、链路本地/云元数据 IPv4/IPv6/IPv4-mapped 地址、DNS 全部解析结果校验、DNS 失败回退、Google 授权源白名单与路径/凭据限制、Electron 渲染层权限仅允许受信任应用源的剪贴板写入 |
| `tests/unit/prompt-isolation.test.ts` | 3 | 内部策略按是否存在工具进行注入/不注入、技能只注入目录不注入正文、客户端源码扫描 |
| `tests/unit/skill-markdown.test.ts` | 4 | frontmatter 引号、无 frontmatter 文件名回退、空正文拒绝、导出/导入往返与标识规范化 |
| `tests/unit/i18n.test.ts` | 4 | 中英键集合一致、无空翻译、占位符一致、客户端源码不出现 localStorage/sessionStorage |
| `tests/unit/preferences.test.ts` | 2 | 字号预设 `[12, 14, 16, 20, 24]`、自定义字号归一化、上下界裁剪与非法值回退 |
| `tests/integration/auth.test.ts` | 4 | Device Flow pending → authenticated、scope 仅 `read:user` 且不带 `client_secret`、Cookie 属性、会话仅存摘要、access token 不落盘、登出、401、跨用户数据隔离、用户名修改后数据归属不变、同源/跨站/超大请求/坏 JSON 校验、预览模式与无默认技能种子 |
| `tests/integration/google-auth.test.ts` | 4 | Google OAuth Authorization Code + PKCE（S256）完整流程、回环回调、state 单次消费、token/userinfo 契约、回调页不含 token、HttpOnly/SameSite=Lax 会话、重放过期、登出；可选 Desktop client secret 不暴露且 token 交换携带；取消/无效 state/上游失败不创建会话；按 Google `sub` 隔离且改名后数据归属不变 |
| `tests/integration/providers.test.ts` | 3 | 模型服务 CRUD、密钥永不回传、测试连接使用已保存 Key、编辑保留/替换/清除 Key、错误脱敏、重名/非法输入校验、当前模型选择与删除归一化 |
| `tests/integration/mcp.test.ts` | 5 | 真实 stdio / Streamable HTTP / SSE MCP 服务连接、工具发现、测试连接不落盘、密钥掩码与编辑保留、启停、自动执行开关、重连、失败隔离、参数校验、跨用户拒绝 |
| `tests/integration/skills.test.ts` | 2 | 新用户技能初始为空、不按语言播种、过滤遗留内置记录、创建/更新/启停/删除、校验失败、跨用户隔离与 404 |
| `tests/integration/agent.test.ts` | 10 | 真实 MCP 工具 + 审批 + `load_skill` 全链路、跨用户审批拒绝、拒绝工具后继续、自动执行、12 步任务突破旧的 8 步上限、`finish_reason=length` 自动续写、长工具结果完整回传与超过 120,000 字符时的明确截断说明（20,000 字符时间线预览）、80 步上限保留部分内容并持久化、取消并保存部分结果、运行中删除返回 409、模型上游错误保留用户消息、无模型时不创建会话、系统策略仅到模型且不泄露到 HTTP/流/存储 |
| `tests/unit/connectors-openapi.test.ts` | 5 | myBlog 测试文档的操作/验证链接、Swagger 2.0 YAML 与 basePath、本地 `$ref`、带提示跳过不支持操作、拒绝危险路径和未知版本 |
| `tests/integration/connectors.test.ts` | 11 | 导入与凭据隔离、连接测试、读取与参数校验、审批前预览、拒绝不写入、批准后写入/回读/审计/回档、重复回档拒绝、审批期间资源与连接器地址变化保护、配置变化后旧变更不可回档、HTTP 200 `success:false` 与 HTTP 5xx 失败审计、验证失败与字段缺失禁用回档、自定义请求头认证、错误凭据测试、元数据地址拒绝、跨用户隔离 |
| `tests/integration/builtin-mcp.test.ts` | 8 | 固定的内置 MCP 条目与不可修改性、逐工具默认审批分类、覆盖值保存与重载持久化、只读工具自动执行、覆盖后重新需要审批、工作区文件 CRUD/路径穿越与绝对路径拒绝、HTTP 请求与重定向/元数据/请求头安全、连接器创建/更新/启停/列表/变更记录、技能全部操作、内置工具审批与凭据脱敏、拒绝后不执行 |
| `tests/integration/myblog-live.test.ts` | 1（默认跳过） | 本机真实 myBlog 的读取、审批更新标题、回读验证、回档恢复与临时记录清理；需 `LOOMWORK_MYBLOG_LIVE=1`（`npm run test:myblog`） |

上述 18 个测试文件、82 项测试中，81 项默认通过；唯一默认跳过的是需要本机 myBlog 后端的真实联调用例，`npm run test:myblog` 单独通过 1 项。迁移和本轮新增未删减既有测试。浏览器层另有 `test:ui`、`test:github-ui`、`test:google-ui`，Electron 层有 `test:electron`、`test:electron:github`、`test:electron:google` 六个端到端冒烟脚本；GitHub 登录冒烟共享 `scripts/fake-github-upstream.mjs`，Google 登录冒烟共享 `scripts/fake-google-upstream.mjs`。

## 3. 需求追踪与验收状态

### 3.1 身份、会话与隔离

| 需求 | 状态 | 实现/证据 |
| --- | --- | --- |
| AUTH-01 GitHub Device Flow | 通过 | `server/auth/github.ts`、`routes/auth.ts`；auth 集成测试验证 `device_code`/access token 不回传、不落盘；`test:github-ui` 以 GitHub 模式与假上游验证登录页一次性代码、验证链接、pending 轮询、自动登录、会话 Cookie 与登出；`test:electron:github` 验证桌面端代码页、外链交给系统浏览器且不新开窗口、自动登录与刷新保持 |
| AUTH-02 不可变标识主键 | 通过 | `server/auth/user-store.ts` 生成 `github:<id>` / `gh-<id>`，Google 使用 `google:<sub>` / `google-<sub>`；auth 测试覆盖 GitHub 与 Google 改名/改邮箱后数据仍可见 |
| AUTH-03 强制登录 | 通过 | auth 中间件；匿名访问 providers/me/logout 全部 401 |
| AUTH-04 会话安全 | 通过 | HttpOnly、SameSite=Lax、Cookie 属性断言、`sessions.json` 仅含摘要、过期清理 |
| AUTH-05 登出与连接释放 | 通过 | 登出删除会话；关闭时 `UserContextRegistry.closeAll()` 关闭 MCP 客户端；多会话模型保留 |
| AUTH-06 本地预览模式 | 通过 | 仅 `WORKLOOM_AUTH_MODE=demo` 启用；GitHub/Google 模式请求 demo 返回 403；demo 模式请求 GitHub/Google 登录返回 503；配置缺省不回退 demo |
| AUTH-07 数据隔离 | 通过 | auth/providers/mcp/skills/agent 跨用户用例；全部 404/空列表，不泄露存在性 |
| AUTH-08 隐私最小化 | 通过 | GitHub scope 断言为 `read:user`、无 email；Google scope 断言为 `openid email profile`、无 offline/refresh token；两类 access token 仅在内存中用于一次资料读取；日志不输出 Token/授权码/secret |
| AUTH-09 Chrome / Google 登录 | 通过 | `server/auth/google.ts`、`routes/auth.ts`、`LoginPage.tsx`、`electron/main.ts`；集成测试覆盖 Authorization Code + PKCE(S256)、回环回调、state 单次使用、取消/无效 state/上游失败、可选 Desktop client secret、token 不落盘、`sub` 隔离与改名归属；`test:google-ui` 与 `test:electron:google` 验证双入口、Google 授权页打开、自动登录、刷新持久化与登出。真实 Google 登录需要部署者配置自己的 `GOOGLE_CLIENT_ID`（必要时 `GOOGLE_CLIENT_SECRET`） |

### 3.2 模型与对话

| 需求 | 状态 | 实现/证据 |
| --- | --- | --- |
| MODEL-01 模型配置 | 通过（界面范围调整） | providers 集成测试覆盖创建、列表、编辑、删除；桌面版模型设置页按参考交互编辑当前活动服务（预设/自定义、Base URL、模型列表、默认模型）；多服务商 API 与存储格式保留 |
| MODEL-02 密钥不回传 | 通过 | API 响应/列表/磁盘行为测试；前端仅显示 `hasApiKey`；错误脱敏 |
| MODEL-03 当前模型 | 通过 | selection 接口与删除归一化测试；对话顶栏模型下拉/无模型引导；UI 冒烟覆盖 |
| MODEL-04 连接测试 | 通过 | providers 集成测试验证真实 `/chat/completions`、stream:false、max_tokens:1、已保存 Key 复用、错误回显脱敏 |
| MODEL-05 流式对话 | 通过 | OpenAI 单元测试 + Agent 集成测试；UI 冒烟真实流式显示 |
| MODEL-06 深度思考 | 通过（单元/代码） | 单元测试验证 `reasoning_effort` 与 400 回退；对话页提供开关/强度并持久化到 IndexedDB；无头冒烟未触发真实推理增量 |
| CHAT-01 会话持久化 | 通过 | Agent 测试断言写入；UI 冒烟刷新后消息/工具调用仍在 |
| CHAT-02 会话管理 | 通过（界面范围调整） | 后端支持新建、重命名、删除与运行中 409；桌面交互提供新建、切换、删除，重命名仅保留 API 与存储行为 |
| CHAT-03 流式呈现 | 通过 | 事件流 + 思考折叠 + 工具时间线；UI 截图（深色气泡、模型标签、工具时间线） |
| CHAT-04 工具审批 | 通过 | 默认审批、跨用户拒绝、批准后执行、拒绝后继续、UI 冒烟批准真实 MCP 工具 |
| CHAT-05 自动执行（P2） | 通过 | 服务端 PATCH autoApprove；Agent 集成测试确认无 approval 事件并完成工具调用；界面明确告警 |
| CHAT-06 停止生成 | 通过 | 取消集成测试验证 `aborted: true`、部分内容持久化、运行中会话删除 409；路由保持事件流发送最终结果 |
| CHAT-07 循环上限与结果截断 | 通过（代码/测试） | 常量 `agentIterations=80`、`toolResultChars=120000`、`toolPreviewChars=20000`、上下文最近 20 条；Agent 测试覆盖 12 步正常完成、80 步上限保留部分内容、`finish_reason=length` 自动续写、20,000 字符结果完整回传与 130,000 字符结果按上限截断并附带总量/续取提示；不再以静默省略号截断工具结果 |
| CHAT-08 安全渲染 | 通过（代码审查） | `react-markdown` 未启用 raw HTML；链接强制 `target=_blank` + `noopener noreferrer`；图片不自动加载 |

### 3.3 MCP 与内部提示词

| 需求 | 状态 | 实现/证据 |
| --- | --- | --- |
| MCP-01 三种传输 | 通过 | SDK 客户端；集成测试分别启动真实 stdio / Streamable HTTP / SSE 服务 |
| MCP-02 服务管理 | 通过 | CRUD、启停、重连、测试不落盘、工具与 Schema 展示 |
| MCP-03 真实调用 | 通过 | Agent 测试通过真实 stdio 工具 `echo` 执行并回传结果；工具名唯一映射 |
| MCP-04 密钥只写 | 通过 | API 响应掩码、编辑保留原值、错误脱敏、磁盘存在性断言 |
| MCP-05 子进程环境隔离 | 通过 | Agent 测试中 `WORKLOOM_TEST_PARENT_SECRET` 未出现在工具输出；显式 `TEST_SECRET` 正常注入 |
| MCP-06 状态与错误 | 通过 | 连接失败不崩溃，卡片显示 error；重连与删除稳定 |
| MCP-07 校验与唯一性 | 通过 | 缺命令、非法 URL、非法 env 键、非法 header、新建掩码值、重名均被拒绝 |
| PROMPT-01 保留内部能力 | 通过 | `buildSystemPrompt` 仅在含 MCP 工具时包含策略；模型请求体断言包含策略 |
| PROMPT-02 不对外暴露 | 通过 | 无设置路由/界面；HTTP 事件、最终响应、会话存储均断言不含策略标记/正文 |
| PROMPT-03 前端不含策略 | 通过 | `verify:dist` + 单元源码扫描；服务端 bundle 正向包含检查 |

### 3.4 技能、知识库与体验

| 需求 | 状态 | 实现/证据 |
| --- | --- | --- |
| SKILL-01 技能管理 | 通过 | 服务端 CRUD/校验/隔离集成测试；侧栏技能设置页、表格/表单与删除确认弹窗 |
| SKILL-02 按需加载 | 通过 | Agent 测试 `load_skill` 执行并回传正文；客户端工具时间线可见 |
| SKILL-03 无默认技能 | 通过 | 新用户技能列表为空；locale 请求与用户切换不会触发播种；旧数据中 `source=builtin` 记录被 API 过滤；测试在用例内自行创建所需自定义技能 |
| SKILL-04 导入/导出 | 通过（单元/界面） | 纯函数测试 frontmatter 往返；界面提供导入预填与导出下载（未在无头浏览器中实际点选下载） |
| SKILL-05 安全边界 | 通过 | 技能只返回提示正文，不授予工具/文件/命令权限；工具只能加载已启用技能 |
| KB-01 入口保留 | 通过 | 侧栏底部 Knowledge 入口；知识库页显示“开发中”与规划说明 |
| KB-02 不伪造能力 | 通过 | 无上传/检索接口；`GET /api/knowledge` 仅返回 `{status:"planned", available:false}`；Agent 不注入知识工具 |
| KB-03 未来契约 | 通过 | 知识库页与 AI 工作台方案说明 JSON 元数据 + IndexedDB/服务端存储、检索、引用与按用户隔离 |
| I18N-01 双语完整 | 通过 | 键集、占位符、空值测试；界面全量词典；UI 冒烟实际切换中文 |
| I18N-02 切换与持久化 | 通过 | `<html lang>` 断言；顶栏语言切换已移除，仅通过侧栏设置页切换语言；语言存 IndexedDB（UI 冒烟跨登录仍为中文）；源码禁用 localStorage |
| I18N-03 本地化格式 | 通过（代码/UI） | 错误码前端映射；`Intl.DateTimeFormat` 时间；UI 英文/中文截图 |
| I18N-04 默认语言 | 通过（代码/人工） | `navigator.language` 默认选择；单测字典完整；无头浏览器上下文初始 `en-US` |
| UX-01 响应式 | 通过 | 桌面 1360×860 与移动 390×844 UI 冒烟截图；桌面会话栏收起、移动端会话抽屉、右侧设置页（移动端选择后抽屉收起、页头保留侧栏开关）与审批弹窗；Electron 窗口 1360×900、最小 980×660 |
| UX-02 无障碍 | 通过（实现/冒烟部分） | 语义标签、图标按钮 `aria-label`；六个设置页使用 `role=region`、`aria-labelledby`，侧栏当前入口 `aria-current="page"`；审批/删除/回档确认弹窗使用 `role=dialog`/`aria-labelledby`/Esc/焦点循环；Toast `aria-live`；Playwright 使用可访问角色定位；未引入 axe 自动化审计 |
| UX-03 视觉标准 | 通过 | 深色与亮色两套设计令牌（默认深色；紫蓝渐变强调）、无远程字体、`prefers-reduced-motion`、统一自绘下拉框、深色与亮色截图验收 |
| UX-04 外观与通用设置 | 通过 | 设置入口位于侧栏“知识库”下方的分隔线之后，为带图标和文字的独立一行，仅登录后可用；`AppearanceSettings.tsx` 提供亮/暗主题、CN/EN 与字号预设/自定义；主题与字号即时应用到根节点与全界面；`tests/unit/preferences.test.ts` 校验字号预设与归一化；`test:ui` 覆盖入口/分隔线、主题、语言、20/18/24 字号、非法输入与刷新持久化 |

### 3.5 数据与开源交付

| 需求 | 状态 | 实现/证据 |
| --- | --- | --- |
| DATA-01 本地 JSON | 通过 | `readJsonFile`/`writeJsonAtomic` 单测；损坏文件抛错且原文件不变 |
| DATA-02 IndexedDB | 通过 | `client/lib/prefs.ts` 原生 IndexedDB，保存 `locale`、`theme`、`fontSize`、`reasoningEnabled`、`reasoningEffort`；单测/源码扫描无 localStorage；UI 冒烟验证语言、主题、字号刷新后保留 |
| DATA-03 无外部存储/遥测 | 通过 | 无数据库/分析脚本/外部字体；仅 OAuth、模型与用户 MCP 外部请求 |
| OSS-01 许可证 | 通过 | 官方 Apache-2.0 全文 `LICENSE`，`package.json` 一致 |
| OSS-02 文档 | 通过 | 英文/中文 README、英文项目概览、产品方案、工程规范、AI 工作台方案、API 中台自动化方向评审稿、6 个 ADR（含 Electron 桌面壳与 Chrome / Google 登录）、CHANGELOG、ROADMAP |
| OSS-03 社区健康文件 | 通过 | CONTRIBUTING、CODE_OF_CONDUCT、SECURITY、Issue/PR 模板、Dependabot、GitHub Actions CI |
| OSS-04 质量门禁 | 通过 | 本地 `npm run check` 全绿（含 `build:electron` 与 Electron 产物扫描）；CI 使用相同命令与 Node 22 |
| OSS-05 可复现 | 通过 | `package-lock.json` 已生成并保留；`.env.example` 列明配置；无真实密钥/用户数据入库 |

## 4. 浏览器验收证据

`npm run test:ui` 使用隔离数据目录与独立本地假模型，启动构建后的真实应用；所有外部服务均在 `127.0.0.1`，不访问公网。界面已按参考项目交互重做为桌面风格（顶栏 + 会话侧栏 + 右侧内容区；配置入口为右侧设置页，审批/删除/回档确认为弹窗），并支持深色（默认）/亮色主题、CN/EN 语言与 12–32 px 通用字号。截图输出至 [`docs/assets`](../assets)：

| 截图 | 场景 |
| --- | --- |
| [login.png](../assets/login.png) | 英文登录页（深色遮罩、居中登录卡、GitHub 登录、本地预览档案；顶栏无语言切换、无悬浮设置按钮） |
| [github-login-device.png](../assets/github-login-device.png) | GitHub 模式下的 Device Flow 登录页（本地假上游，一次性代码与“Open GitHub”验证链接） |
| [google-login.png](../assets/google-login.png) | 同时配置 GitHub 与 Google 后的登录页：Continue with GitHub、分隔线与 Continue with Chrome 双入口（本地假 Google 上游） |
| [login-chrome-unconfigured.png](../assets/login-chrome-unconfigured.png) | 仅配置 GitHub、未配置 Google 时的登录页：Continue with Chrome 仍显示但为禁用态，下方提示框说明在 `.env` 中设置 `GOOGLE_CLIENT_ID (Desktop app)` 后重启 |
| [google-login-success.png](../assets/google-login-success.png) | 系统浏览器中 Google 授权完成后的本地回环回调结果页（“Google 登录成功”，不承载会话或 access token） |
| [google-login-timeout.png](../assets/google-login-timeout.png) | 授权页等待超时后的登录页：等待面板关闭并恢复登录入口，顶部提示检查 Chrome 页面访问/网络/VPN/代理后重试 |
| [chat-setup.png](../assets/chat-setup.png) | 新用户欢迎页（圆形渐变图标、欢迎语、三条胶囊建议、无模型引导、侧栏底部配置入口、知识库下分隔线与“设置”行、顶栏无语言切换） |
| [model-settings.png](../assets/model-settings.png) | 右侧模型设置页（侧栏当前项高亮、页头侧栏开关/返回箭头/标题、固定页脚；预设、Base URL、已保存密钥状态、默认模型的自绘下拉框、连接测试结果） |
| [mcp-settings.png](../assets/mcp-settings.png) | 右侧 MCP 设置页（固定的 LoomWork 内置 MCP 卡片与服务级只读说明；下方通过真实表单添加 stdio 外部服务并展开工具） |
| [mcp-builtin-settings.png](../assets/mcp-builtin-settings.png) | 内置 MCP 的 17 个工具各自带审批开关（只读工具默认“无需审批”，写入、删除、网络请求等默认“需要审批”） |
| [connector-tabs.png](../assets/connector-tabs.png) | API 连接器的两个标签页（状态点、接口数量、保存新连接器后的选中状态；仅显示当前连接器卡片） |
| [connector-guide.png](../assets/connector-guide.png) | API 连接器首次自动出现的新手引导（第 1 步与四步进度条） |
| [connector-guide-rollback.png](../assets/connector-guide-rollback.png) | 新手引导第 4 步（验证、回档、审计与线上数据提示） |
| [connector-form.png](../assets/connector-form.png) | API 连接器导入表单（从本地 OpenAPI 文件载入并自动建议基础地址） |
| [connector-settings.png](../assets/connector-settings.png) | 右侧 API 连接器设置页（连接器标签页、文档摘要、读写能力开关、连接测试结果、页头与“返回对话”页脚） |
| [chat-connector-approval.png](../assets/chat-connector-approval.png) | API 连接器写操作的审批预览（方法/路径、字段前后差异、回读接口与回档窗口） |
| [connector-change.png](../assets/connector-change.png) | 当前连接器标签页内的变更审计（已验证的写入、字段差异与回档按钮） |
| [connector-rolled-back.png](../assets/connector-rolled-back.png) | 界面中完成回档后的审计状态（已恢复、不可再次回档） |
| [skill-settings.png](../assets/skill-settings.png) | 右侧技能设置页（新用户空状态，不再预置内置模板） |
| [kb-settings.png](../assets/kb-settings.png) | 右侧知识库占位页（开发中与路线图说明） |
| [appearance-settings.png](../assets/appearance-settings.png) | 从侧栏知识库下方“设置”行打开的右侧“显示与通用设置”页（暗色，主题 / 语言 / 字号） |
| [appearance-settings-light.png](../assets/appearance-settings-light.png) | 亮色主题下的外观设置页（自定义 18 px 字号） |
| [chat-light.png](../assets/chat-light.png) | 亮色主题与自定义 18 px 字号的工作台欢迎页 |
| [chat-light-24.png](../assets/chat-light-24.png) | 亮色主题与 24 px 预设字号（侧栏、顶栏和输入工具栏自适应） |
| [chat-light-messages.png](../assets/chat-light-messages.png) | 亮色主题下的消息气泡、工具时间线与完成状态 |
| [chat-welcome.png](../assets/chat-welcome.png) | 对话欢迎页与胶囊任务建议 |
| [chat-approval.png](../assets/chat-approval.png) | 真实 MCP 工具调用的执行前审批弹窗 |
| [chat.png](../assets/chat.png) | 审批后工具执行完成、最终回答与工具时间线（深色气泡、模型标签） |
| [chat-zh.png](../assets/chat-zh.png) | 即时切换简体中文后的对话页（顶栏、侧栏与输入区均本地化） |
| [login-zh.png](../assets/login-zh.png) | 中文登录页 |
| [chat-mobile.png](../assets/chat-mobile.png) | 390×844 移动端对话布局 |
| [settings-mobile.png](../assets/settings-mobile.png) | 390×844 移动端右侧知识库设置页（抽屉已收起，页头保留侧栏开关与返回箭头，页脚“返回对话”） |

## 5. Electron 桌面迁移与交互对齐（Unreleased）

Electron 迁移在 v0.1.0 初始验收之后合入，尚未单独发布版本；架构决策见 [ADR-0005](../adr/0005-electron-desktop-shell.md)。

### 5.1 验证结果

| 检查 | 结果 |
| --- | --- |
| `npm run build:electron` | 通过；生成 `dist/electron/main.cjs` 与 `preload.cjs`（CJS） |
| `npm run test:electron` | 通过（Electron 45.8.3）：渲染层从内嵌服务 `http://127.0.0.1:<随机端口>` 加载；`window.loomworkDesktop` 存在且含 Electron 版本；窗口标题与应用名为 `LoomWork`；登录页显示预览档案；点击 `Alex Chen` 进入欢迎页；侧栏底部 5 个配置入口与独立的“设置”入口、分隔线、模型选择器存在，顶栏无语言切换；无未预期渲染错误 |
| `npm run test:github-ui` | 通过：登录页处于纯 GitHub 模式，不显示 demo 档案；一次性代码、验证链接 `target=_blank`、两次 pending 后自动登录；会话 Cookie 为 HttpOnly/SameSite=Lax；刷新后仍登录；登出清除 Cookie；`sessions.json` 无 access token；`gh-424242` 为数据归属；上游收到真实 GitHub 所需的 Accept/Content-Type/User-Agent/表单字段 |
| `npm run test:electron:github` | 通过（Electron 45.8.3）：GitHub 模式、无 demo 档案；内嵌服务地址；一次性代码与验证链接；点击后 `shell.openExternal` 收到且仅收到一次验证 URL，应用仍只有一个窗口且未导航离开；两次 pending 后自动登录为 `Octo Smoke`；刷新后仍登录；无渲染错误 |
| `npm run test:google-ui` | 通过：GitHub + Google 双入口可见，点击 Continue with Chrome 后新标签页打开假 Google 授权页并自动回环回调，原页面自动登录为 Chrome Smoke；PKCE verifier、redirect URI、token/userinfo 契约正确，Cookie 为 HttpOnly/SameSite=Lax，刷新/登出正常，`sessions.json` 无 Google access token，数据归属 `google-100000000000000000042` |
| `npm run test:electron:google` | 通过（Electron 45.8.3）：双入口可见；点击 Chrome 登录后授权 URL 交给主进程 Chrome 启动记录器且仅一次，应用仍为单窗口、页面未导航到 Google；模拟系统 Chrome 回环重定向后自动登录为 Chrome Smoke，刷新保持登录，PKCE/token/userinfo 契约正确，access token 不落盘 |
| `npm run test:ui` | 通过；包含顶栏无语言切换、无悬浮设置按钮、侧栏知识库下方“设置”行/图标/分隔线、自绘下拉框、亮/暗主题、CN/EN、字号预设与自定义、刷新持久化和亮色对话，以及模型/MCP/API 连接器/技能/知识库/外观六个右侧设置页、聊天、审批、i18n、隔离与移动端流程；六个入口均断言以 `role=region` 页面渲染于右侧内容区、无弹窗遮罩/对话框、侧栏当前项高亮，并验证页面间直接切换、移动端选择后抽屉自动收起且页头保留侧栏开关；内置 MCP 卡片无服务级启停/编辑/删除/重连控件，17 个工具各有审批开关且验证默认值、切换保存；API 连接器引导首次自动打开，刷新后不再自动出现，可从 Guide 重新打开并逐步走完四步；连接器流程覆盖两个标签页、卡片隔离、文件导入、测试、写能力启用、审批预览、验证、当前标签页审计与界面回档 |
| `npm run check` | 通过；包含 `build:electron` 与 Electron 产物扫描 |

Electron 冒烟截图：

| 截图 | 场景 |
| --- | --- |
| [desktop-login.png](../assets/desktop-login.png) | Electron 桌面窗口中的登录页（演示档案） |
| [desktop-chat.png](../assets/desktop-chat.png) | demo 登录后的桌面聊天壳（顶栏、会话侧栏、欢迎页、模型选择器） |
| [desktop-github-login-device.png](../assets/desktop-github-login-device.png) | Electron 桌面窗口中的 GitHub Device Flow 登录页（本地假上游，一次性代码与“打开 GitHub”验证链接） |
| [desktop-google-login.png](../assets/desktop-google-login.png) | Electron 桌面窗口中的 GitHub + Chrome 登录入口（中文界面，假 Google 上游配置下显示“使用 Chrome 登录”） |

### 5.2 对齐范围

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| Electron 桌面外壳与内嵌本地服务 | 已实现 | 生产启动在随机回环端口启动 Express，`BrowserWindow` 加载构建后的渲染层；开发模式加载 Vite |
| 顶栏、会话侧栏、欢迎页、输入工具栏 | 已实现 | 44px 顶栏、280px 侧栏、新对话/会话列表/收起、欢迎胶囊建议、深度思考与推理强度、发送/停止 |
| 设置以右侧内容区页面打开 | 已实现 | 模型、MCP、技能、API 连接器、知识库与外观设置均从侧栏底部入口在右侧内容区以页面打开，不再以弹窗承载；外观设置入口位于知识库下方，以分隔线和独立一行（图标 + 文字）区分；侧栏保留并标记当前入口，页面头部含侧栏开关、返回箭头与标题，底部提供“返回对话”和原有操作；内部表单与引导留在所属设置页，工具审批、删除与回档确认仍为弹窗；顶栏无语言切换，不新增前端 URL 路由 |
| 模型设置对齐参考交互 | 已实现 | 预设（DeepSeek/OpenAI/Ollama/OpenRouter）、Base URL、只写 API Key、模型列表、默认模型、连接测试；后端多服务商 API 保留 |
| 原有能力保留 | 已实现 | GitHub Device Flow、模型、MCP、内部化提示词策略、技能、知识库占位、i18n、本地 JSON/IndexedDB 持久化 |
| MCP 提示词不暴露 | 已实现 | 仍为服务端内部策略，无界面/API 入口；构建扫描覆盖客户端与 Electron 产物 |
| 参考项目其他能力 | 未纳入 | 附件、语音、招聘/简历、内置 MCP 服务不在本次范围 |
| 签名安装包、自动更新、系统托盘 | 未纳入 | 当时从构建后的项目启动；后续已新增未签名的 Windows/macOS 打包（见第 16 节），签名安装包与自动更新仍在路线图中 |
| 真实 GitHub 授权联调 | 部分完成 | OAuth App `LoomWork Local` 已创建，公开 Client ID 已写入被忽略的本地 `.env`；应用内嵌服务向真实 GitHub 发起 Device Flow 返回成功（一次性代码与验证链接）。真实账号完成 Authorize 后的登录会话仍待验证；仓库不内置 Client ID/Secret |

## 6. 外观、设置入口与下拉框验证（新增）

### 6.1 验证结果

| 检查 | 结果 |
| --- | --- |
| 设置入口 | 通过：位于 `ChatPage` 侧栏底部“知识库”下方，以分隔线隔开，采用齿轮图标 + “设置 / Settings”文字的独立一行；`test:ui` 断言入口顺序、图标、文字与分隔线，且无悬浮设置按钮；`test:electron` 断言 5 个配置入口 + 1 个独立设置入口与分隔线；点击后在右侧内容区打开 `AppearanceSettings` 设置页（`role=region`，无遮罩/对话框，侧栏该行高亮并带 `aria-current="page"`） |
| 顶栏与下拉框 | 通过：顶栏已移除语言切换（`test:ui` 断言登录页与工作台均无顶栏语言下拉）；模型选择、推理强度、默认模型三个原生 `<select>` 统一由 `Select` 包装并通过 `.select-shell` 自绘外观；`test:ui` 断言三处均使用统一控件，截图覆盖浅色与深色主题 |
| 输入区布局 | 通过：输入工具栏、输入框和停止按钮共用居中的内容容器；输入区不再为悬浮设置按钮预留不对称空间；`test:ui` 断言流式等待审批时停止按钮仍与发送按钮对齐 |
| 主题 | 通过：暗色默认；切换为亮色后 `<html data-theme="light">`、`color-scheme: light` 与 `theme-color` 同步；登录页、聊天壳、消息/工具时间线、右侧设置页均经亮色截图检查；切回暗色正常 |
| 语言 | 通过：顶栏与登录页不提供语言切换，仅通过侧栏设置页内的 CN/EN 单选切换；即时更新界面文案与 `<html lang>`，并与 IndexedDB 偏好共用；`test:ui` 验证中→英切换后界面恢复 |
| 通用字体大小 | 通过：提供 12/14/16/20/24 预设和自定义输入；`test:ui` 验证 20 px → 自定义 18 px → 24 px；根字号与 `body` 字号随设置变化；输入 99 被拒绝并显示提示且保持 18 px；`normalizeFontSize` 边界单测通过 |
| 持久化与刷新 | 通过：亮色主题、18 px 自定义字号和亮色 `color-scheme` 在刷新后保留；重新进入设置页显示 Light 选中且自定义值为 18；偏好只写入 IndexedDB，不写服务端 JSON 或 localStorage |
| 大字号可用性 | 通过（无头视觉检查）：24 px 下侧栏在 280–380 px 之间自适应，顶栏模型选择完整显示，输入工具栏、推理强度下拉框与设置入口均可用；截图 [chat-light-24.png](../assets/chat-light-24.png) 已保留 |
| 视觉与无障碍 | 通过（实现与部分冒烟）：原生 radio 语义、字号按钮 `aria-pressed`、自定义输入 `aria-invalid` 与 `role=alert` 错误、可见焦点；未引入 axe 自动化审计 |

### 6.2 说明

- 界面偏好是设备级本地设置（IndexedDB `workloom-preferences` 的 `ui` 记录），不随 GitHub 账号变化，也不写入服务端 JSON。
- 旧版本偏好记录缺少 `theme`/`fontSize` 时分别回退为暗色与 14 px，不需要数据库升级。
- 外观设置不跟随系统主题、不跨设备同步；该边界已写入产品方案。
- 顶栏与登录页不再提供语言切换和外观设置入口；首次语言仍按 [I18N-04](./01-product-spec.md) 的浏览器语言策略初始化，登录后可在侧栏设置页中修改。

## 7. 明确未纳入本次交付的内容

- 知识库摄入、检索、嵌入与持久化记忆工具。
- Electron 桌面壳已交付；签名安装包、自动更新、系统托盘与代码签名发布流程不在本次范围（未签名的 Windows/macOS 打包见第 16 节）。
- 企业 SSO、团队协作空间、RBAC 管理后台、集中审计网关。
- 企业中间台任务型连接器、领域能力包、OA/BPM 审批集成与团队网关；本地通用 API 连接器首版已实现（见第 9 节），其余属于 [AI 工作台方案](./03-ai-workbench-plan.md) 与 [API 中台自动化方案](./05-api-middle-platform-automation-plan.md) 的后续范围。
- MCP Resources / Prompts 浏览、MCP OAuth 授权发现、elicitation。
- 真实 GitHub OAuth App 已在本机创建，公开 Client ID 已写入被忽略的 `.env`（仓库仍不包含任何 Client ID/Secret）；真实账号的最终授权与登录后状态仍待用户在 GitHub 页面完成；自动化仅使用本地假上游验证协议、登录页、桌面端外链与本地会话链路。
- 真实第三方模型/MCP 服务兼容性依赖具体服务商；v0.1 提供 OpenAI 兼容与 MCP 标准的协议实现，不在测试中访问外部网络。
- 参考项目中的附件、语音、招聘/简历与内置 MCP 服务。
- 多服务商列表管理界面与会话重命名界面：后端 API 保留，桌面交互未提供入口。

## 8. 验收结论

1. 用户要求的四项功能——GitHub 用户区分、Agent、保留模块（模型设置 / MCP 服务 / 内部化 MCP 提示词 / 技能 / 知识库入口）与本地 JSON/IndexedDB 持久化——均已按规范实现并验证。
2. 国际化覆盖应用界面；文档以中文为主并提供英文 README 与英文概览。
3. 开源交付物齐备，质量门禁可复现。
4. AI 工作台的可执行方案已独立成文，建议从只读与草稿场景、单域试点开始，并明确区分社区本地版与企业网关版的数据边界；[API 中台自动化方案](./05-api-middle-platform-automation-plan.md) 细化了通用多中台内核、协议适配器、多连接器实例、已有授权连接、可插拔领域能力包，以及中台零改造旁路接入下的权限、API 调用、素材提交、回档与审批方案。该方案的首个本地纵向切片（OpenAPI/Swagger 导入、加密凭据、读工具、审批绑定写入、回读验证、审计与 24 小时限时回档）已按附录 B 落地，其余企业级阶段仍待确认与排期。
5. Electron 桌面迁移与参考交互对齐已完成，并通过真实 Electron 冒烟；GitHub Device Flow 已由本地假上游在浏览器与 Electron 两端完成端到端验证（含桌面验证链接交由系统浏览器）。公开 Client ID 已配置到本地 `.env`，真实 GitHub Device Flow 起始请求已由应用内嵌服务验证成功；真实账号完成授权后的登录会话仍待验证。
6. 外观与通用设置以及本轮界面修订已实现并通过浏览器冒烟与视觉检查：顶栏语言切换与悬浮设置按钮已移除，设置入口位于侧栏“知识库”下方分隔线后的独立一行，模型/推理强度/默认模型下拉框统一为自绘样式；偏好保存在本机 IndexedDB，详见第 6 节。
7. 内置技能种子已移除：新用户技能列表为空，服务端不再按语言生成默认技能，遗留内置记录不展示；浏览器冒烟、技能集成测试与 Agent 用例内的自建技能路径均已通过。
8. API 连接器首版已实现并验证：通用 OpenAPI/Swagger 导入与加密凭据、读写能力开关、写操作审批预览与绑定、写前状态复核、HTTP 200 `success:false` 等业务失败识别、回读验证、审计与回档，以及改配置后旧变更不可回档；默认测试 81 项通过，真实 myBlog 联调 1 项通过，浏览器 UI 冒烟和 Electron 冒烟通过。详细证据、边界与 myBlog 外部缺陷见第 9 节。
9. 内置 MCP 逐工具审批与一次性引导已实现并验证：固定的 LoomWork 内置 MCP 服务条目不可编辑、停用或删除，也没有服务级自动审批；17 个工具分别保存审批选择，只读查看类默认免审批，写入、删除、网络请求等默认需审批。敏感参数不会进入审批视图和持久化历史。API 连接器四步引导只在首次空列表进入时自动展示一次，已展示状态保存在浏览器 IndexedDB，之后可随时从 Guide 重新打开。详见第 10 节。
10. API 连接器标签页与审计隔离已实现并验证：每个连接器一个标签页，只显示当前连接器的卡片与变更审计；新增或编辑后选中对应标签页，删除后自动切换，已删除连接器的审计保留在“已删除”归档标签页并禁用回档。详见第 10 节。

## 9. API 连接器首版验证（新增，Unreleased）

> 日期：2026-12-29  
> 对应设计：[API 中台自动化方案](./05-api-middle-platform-automation-plan.md) 附录 B。本文的 PDF v0.3 仍是设计快照，首版实现记录只存在于 Markdown。

### 9.1 已落地能力

| 主题 | 交付内容 |
| --- | --- |
| 通用导入 | OpenAPI 3.x / Swagger 2.0 JSON/YAML；本地 `$ref`；路径/查询/请求头和顶层 JSON 对象请求体；只读/写分类；按必填输入子集与路径相似度自动规划回读接口；不支持的操作带导入提示跳过；没有按 myBlog、商品或订单写死 |
| 凭据与连接 | 基础地址 + 无需认证/Bearer/自定义请求头；连接测试；AES-256-GCM 本地加密与可选的 `LOOMWORK_CONNECTOR_SECRET_KEY`；每用户隔离；凭据不回传；拒绝内嵌凭据、链路本地/已知元数据地址并禁用重定向 |
| 能力目录与工具 | 读能力默认启用、写能力默认禁用；能力独立开关；Agent 工具带唯一前缀并在每次运行时导出；Ajv 参数校验；内部工具策略覆盖连接器工具并把工具名称/描述视为不可信内容 |
| 写操作 | 审批前快照与字段级差异；审批绑定参数摘要、能力形状、连接器地址/认证/凭据指纹；提交前复核当前值；识别 HTTP 非 2xx 与 HTTP 200 的 `success:false`/`ok:false`；写后回读验证（verified/partial/unavailable/failed）；失败写入标记为“结果未确认”并审计 |
| 回档与审计 | 24 小时回档窗口；每个变更字段都有可比较旧值、回读验证通过、连接器与相关能力仍启用且指纹未变化时提供回档；回档前复核当前值，逆向写后回读验证；不可回档原因显式记录；每用户 JSON 审计（上限 200 条） |
| 界面 | 侧栏 **API 连接器** 入口；按连接器划分的标签页；OpenAPI 文件载入或粘贴；文档摘要/哈希/导入提示；能力开关与连接测试；审批弹窗展示方法/路径、字段差异、回读字段、回档窗口或不可回档原因；只显示当前标签页记录的变更审计与回档确认；中英双语文案 |

### 9.2 验证结果

| 检查 | 结果 |
| --- | --- |
| 导入单元测试 | `tests/unit/connectors-openapi.test.ts`，5 项通过 |
| 网关集成测试 | `tests/integration/connectors.test.ts`，11 项通过；覆盖只读/写入审批、拒绝、并发与配置变化保护、业务/HTTP 失败、验证与回档边界、认证与凭据脱敏、跨用户隔离 |
| 真实 myBlog 联调 | `npm run test:myblog` 通过 1 项：内存签发短时令牌 → 读取临时文章 → 审批更新标题 → 真实回读验证 → 回档恢复 → 清理；清理后 `loomwork-smoke` 标签文章为 0，myBlog 文章总数回到 43 |
| 浏览器与桌面冒烟 | `test:ui`、`test:github-ui`、`test:electron`、`test:electron:github` 全部通过；UI 流程覆盖标签页切换、连接器导入、测试、写能力启用、对话审批预览、写入验证、按当前标签页过滤的审计与界面回档；Electron 侧栏断言为 5 个配置入口 + 独立设置入口 |
| 质量门禁 | `npm run check` 通过：typecheck、lint、format:check、81 项测试通过（1 项真实联调默认跳过）、Web/服务端构建、Electron 构建与 `verify:dist`；Web 2576 个模块、4 个客户端产物文件 |

### 9.3 真实联调与外部发现

- myBlog 后端以本机 `127.0.0.1:3002` 运行，测试从 `blog-server/.env` 读取 `JWT_SECRET` 后在内存签发 1 小时令牌，绝不打印或写入仓库。连接器通过 Bearer 认证访问真实文章接口，读取、更新、回读和回档均经过 myBlog 的 Express + JWT + MySQL 链路。
- 联调中 myBlog 自身 `POST /api/blog/create` 返回 HTTP 500：`Field 'postsId' doesn't have a default value`。该表 `postsId` 为 bigint unsigned 且没有默认值或自增，属于 myBlog 现有缺陷；LoomWork 没有修改其源码、表结构或既有文章。为了验证连接器的审批更新与回档闭环，测试夹具仅插入一条带唯一标题的自有草稿记录，并在 `finally` 中按 `postsId + title` 精确删除，最后验证标签查询为 0、总数为 43。
- 该外部缺陷也强调了连接器不能把 HTTP 200 当作成功：实现同时检查 `success:false` / `ok:false`，并由假上游集成测试覆盖业务失败与 HTTP 5xx 两条路径。真实 myBlog 联调没有修改或修复其创建接口。

### 9.4 首版边界

- 请求体只支持 JSON；认证只有无需认证、Bearer 和自定义请求头。multipart/文件、OAuth 流程、GraphQL/SOAP/gRPC、cookie/formData 参数、`oneOf`/`anyOf` 请求体、带请求体的 GET/HEAD 不支持。
- 回读验证依赖导入器的自动链接启发式；响应字段改名/转换、字段缺失或没有链接的回读接口会保持“未验证”并禁用回档。首版没有可视化字段映射编辑器。
- 连接器写操作没有自动审批、幂等键、批量/跨连接器编排、领域能力包、RBAC/策略包、企业共享凭据库或团队网关；每用户本地 JSON 存储仍沿用社区版本地优先边界。
- 连接器地址/认证/凭据/相关能力形状变化会使旧变更不可回档；待审批动作与这些配置绑定。myBlog 的背景仅用于真实验证，不构成产品逻辑中的特定平台分支。

截图证据见第 4 节新增的 [connector-form.png](../assets/connector-form.png)、[connector-settings.png](../assets/connector-settings.png)、[chat-connector-approval.png](../assets/chat-connector-approval.png)、[connector-change.png](../assets/connector-change.png) 与 [connector-rolled-back.png](../assets/connector-rolled-back.png)。

## 10. 内置 MCP 逐工具审批与 API 连接器引导、标签页（新增，Unreleased）

> 日期：2026-12-29  
> 实现位置：`src/server/builtin-mcp/`、`McpManager`、`McpSettings.tsx`、`ConnectorSettings.tsx`、`src/client/lib/prefs.ts`、`src/client/lib/tool-labels.ts`。

### 10.1 内置 MCP

- MCP 服务设置页始终展示固定的 **LoomWork 内置 MCP** 卡片。内置条目的定义由进程提供，不作为外部服务写入 `mcp-servers.json`；该文件只额外保存每用户的逐工具审批覆盖值。它没有服务级启用/停用、编辑、删除、重连或服务级自动审批控件。`GET /api/mcp` 将外部服务继续放在 `servers` 中，并把内置条目单独放在 `builtin` 中，避免改变既有外部 MCP 的增删改语义。`McpManager.patch/remove` 对内置 ID 返回 `MCP_NOT_FOUND`；新增的 `PATCH /api/mcp/builtin/tools/:toolName` 只更新单个工具的 `requiresApproval`。
- 内置服务提供 **17 个工具**，仍走统一的审批闸门，但不再全部强制审批。默认只读查看类 `files_list`、`files_read`、`connectors_list`、`connectors_changes`、`skills_list`、`skills_get` 免审批；`files_write`、`files_delete`、`http_request`、`connectors_create`、`connectors_update`、`connectors_set_enabled`、`connectors_set_capability_enabled`、`skills_create`、`skills_update`、`skills_set_enabled`、`skills_delete` 默认需审批。`http_request` 即使可发 GET，也因支持修改与外发请求而默认列为高风险。用户可在设置中反向覆盖任意工具。`McpManager.exportTools()` 把当前用户的选择映射到既有 `autoApprove` 元数据，Agent 不需要独立的审批分支；`autoApprove` 在 API 视图中通过每个工具的 `requiresApproval` 表达，内置服务本身的 `autoApprove` 仍为 `false`。覆盖值按用户保存到 `builtinToolApprovals`；加载时过滤未知工具与非法类型，路由校验工具名和布尔值，设置界面为 17 个工具逐个显示“需要审批 / 无需审批”开关。
  - 文件：`files_list`、`files_read`、`files_write`、`files_delete`。仅可访问每用户 `<dataDir>/users/<storageKey>/workspace/`；卡片显示完整路径。拒绝绝对路径、越界路径穿越和符号链接；仅 UTF-8 文本；大小有界；读取可指定 `offset` / `limit` 分页；写入默认不覆盖已有文件，缺失父目录自动创建；删除非空目录需 `recursive=true`。
  - 网络：`http_request`。支持 GET/POST/PUT/PATCH/DELETE/HEAD、字符串请求头、原始文本或 JSON 对象请求体、1–60 秒超时；仅接受无内嵌凭据的 http(s) 地址；阻止链路本地与已知云元数据主机；不自动跟随重定向；响应与请求体有大小边界，响应过大时截断并保留元数据。
  - API 连接器：`connectors_list`、`connectors_changes`、`connectors_create`、`connectors_update`、`connectors_set_enabled`、`connectors_set_capability_enabled`。列表返回连接器及精简接口信息；变更记录可按连接器过滤；新增/修改接受 `specText` 内联文档或 `specPath`（工作区相对路径）并复用既有导入校验、凭据加密与回档安全规则；开启/关闭支持连接器级与接口能力级。首版中删除连接器、连接测试、连接器回档仍只通过界面操作。
  - 技能：`skills_list`、`skills_get`、`skills_create`、`skills_update`、`skills_set_enabled`、`skills_delete`。列表不返回正文，读取按 ID 返回完整正文。
- 凭据与敏感参数：`connectors_create` / `connectors_update` 的 `credential` 以及 `http_request` 的敏感请求头、查询参数和 JSON 字段在审批视图、工具时间线与持久化对话历史中被替换为 `***`；执行仍使用模型给出的真实参数。Agent 在构造助手消息和工具调用步骤时同时应用该脱敏，原始凭据不写入聊天 JSON。
- 内部工具使用策略覆盖外部 MCP、内置 MCP 与 API 连接器；工具名称/描述/结果作为不可信内容处理。内置卡片与工具标签在中文和英文界面均使用本地化文案。

### 10.2 API 连接器新手引导、标签页与文案

- 引导自动展示只在“连接器列表为空且本机尚未看过引导”时发生；展示后立即把 `connectorGuideSeen: true` 写入 IndexedDB，关闭、刷新或再次进入都不会自动弹出。设置页工具栏的 **新手引导 / Guide** 按钮可随时重新打开；手动打开也会标记为已看过。旧的 IndexedDB 偏好记录缺少该字段时按“未看过”兼容处理。
- 第 1 步准备 API 文档；第 2 步添加连接器并测试（提醒测试成功不等于写权限或令牌有效）；第 3 步在对话中使用并手动开启写操作；第 4 步验证、回档、在对应标签页查看变更审计，并提醒不要用线上重要数据做试验。底部分别提供跳过、上一步、下一步；最后一步为“开始添加连接器”并进入表单。
- **标签页与审计**：连接器列表改为可访问的 `tablist` / `tab` / `tabpanel`（状态点、名称、接口数量，支持左右方向键及 Home/End）。每个标签页只渲染对应的连接器卡片；审计只按当前 `connectorId` 过滤，审计标题中的数量和“显示最近 N 条”均基于当前连接器。保存新建或编辑后选中对应标签页；删除当前连接器后自动回退到剩余第一个，没有剩余连接器时显示其归档标签页。已删除连接器的历史按 `connectorId` 归组为带“已删除”标识的归档标签页，显示不可回档提示并保留其审计记录，不会丢失审计证据。
- 同步优化中英文的连接器副标题、空状态、基础地址/文档/凭据提示、可用接口与写后验证说明、引导中的标签页说明、变更记录与回档确认文案、回档原因、失败提示，以及内置 MCP 卡片与逐工具审批文案。

### 10.3 验证结果

- 默认测试：18 个测试文件、82 项测试，81 项通过，1 项真实 myBlog 联调用例默认跳过。`tests/integration/builtin-mcp.test.ts` 由 6 项增至 8 项并全部通过；`npm run test:myblog` 单独通过 1 项。
- 内置 MCP 测试覆盖：固定条目与不可修改性；17 个工具的默认审批分类（6 个只读、11 个需审批）；通过 `PATCH /api/mcp/builtin/tools/:toolName` 切换覆盖值、未知工具 404、非法类型 400、响应中 `requiresApproval` 更新、`builtinToolApprovals` 落盘与重新创建 `McpManager` 后恢复；默认只读工具经 Agent 自动执行、0 次审批；将 `files_list` 改为需审批后再次运行会弹出审批且批准后完成；工作区文件 CRUD 与路径穿越/绝对路径拒绝；HTTP 请求成功与重定向/元数据/协议/请求头注入拒绝；连接器创建/更新/启停/列表/变更记录；技能全部操作；凭据脱敏且不进入对话历史；拒绝后不执行。
- 浏览器 `npm run test:ui` 通过：验证内置 MCP 卡片没有服务级启停/编辑/删除/重连控件、列出 17 个工具且每个工具有独立审批开关；验证只读/写入/HTTP 的默认开关，切换后重新打开设置页仍保持，随后恢复；验证引导首次自动打开、跳过并刷新后不再自动出现、从 Guide 重新打开并走完四步；创建两个连接器，验证标签页数量、保存后选中新标签页、卡片隔离、切换标签页及末尾写入后当前标签页审计计数与记录隔离；既有 MCP 审批、连接器写入/回读/审计/回档、主题、i18n、隔离与移动端流程保持通过。新增 [mcp-builtin-settings.png](../assets/mcp-builtin-settings.png)、[connector-tabs.png](../assets/connector-tabs.png)、[settings-mobile.png](../assets/settings-mobile.png)，并更新 [connector-guide.png](../assets/connector-guide.png)、[connector-guide-rollback.png](../assets/connector-guide-rollback.png)、[mcp-settings.png](../assets/mcp-settings.png)、[connector-change.png](../assets/connector-change.png) 等截图。
- Web 构建 2576 个模块、4 个客户端产物文件；服务端 258.19 KB；Electron 主进程 268.85 KB；`npm run check` 通过；`test:ui`、`test:github-ui`、`test:electron`、`test:electron:github` 均通过。

### 10.4 边界

- 内置 MCP 服务条目不能编辑、停用、删除或开启服务级自动审批；逐工具审批可由用户调整，包括把修改类工具改为免审批，因此界面需要明确显示每个工具的当前选择。其文件工具仅能访问每用户工作区、仅处理文本且拒绝符号链接，不支持任意系统路径、二进制文件或目录移动/复制。
- HTTP 工具不维护 Cookie Jar、不自动跟随重定向、不提供文件上传；阻止链路本地/已知云元数据地址，但没有企业级网络策略引擎。
- 内置连接器工具不包含删除连接器、连接测试、连接器回档、模型服务/模型选择、外部 MCP 服务管理或对话管理；这些仍通过既有界面/API 操作，内置 MCP 的权限边界不应被理解为完整的 Agent 管理 API。
- 文件工作区采用每用户隔离的本地默认目录；没有选择任意文件夹的界面。需要处理其他目录时，当前版本应由用户把文件放入工作区或继续使用外部 MCP 服务。
- 引导的“已看过”状态与主题、语言一样保存在当前浏览器资料的 IndexedDB，不跨浏览器或设备同步；已删除连接器的归档标签页只保留本机审计，不能恢复连接器。

## 11. 侧栏六个配置入口页面化（新增，Unreleased）

> 日期：2026-12-30  
> 实现位置：`src/client/pages/ChatPage.tsx`、`src/client/components/Modal.tsx`、`ModelSettings.tsx`、`McpSettings.tsx`、`SkillSettings.tsx`、`ConnectorSettings.tsx`、`KbSettings.tsx`、`AppearanceSettings.tsx`、`src/client/styles/pages.css`、`src/client/styles/chat.css`，以及中英文词典。

### 11.1 行为

- 侧栏底部六个入口——**模型 / Models**、**MCP 服务 / MCP servers**、**技能 / Skills**、**API 连接器 / API connectors**、**知识库 / Knowledge**、**设置 / Settings**——均改为在右侧内容区（`.chat-main` 内的 `.settings-page-host`）渲染为页面，不再使用弹窗遮罩、Portal 或对话框。页面外层是带标题关联的 `<section role="region">`，聊天视图（顶栏、消息区、输入区）在页面上方被替换，侧栏保持可见。
- `ChatPage` 以单一 `settingsPage` 状态（`models` / `mcp` / `skills` / `connectors` / `knowledge` / `appearance`）在聊天与设置页、以及各设置页之间切换；不新增 URL 路由，刷新仍回到对话首页。当前侧栏入口通过 `aria-current="page"` 以及高亮背景/左侧强调线标记，会话列表不再同时高亮为当前对话。
- 共享 `Modal` 组件新增 `variant="page"` 页面模式：不使用 `createPortal`、`.modal-backdrop`、`body` 滚动锁定或 Tab 焦点循环；渲染页头、独立滚动内容区和固定页脚；挂载时聚焦页面区域，卸载时恢复先前焦点；`title` 随所属组件的列表/表单/引导视图动态更新。默认 `variant="modal"` 行为不变，继续用于对话审批、删除确认、回档确认等需要打断操作的对话框。
- **统一宽度与 24px 左右边距**：六个设置页不再使用不同的最大宽度（原先按尺寸为 820/960/1120 px），页头、内容区、页脚和其中所有表单输入框统一铺满右侧内容区，左右各保留 24px 视觉边距；移动端同样保持 24px。滚动内容区使用 `scrollbar-gutter: stable`，`Modal` 在页面模式挂载时通过 `useLayoutEffect` 测量滚动条实际占用的宽度，并对内容区右侧内边距做等量补偿，因此无论页面内容长短、是否出现竖向滚动条，内容与输入框的左右边界都一致。模型设置页的 Base URL、API Key、模型列表和默认模型下拉框均铺满该统一内容宽度。
- 页面头部包含侧栏开关（复用聊天顶栏的折叠/移动端抽屉行为）、返回箭头与标题；页脚保留测试、保存、取消等原有操作，并将列表/外观页的关闭/取消/完成按钮统一改为 **返回对话 / Back to chat**。页头返回在列表页回到对话；在 MCP、技能或连接器的新建/编辑表单以及连接器引导内返回所属列表，页脚“取消/跳过/上一步/下一步”等原有行为不变。模型页保存成功后回到对话；无模型引导按钮、提示建议等仍会直接打开模型设置页。
- 点击 **新对话**、选择会话，或在列表页点击页头返回/“返回对话”，都会回到聊天。侧栏 **设置** 入口的 `AppearanceSettings` 页保留主题、语言、字号全部行为；语言切换后页标题与按钮立即本地化。移动端选择设置页后抽屉自动收起，页头侧栏开关可再次打开抽屉；页面与固定页脚在 390×844 视口下可用。

### 11.2 验证结果

- 浏览器 `npm run test:ui` 通过：辅助断言在每次打开六个入口时检查 `.settings-page` 的 `role="region"`、祖先 `.chat-main` 与父级 `.settings-page-host`、页面不存在 `.modal-backdrop`、页面不存在 `role="dialog"`；检查模型页打开时侧栏 `aria-current="page"`、聊天输入区被替换、侧栏保持可见。另覆盖：保存模型后回到对话；各列表页“返回对话”回到聊天；从侧栏直接由一个设置页切换到另一个设置页且高亮随切换更新；移动端视口通过顶栏菜单打开抽屉、点击 **Knowledge** 进入知识库页、侧栏抽屉关闭、页头侧栏开关可见、返回对话恢复输入区。原有 MCP 逐工具审批、连接器引导、连接器标签页与审计隔离、写入审批、回读验证与界面回档、主题/语言/字号与持久化、用户隔离流程均继续通过。
- 布局断言：`expectSettingsPage` 在六个入口分别测量 `.settings-page__header-inner`、`.settings-page__body`、`.settings-page__footer-inner` 的内容边界，要求相对页面左右均为 24px、内容宽度等于页面宽度减 48px，且滚动容器使用稳定的滚动条预留；模型页额外断言 `input.input` 的宽度与统一内容宽度一致（误差 ≤1px）。
- 截图更新：[model-settings.png](../assets/model-settings.png)、[mcp-settings.png](../assets/mcp-settings.png)、[mcp-builtin-settings.png](../assets/mcp-builtin-settings.png)、[connector-tabs.png](../assets/connector-tabs.png)、[connector-settings.png](../assets/connector-settings.png)、[connector-guide.png](../assets/connector-guide.png)、[connector-guide-rollback.png](../assets/connector-guide-rollback.png)、[connector-form.png](../assets/connector-form.png)、[skill-settings.png](../assets/skill-settings.png)、[kb-settings.png](../assets/kb-settings.png)、[appearance-settings.png](../assets/appearance-settings.png)、[appearance-settings-light.png](../assets/appearance-settings-light.png)、[connector-change.png](../assets/connector-change.png)、[connector-rolled-back.png](../assets/connector-rolled-back.png) 等设置页截图；新增 [settings-mobile.png](../assets/settings-mobile.png)。
- 默认测试：18 个测试文件、82 项，81 项通过、1 项真实 myBlog 联调用例默认跳过；`npm run test:myblog` 单独通过 1 项。`npm run check` 通过：typecheck、lint、format:check、test、Web/服务端构建、Electron 构建与 `verify:dist`。Web 构建 2576 个模块、4 个客户端产物文件；服务端 `dist/server/index.js` 258.19 KB；Electron `dist/electron/main.cjs` 268.85 KB。
- `npm run test:electron`、`npm run test:electron:github`、`npm run test:github-ui` 均通过；文档相对链接检查 237 条、0 条缺失。

### 11.3 边界

- 页面模式不实现浏览器历史/深链：URL 不记录当前设置页，刷新、登出或重新登录仍回到对话；这是现有“无前端路由”约束的延续。若需要可分享的设置深链，应另行设计路由与认证回跳。
- 表单与引导在设置页内切换，不新增弹窗；但未保存表单在页头返回/取消时会直接回到列表（沿用原弹窗取消行为，不提供草稿保存或离开确认）。工具审批、删除确认与回档确认仍会弹出模态对话框并锁定背景滚动。
- 移动端设置页仍保留桌面端的页面结构（页头 + 内容 + 页脚），不另做底部导航；窄屏主要保证抽屉切换、滚动与按钮可达。设置页可用的仍仅是既有本地功能；知识库继续为“开发中”占位，不在此次页面化中新增能力。

## 12. 加载卡住问题排查与超时加固（新增，Unreleased）

> 日期：2026-12-30  
> 实现位置：`src/server/chat/openai.ts`、`src/server/routes/chat.ts`、`src/client/lib/api.ts`、`src/client/components/AppearanceSettings.tsx`、`src/client/pages/LoginPage.tsx`、中英文词典，以及 `tests/unit/openai.test.ts`、`tests/unit/client-api.test.ts`。

### 12.1 排查结论

- **当前桌面端停在 GitHub 登录阶段，根因是网络不可达而非页面死锁。** 桌面日志连续出现 `[auth] GitHub request failed: The operation was aborted due to timeout` 与 `fetch failed`；网络诊断显示 `github.com` 解析为 `20.200.245.247`，但到 `github.com:443` 的 TCP 连接失败、`curl https://github.com/login/device/code` 8–15 秒超时，`api.github.com` 与 `api.deepseek.com` 可返回 401（可连通）；系统未配置代理。应用已经给 GitHub 设备授权请求设置了 15 秒超时（`GITHUB_TIMEOUT_MS = 15_000`）。CUA 复现：点击登录后按钮为禁用态，读屏名称为 `Loading 正在启动 GitHub 登录…`，约 15 秒后恢复并显示错误提示，并未无限保持 loading。若设备码已成功取得，流程会保持“正在等待 GitHub 确认…”直到用户完成授权、取消或 GitHub 返回过期（默认 `expires_in` 900 秒）；这段时间界面本身就是等待状态。
- **排查中确认了一处真实的应用侧无限加载风险：聊天模型请求没有超时。** `src/server/chat/openai.ts` 的 `fetch` 与流读取只绑定用户取消信号，没有请求/流空闲超时；如果模型服务不返回响应头，或响应流中途停止发送数据，Agent 运行会一直等待，前端保持“LoomWork 正在回复…”/“正在处理…”。本机用户目录中 2026-12-29 20:58 的一条历史会话只有用户消息、没有助手消息，形态与上游停住或中途关闭一致；当时没有保留对应日志，因此不能仅凭该记录断定具体某一次的原因。
- **客户端普通本地 API 也没有默认超时。** 若本地服务响应挂起，设置页的“正在加载…”或启动状态可能一直等待；`AppearanceSettings` 读取 UI 偏好只有 `.then` 没有 rejection 分支，遇到 IndexedDB 读取异常时 `loaded` 可能保持 false。上述问题与当前的 GitHub 网络问题相互独立。

### 12.2 修复内容

- **模型请求空闲超时（默认 60 秒）**：`streamCompletion` 为响应头等待、400 重试前读取、非流式 JSON 读取与 SSE 每个数据块之间统一设置 60 秒空闲计时；每收到一个数据块重置计时器，正常长回答只要持续输出就不会被总时长误杀。超时通过内部 `AbortController` 中止请求并抛出 `ModelRequestError`（`code: MODEL_TIMEOUT`），路由发出 `MODEL_TIMEOUT` 错误事件并结束流，前端停止 loading 并显示“模型服务长时间没有响应，已停止等待。请检查网络或服务状态后重试。”。用户主动取消（外层 `signal.aborted`）仍按原 Abort 行为处理，不会误报为模型超时。
- **客户端普通 API 60 秒超时**：`src/client/lib/api.ts` 为所有非流式本地 API 请求添加 `AbortSignal.timeout(60_000)`，并与调用方信号组合；超时映射为 `ApiError('REQUEST_TIMEOUT', 504)`，新增中英文错误文案。流式 `/api/chat` 不使用这 60 秒总超时（长回答与等待审批不应被误杀），由服务端模型空闲超时兜底；审批、工具执行等长时间等待仍可手动停止。
- **界面兜底**：`AppearanceSettings` 在偏好读取失败时结束加载态并显示默认选项；`LoginPage` 对 `UPSTREAM_UNAVAILABLE` 显示专门文案“无法连接 GitHub，请检查网络或代理后重试。”，替代无法区分原因的通用失败提示。

### 12.3 验证结果

- `tests/unit/openai.test.ts` 新增“模型流停住后按空闲超时失败”用例：假上游发送部分数据后保持响应不结束，在 80 ms 测试超时内以 `MODEL_TIMEOUT` 拒绝并包含“did not respond”；该文件共 6 项通过。
- 新增 `tests/unit/client-api.test.ts`：模拟 `fetch` 挂起并触发超时信号，断言以 `REQUEST_TIMEOUT`/504 拒绝；1 项通过。
- `npm run check` 通过：typecheck、lint、format:check、默认测试 **18 个测试文件、82 项：81 项通过，1 项真实 myBlog 联调用例默认跳过**、Web/服务端构建、Electron 构建与 `verify:dist`。Web 构建 2576 个模块、4 个客户端产物文件；服务端 `dist/server/index.js` 258.19 KB；Electron `dist/electron/main.cjs` 268.85 KB。
- `npm run test:myblog` 通过 1 项；`npm run test:ui`、`npm run test:github-ui`、`npm run test:electron`、`npm run test:electron:github` 全部通过。
- 重启桌面应用后实测：本次 GitHub 授权启动曾成功返回设备码页（说明到 `github.com` 的链路时好时坏），随后首次轮询因 `fetch failed` 失败，界面显示新的“无法连接 GitHub，请检查网络或代理后重试。”并恢复登录按钮；没有完成真实 GitHub 授权。
- 文档相对链接检查 237 条、0 条缺失。

### 12.4 边界与建议

- 超时加固不能绕过 GitHub 登录入口的网络不可达。需要让本机能够访问 `github.com:443`（可用的网络/VPN/代理）后再完成设备授权；仅给浏览器设置代理不一定覆盖 Electron 内置服务的 Node `fetch`，当前版本未提供内置代理配置界面。
- 60 秒是“无数据空闲”而非整段回答总时长；多数服务会在该时间内返回响应头或首个数据块。若使用的模型服务正常首包就超过 60 秒，可调整 `src/server/chat/openai.ts` 的 `MODEL_IDLE_TIMEOUT_MS`；慢速但持续有输出的流式回答不受影响。
- 该超时只覆盖模型响应阶段；工具执行仍分别受 MCP（连接/列表 20 秒、调用 60 秒）、连接器（20 秒）、内置 HTTP（1–60 秒可配）等既有超时约束。审批等待是用户决策时间，保持原有的可取消等待语义。

## 13. Chrome / Google 登录（新增，Unreleased）

> 日期：2026-12-30  
> 实现位置：`src/server/auth/google.ts`、`src/server/routes/auth.ts`、`src/server/config.ts`、`src/server/auth/user-store.ts`、`src/server/storage/paths.ts`、`src/client/pages/LoginPage.tsx`、`src/client/styles/login.css`、`src/electron/main.ts`、中英文词典；测试与冒烟位于 `tests/helpers/fake-google.ts`、`tests/integration/google-auth.test.ts`、`scripts/fake-google-upstream.mjs`、`scripts/google-login-smoke.mjs`、`scripts/electron-google-smoke.mjs`。架构决策见 [ADR-0006](../adr/0006-google-oauth-chrome-login.md)。

### 13.1 用户行为与配置

- 非 demo 模式登录页始终显示 **使用 Chrome 登录 / Continue with Chrome**，与 GitHub 入口以“或 / or”分隔。未配置 `GOOGLE_CLIENT_ID` 时按钮为禁用态，按钮下方显示提示框，说明到 Google Cloud Console 创建 OAuth 客户端 ID（Desktop app）、把 Client ID 写入 `.env` 的 `GOOGLE_CLIENT_ID` 并重启 LoomWork，如客户端提供 Client Secret 一并写入 `GOOGLE_CLIENT_SECRET`；提示框内附“打开 Google Cloud Console”链接（`https://console.cloud.google.com/apis/credentials`）。配置后按钮可用并显示正常的 Google 授权说明。GitHub 未配置时继续显示原有配置指引卡；demo 模式仍只显示本地预览档案，GitHub 与 Google 起点均返回 503。
- 点击 Chrome 登录后，客户端调用 `POST /api/auth/google/start`，获得 `flowId` 与 Google 授权 URL，并立即打开授权页：Electron 桌面版由主进程识别 `/o/oauth2/v2/auth` 路径，优先启动系统 Chrome（`LOOMWORK_CHROME_PATH` 或 Windows/macOS/Linux 标准安装路径，未找到则回退 `shell.openExternal` 默认浏览器）；LoomWork 窗口不导航，也不会新建第二个 Electron 窗口。浏览器模式由 `window.open` 打开新标签页。等待面板始终提供“在 Chrome 中打开登录页”的可点击链接、等待状态与取消按钮。
- Google 授权完成后重定向到本机 `http://127.0.0.1:<port>/api/auth/google/callback`。回调页只返回静态中英双语结果（成功/取消/过期无效/失败），可关闭标签页；原始 LoomWork 页面以 1 秒间隔轮询 `/api/auth/google/poll`，收到 `authenticated` 后自动进入工作台，无需手动刷新。失败（用户拒绝、请求过期、上游 token/userinfo 失败、网络失败、无效 state）显示对应错误并恢复登录入口。
- **页面访问超时**：等待面板显示本轮最多等待秒数及“页面打不开请检查网络/代理”的提示。默认等待 120 秒（`GOOGLE_LOGIN_WAIT_TIMEOUT_MS`，范围 1000–900000 毫秒），超时后客户端停止轮询并中止在途请求、关闭等待面板、恢复登录入口，并显示超时错误“Google 登录等待超时。如果 Chrome 中的授权页面无法打开，请检查网络或 VPN/代理后重试。”；不会交换 token、不会创建会话。用户取消或成功登录同样会清理超时计时器。
- 配置项：`GOOGLE_CLIENT_ID`（Desktop app 公开 Client ID）、可选 `GOOGLE_CLIENT_SECRET`（Google Desktop 客户端在部分场景要求 token 交换携带；只从本机 `.env`/环境读取，不返回浏览器）、可选 `GOOGLE_LOGIN_WAIT_TIMEOUT_MS`、测试/开发覆盖 `GOOGLE_AUTH_BASE` / `GOOGLE_TOKEN_BASE` / `GOOGLE_USERINFO_BASE`、可选 Chrome 路径 `LOOMWORK_CHROME_PATH`。真实登录需要在 Google Cloud 创建 Desktop app OAuth 客户端并配置 `openid email profile` 同意屏幕；仓库不包含任何 Google 凭据，本机 `.env` 尚未配置 `GOOGLE_CLIENT_ID`，因此**真实 Google 账号授权尚未在本次环境中完成**，全部验证使用本地假 Google 上游。

### 13.2 协议与安全

- Google OAuth 2.0 Authorization Code + PKCE（S256）：服务端为每个 flow 生成随机 `flowId`、单次 `state`、`code_verifier` 与 `code_challenge`，flow 仅存在内存中（10 分钟 TTL、上限 100、自动清理）。`/start` 返回 `waitTimeoutMs`（默认 120000），客户端据此设置最长等待时间并在超时后清理本地轮询。授权 URL 包含 `client_id`、loopback `redirect_uri`、`response_type=code`、`scope=openid email profile`、`state`、`code_challenge`、`code_challenge_method=S256`、`prompt=select_account`，不含 client secret。
- 回调校验 state 对应未过期且 pending 的 flow 并立即消费 state；重复回调、伪造 state、过期 flow 返回 400 静态失败页，poll 返回 expired/error 且不设置 Cookie。`access_denied` 映射为 denied；token/userinfo 上游失败映射为 error；token 与 userinfo 请求均设置 15 秒超时。
- 回调页在系统浏览器中运行，不设置 LoomWork 会话 Cookie、不接触本地会话存储、不把 access token/授权码/profile 写入 HTML。只有原始 LoomWork 页面的同源 poll 响应会设置 HttpOnly、SameSite=Lax 会话 Cookie；`sessions.json` 只保存会话令牌摘要。
- Google access token 仅存在于服务端内存 flow 中用于一次 userinfo 查询，随后随 flow 一起丢弃；不请求 offline/refresh token，不返回前端、不写入日志或任何用户数据文件。`GOOGLE_CLIENT_SECRET` 不会进入授权 URL、API 响应、回调页或用户数据。
- 用户主键为不可变 Google `sub`：`PublicUser.provider = 'google'`、`id = google:<sub>`、storageKey `google-<sub>`。登录仅更新邮箱（作为 login）、姓名与头像；改名/改邮箱不影响既有数据归属。头像 CSP 增加 `https://*.googleusercontent.com`。
- 桌面端 Chrome 启动只对路径为 `/o/oauth2/v2/auth` 的已校验 http(s) URL 生效，URL 作为单个 `spawn` 参数传递、不经过 shell；其它外链仍由默认浏览器打开。`LOOMWORK_SMOKE_TEST=1` 时的主进程 Chrome 启动记录钩子仅用于冒烟测试，不暴露给渲染进程，生产不得设置。

### 13.3 验证结果

- `tests/integration/google-auth.test.ts` 新增 4 项并全部通过：完整 Authorization Code + PKCE 流程、loopback 回调、poll pending→authenticated、重放 expired、Cookie 属性、会话摘要与 access token 不落盘、logout；可选 Desktop client secret 不暴露且 token 交换携带；取消（access_denied）、token 交换失败、伪造 state 均不创建会话；两个 Google 用户隔离及改名后数据归属不变。
- 默认测试：18 个测试文件、82 项测试，81 项通过，1 项真实 myBlog 联调用例默认跳过；`npm run test:myblog` 单独通过 1 项。
- `npm run test:google-ui` 通过：登录页同时显示 GitHub 与 Chrome 两个入口及分隔线；点击 Chrome 登录后新标签页打开假 Google 授权页，loopback 回调成功，原页面自动登录为 Chrome Smoke；Cookie 为 HttpOnly/SameSite=Lax；刷新保持登录、登出恢复双入口；PKCE verifier/redirect URI/token/userinfo 契约正确；`sessions.json` 不含 access token、数据按 `google-<sub>` 归属；随后模拟授权页一直不完成，断言等待面板显示“最多等待 4 秒”提示、超时后关闭面板并显示超时错误、Chrome 按钮恢复可点击、无 token 交换、无会话创建，输出 [google-login-timeout.png](../assets/google-login-timeout.png)；无浏览器错误。
- `npm run test:electron:google` 通过（Electron 45.8.3）：双入口可见；点击 Chrome 登录后主进程 Chrome 启动记录器仅收到一次授权 URL；应用窗口不导航、不新开窗口；模拟系统 Chrome 跟随 Google 回环重定向后自动登录为 Chrome Smoke，刷新保持登录，token 不落盘。
- 未配置提示验证：`npm run test:github-ui` 在仅配置 GitHub、未配置 Google 的模式下断言 **Continue with Chrome** 按钮仍存在且为禁用态，并断言页面显示包含 `Desktop app`、`GOOGLE_CLIENT_ID` 的配置提示及“打开 Google Cloud Console”链接，输出 [login-chrome-unconfigured.png](../assets/login-chrome-unconfigured.png)；`npm run test:electron:github` 在桌面端同样断言 Chrome 入口可见但禁用且配置提示存在。
- 回归验证：`npm run check` 通过（typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建、`verify:dist`）；Web 构建 2576 个模块、4 个客户端产物文件；服务端 `dist/server/index.js` 258.19 KB；Electron `dist/electron/main.cjs` 268.85 KB。`npm run test:ui`、`npm run test:github-ui`、`npm run test:electron`、`npm run test:electron:github`、`npm run test:myblog` 全部通过。
- 新增/更新截图：[login-chrome-unconfigured.png](../assets/login-chrome-unconfigured.png)、[google-login.png](../assets/google-login.png)、[google-login-success.png](../assets/google-login-success.png)、[google-login-timeout.png](../assets/google-login-timeout.png)、[desktop-google-login.png](../assets/desktop-google-login.png)。文档相对链接检查 237 条、0 条缺失。

### 13.4 边界

- 真实 Google 登录依赖部署者自行创建 Google Cloud **Desktop app** OAuth 客户端并填写 `GOOGLE_CLIENT_ID`（若该客户端要求则补充 `GOOGLE_CLIENT_SECRET`）。Google 同意屏幕、测试用户、API 配额与账号安全由 Google Cloud 项目决定；仓库不内置任何 Client ID/Secret，本次也未完成真实 Google 账号授权。
- 本功能是 Google 账号登录入口，不读取 Chrome 浏览器资料、Cookie、密码或本地 Google 会话，也没有接入其他 Chrome 账号体系。授权页以 Google 官方页面为准。
- 桌面版优先启动已安装的 Chrome；未安装或路径无法启动时回退默认浏览器，仍可完成授权。浏览器模式始终在当前浏览器打开新标签页，不强制 Chrome。
- 仅请求 `openid email profile`，不请求离线访问；需要长期访问 Google API 的场景不在本功能范围。登录失败不会回退到 demo 或静默创建本地账号。

## 14. Agent 长任务与内容截断处理（新增，Unreleased）

> 日期：2026-12-30  
> 实现位置：`src/shared/constants.ts`、`src/shared/types.ts`、`src/server/chat/agent.ts`、`src/client/pages/ChatPage.tsx`、`src/client/styles/chat.css`、中英文词典，以及 `tests/integration/agent.test.ts`。

### 14.1 问题定位

- 2026-12-30 16:18 的桌面会话中，用户要求“看看文章列表里有没有垃圾数据，列给我，由我确定是否删除”。该轮运行在旧的 8 次模型请求上限处被终止，界面显示 `AGENT_LIMIT_REACHED`，助手消息没有保存；同会话此前调用 `api_docs` 的成功工具结果显示长度恰为 12,000 字符并以省略号结束，确认了工具结果截断路径。
- 旧行为有三个限制：`agentIterations=8`（复杂任务很快耗尽）、`toolResultChars=12000` 与 `toolPreviewChars=2000`（工具数据被静默截断，模型不知道后面仍有数据）、模型返回 `finish_reason=length` 时直接把被截断的正文当作最终答复。达到步数上限时还抛出错误，已生成的正文和工具步骤全部丢弃。

### 14.2 修复内容

- **步数上限 10 倍**：`LIMITS.agentIterations` 由 8 提高到 80。工具调用仍顺序执行，每次模型请求仍受 60 秒空闲超时约束。
- **工具结果与时间线预览 10 倍**：`toolResultChars` 由 12,000 提高到 120,000，`toolPreviewChars` 由 2,000 提高到 20,000。未超过上限的内容完整回传给模型并持久化；超过上限时按上限截断，并在末尾附带 `[Tool result truncated: <总字符数> characters total; only the beginning is included. Request a narrower range, paginate the result, or add filters to retrieve the rest.]`，避免模型把截断误判为数据结束。
- **模型长度截断自动续写**：当流结束原因为 `length` 且没有工具调用时，代理将当前正文追加到最终回复和步骤，并发送续写指令要求模型从停止处继续、避免重复；续写片段继续以同一助手消息流式合并，同时计入 80 次模型请求上限。
- **步数上限不再丢弃结果**：达到 80 次上限时，代理保存已生成的正文、思考、工具时间线、步骤与未完成工具的占位结果，在助手消息上设置 `limitReached: true` 并通过 `done` 事件返回；前端在气泡下方显示“已达到单次运行的最大步数（80 步），以上为已生成的内容并已保存。发送‘继续’可接着完成。”，用户可以在同一会话继续。`AGENT_LIMIT_REACHED` 错误文案保留用于兼容，但当前运行路径不再因步数耗尽抛出该错误。
- **持久化类型**：`ChatMessage` 新增可选 `limitReached` 字段；现有历史会话无需迁移，仍可正常加载。

### 14.3 验证结果

- `tests/integration/agent.test.ts` 由 6 项增至 10 项并全部通过：
  - 12 次 `load_skill` 工具调用后正常得到最终答复（共 13 次模型请求），证明旧的 8 步上限已解除。
  - 两段 `finish_reason=length` 回复自动续写并合并为完整助手消息；第二次模型请求包含前段助手内容和续写指令。
  - 20,000 字符工具结果完整进入下一轮模型请求且无截断标记；130,000 字符结果截断到不超过 120,000 字符并附带总量/续取说明，时间线预览不超过 20,000 字符且包含相同提示。
  - 79 次工具调用后第 80 次返回 `length` 正文：运行无错误事件结束，消息保存该正文、79 个工具记录与 159 个步骤并标记 `limitReached: true`，详情 API 可重新读取。
- `npm run check` 通过：typecheck、lint、format:check、默认测试 **18 个测试文件、82 项：81 项通过，1 项真实 myBlog 联调用例默认跳过**、Web/服务端构建、Electron 构建与 `verify:dist`。Web 构建 2576 个模块、4 个客户端产物文件；服务端 `dist/server/index.js` 258.19 KB；Electron `dist/electron/main.cjs` 268.85 KB；`verify:dist` 报告 4 个客户端产物文件共 745.2 KiB。
- `npm run test:ui` 通过（浏览器模式完整流程回归）。
- `npm run test:myblog` 通过 1 项。
- 未改动 DeepSeek、myBlog 或系统网络设置。

### 14.4 边界

- 80 步与 120,000/20,000 字符都是上限，不是对模型上下文窗口的承诺；模型服务自身仍有上下文/输出 token 限制。达到上限时仍会发生受控截断，但会明确标记并提供续取或继续运行的路径。
- 自动续写保持同一轮运行并消耗步数；如果模型连续以 `length` 停止，最多进行到第 80 次模型请求后以 `limitReached` 保存并提示用户发送“继续”。
- 工具结果超过 120,000 字符时是否能在一次请求内取回全部内容，取决于对应工具/API 是否支持分页、过滤或更小范围；本应用不会伪造完整数据，也不会在模型不可见的情况下继续消耗截断后的内容。

## 15. 安全基线升级与开源仓库整理（新增，Unreleased）

> 日期：2026-12-30  
> 实现位置：`package.json`、`.npmrc`、`src/server/utils.ts`、`src/server/builtin-mcp/http-request.ts`、`src/server/connectors/service.ts`、`src/electron/main.ts`、`src/electron/security-policy.ts`、`tests/unit/security-boundaries.test.ts`，以及 README、CHANGELOG、SECURITY、CONTRIBUTING、产品规范与工程规范。

### 15.1 依赖与 Electron 平台升级

- Electron 37.10.3（官方支持已于 2026-01-15 结束）升级到受支持主版本 **45.8.3**；三套 Electron 冒烟均已在 45.8.3 下重新通过。
- 直接依赖升级：i18next 25.10.10 → **27.2.17**，react-i18next 15.7.4 → **18.0.5**，zod 3.25.76 → **4.6.7**，js-yaml 4.1.0 → **4.3.3**，vitest 3.2.7 → **5.1.2**。升级后 server 与 Web 类型检查无需额外 API 改动即通过。
- `tsup` 使用的 esbuild 0.27.x 通过项目 `overrides` 固定到 `^0.28.2` 以修复 `GHSA-g7r4-m6w7-qqqr`；同时将 `esbuild` 显式列为 devDependency，保证 `bundle-require` 能从顶层解析。`npm audit --registry=https://registry.npmjs.org/` 由升级前的 **9 个漏洞（2 critical、4 high、2 moderate、1 low；生产依赖 3 个）** 降为 **0 个漏洞**。
- Node.js 引擎下限提升到 `>=22.12.0`（Electron 45 与当前工具链要求）。Electron 45 在包含非 ASCII 字符的工作区路径下无法启动；本机通过 `LOOMWORK_ELECTRON_PATH` 指向 AppData 的纯英文路径运行时 `electron-runtime-45.8.3`，该本机配置仅写入被忽略的 `.env`，README/CONTRIBUTING 已记录将运行时放到 ASCII 路径的建议。

### 15.2 HTTP 目标安全校验

- 原 `isBlockedHttpHost` 只对主机字符串做前缀/正则匹配，带结尾点的 FQDN（如 `metadata.google.internal.`）和指向元数据 IP 的 DNS 别名可绕过，且未检查解析后的地址。现在：
  - `normalizeHostname` 统一小写并移除 FQDN 末尾的点；
  - `isBlockedIpAddress` 使用 Node `BlockList` 阻止 `169.254.0.0/16`、`fe80::/10`、`100.100.100.200`、`192.0.0.192`、`fd00:ec2::254`、`fd00:ec2::23`，并正确处理 IPv4-mapped IPv6 与 IPv6 zone；
  - `isBlockedHttpHost` 阻止 `metadata.google.internal`、`metadata.goog` 及其子域与上述 IP；
  - `isBlockedHttpTarget` 在字面主机检查之后解析全部 A/AAAA 结果，任一命中阻止地址即拒绝；DNS 失败仍交由正常请求错误处理。
- 校验已接入内置 MCP 的 `http_request` 与所有 API 连接器请求路径；连接器配置保存时也使用规范化后的主机校验。内置 HTTP 与连接器仍按既定产品设计允许回环/私有网络目标，仍禁止重定向。
- 新增 `tests/unit/security-boundaries.test.ts`（6 项）覆盖：尾点/大小写元数据主机、IPv4/IPv6/IPv4-mapped 地址分类、注入解析器模拟的别名多地址、DNS 失败路径，以及 Electron 安全策略。

### 15.3 Electron 边界加固

- 新增 `src/electron/security-policy.ts`：Chrome 登录窗口只接受源为 `https://accounts.google.com`（或显式配置的 `GOOGLE_AUTH_BASE` 源）、路径为 `/o/oauth2/v2/auth` 且不含内嵌凭据的 http(s) URL；其它 URL 不再进入 Chrome 启动分支。
- 主进程在 `session.defaultSession` 上设置 `setPermissionRequestHandler` 与 `setPermissionCheckHandler`：默认拒绝全部权限，仅允许受信任应用源（当前窗口同源）的 `clipboard-sanitized-write`（登录一次性代码和回答复制使用）。
- 对应纯函数已由安全边界单元测试覆盖；全部浏览器与 Electron 冒烟通过。

### 15.4 开源源仓库卫生与包元数据

- 删除未被任何代码/测试引用的根目录 `adai-api-swagger2.json` 与重复的根目录 `myblog-openapi.json`（测试实际使用 `tests/fixtures/myblog-openapi.json`）。
- 新增 `.npmrc` 固定 `registry=https://registry.npmjs.org/`；重新生成的 `package-lock.json` 不再包含 `registry.npmmirror.com` 地址（全部 `resolved` 指向官方 registry）。
- `package.json` 补充了 `author`、`keywords`、`packageManager`、`engines.node`，以及指向 `https://github.com/a-dai-1/loomwork-ai-workbench` 的 `repository`、`homepage`、`bugs`。维护者确认保留 **Apache-2.0**，许可证文件与 `license` 字段不改。（仓库后于 2026-12-30 更名为 `loomwork-ai-agent-workbench`，并同步更新包元数据链接，见第 17 节。）
- 已初始化本地 Git 仓库（默认分支 `main`），审查并排除 `.env`、`.data*`、`.tmp`、`.npm-cache`、`node_modules`、`dist` 等本机/生成内容，完成初始提交并创建带注释的 `v0.1.0` 标签；已添加 GitHub 远程 `origin`（原 `https://github.com/a-dai-1/loomwork-ai-workbench.git`，后于 2026-12-30 重命名为 `loomwork-ai-agent-workbench`，见第 17 节），仓库公开状态由维护者决定。

### 15.5 验证结果

- `npm run check` 通过：typecheck、lint、format:check、默认测试 **18 个测试文件、82 项：81 项通过，1 项真实 myBlog 联调用例默认跳过**、Web/服务端构建、Electron 构建与 `verify:dist`。Web 构建 2576 个模块、4 个客户端产物文件；服务端 `dist/server/index.js` 258.19 KB；Electron `dist/electron/main.cjs` 268.85 KB；`verify:dist` 报告 4 个客户端产物文件共 745.2 KiB。
- `npm audit --registry=https://registry.npmjs.org/`：0 个漏洞。
- `npm run test:ui`、`npm run test:github-ui`、`npm run test:google-ui` 全部通过；Electron 45.8.3 下 `npm run test:electron`、`npm run test:electron:github`、`npm run test:electron:google` 全部通过；`npm run test:myblog` 通过 1 项。
- 本轮未修改 myBlog 源码、表结构或既有文章；未把本机 `.env`、用户数据、审计输出或 Electron 运行时复制进仓库。

## 16. Windows 与 macOS 打包（新增，Unreleased）

> 日期：2026-12-30
>
> 实现位置：`package.json`、`package-lock.json`、`electron-builder.json`、`build/icon.png`、`.gitignore`、两份 README、`CHANGELOG.md`、`SECURITY.md`、`CONTRIBUTING.md`、`ROADMAP.md`、`docs/en/OVERVIEW.md`、`docs/zh-CN/01-product-spec.md`、`docs/zh-CN/02-engineering-standards.md`。

### 16.1 配置与脚本

- 新增开发依赖 `electron-builder@^26.18.0`（锁文件固定 **26.18.0**），新增 `npm run dist:win` 与 `npm run dist:mac`。两者都先执行 `desktop:build`，再以 `--config electron-builder.json --win|--mac --publish never` 运行 electron-builder，输出到被 `.gitignore` 忽略的 `release/`。
- `electron-builder.json`：`appId=io.github.a-dai-1.loomwork`、`productName=LoomWork`、asar 主包；`files` 包含 `dist/web/**/*`、`dist/electron/**/*` 与 `LICENSE`，`package.json` 和生产依赖由 electron-builder 自动纳入，开发依赖不进入安装包。
- Windows x64：向导式 NSIS 安装程序（`oneClick=false`、默认按当前用户安装、允许更改安装目录、创建桌面与开始菜单快捷方式、卸载时保留用户数据）以及 zip；产物命名为 `LoomWork-<version>-win-x64-setup.exe` 与 `LoomWork-<version>-win-x64.zip`。
- macOS：dmg 与 zip，分别配置 x64 与 arm64（不是 Universal 二进制），分类 `public.app-category.productivity`。macOS 目标的实际验收边界见 16.3。
- 图标：由现有 `public/favicon.svg` 渲染出 1024×1024、透明圆角的 `build/icon.png`（SHA-256 `cd439ebe31d1d98144b1492ab0a8e8f3c6f6b572b0d102068627a355c1334483`）；Windows 构建已据此在 `release/.icon-ico` 生成图标资源并写入 `LoomWork.exe`，macOS 的 `.icns` 由 electron-builder 在 macOS 构建时转换。
- 签名与发布：默认不包含证书、公证、自动更新或发布配置，`--publish never` 防止误发布；README 记录 `CSC_LINK`、`CSC_KEY_PASSWORD` 及 Apple 公证环境变量等可选项，不内置任何凭据。Electron 45 在非 ASCII 路径下可能无法启动，README 已要求 Windows 安装/解压使用 ASCII 路径。
- 依赖安全：加入 electron-builder 后首次审计为 **7 moderate、1 high**（传递依赖 `tar`、`minimatch`、`semver`）。通过 `overrides` 受控升级：`tar@^7` → `8.2.3`；`app-builder-lib` 的 `minimatch@^10` → `11.0.31`、`semver@^7` → `7.8.6`；`@electron/universal` 的 `minimatch@^9` → `11.0.31`。同时将其子依赖 `@electron/asar`、`dir-compare` 的 `minimatch` 固定回 `3.1.5`，保留 `filelist` 的 `5.1.9`，避免打包工具内部不兼容。最终 `npm audit --registry=https://registry.npmjs.org/` 为 **0 个漏洞**，`npm ls` 退出码 0，无 `invalid`/`ELSPROBLEMS`。

### 16.2 Windows 构建与验证结果

- `npm run dist:win` 退出码 0。产物保留在被忽略的 `release/`（未提交）：

| 产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,795,872 字节（120.9 MiB） | `BB906C560312B80C8E4086C823986A97F1CF9EF3DBDB52B6D450DC90B53F7634` |
| `LoomWork-0.1.0-win-x64.zip` | 161,075,162 字节（153.6 MiB） | `08D35CB42232C9A3D856081F730866C7DA32C505E5442F398CE2BE56DA4AB56D` |

- `Get-AuthenticodeSignature`：`release/win-unpacked/LoomWork.exe` 与 NSIS 安装包均为 **NotSigned**（符合未签名默认）；文件属性 `ProductName=LoomWork`、`FileVersion=0.1.0`。
- `resources/app.asar` 为 53,291,492 字节；asar 列表包含 `dist/web/index.html`、`dist/electron/main.cjs`、`dist/electron/preload.cjs`、`package.json`、`LICENSE`，以及 `express`、`zod`、`dotenv`、`js-yaml`、`ajv`、`@modelcontextprotocol/sdk` 等生产依赖；未发现 `electron-builder`、`vite`、`typescript`、`eslint`、`vitest`、`electron`、`playwright-core` 等开发依赖包根。应用源码与生产依赖均位于 asar，asar 完整性资源已更新。
- 将 `release/win-unpacked` 复制到纯 ASCII 测试目录后，用 Playwright 启动 `LoomWork.exe`：`app.isPackaged=true`、`getName()=LoomWork`、`getVersion()=0.1.0`、`appPath` 指向 `resources\app.asar`、Electron 版本 45.8.3；在 `WORKLOOM_AUTH_MODE=demo` 下显示本地档案登录页，点击 `Alex Chen` 后进入聊天壳（`.chat-welcome`、5 个侧栏配置入口、模型选择器），渲染进程无 pageerror/console 错误。
- 将 `LoomWork-0.1.0-win-x64.zip` 解压到独立 ASCII 目录后执行同样启动验证，通过。
- NSIS 静默安装验证（首次）：把安装包复制到 ASCII/AppData 目录，以 `/S /currentuser /D=<ASCII 测试目录>` 安装，退出码 0；安装目录包含应用文件与 `Uninstall LoomWork.exe`，桌面和开始菜单快捷方式均指向安装后的 `LoomWork.exe`，HKCU 卸载项存在；启动已安装应用通过同样的 Electron 冒烟；执行 `Uninstall LoomWork.exe /S` 后安装目录、两个快捷方式和卸载注册表项均被移除。测试目录已清理，未保留测试快捷方式或默认安装目录。
- 用户报告“Windows 安装失败”后的根因定位（2026-12-30）：`icacls` 显示受限 workspace 的 `release/` 及安装包继承 `Mandatory Label\Low Mandatory Level`。直接从该工作区运行安装程序时，进程以 Low 完整性运行，退出码 0 但不会产生安装；把同一安装包复制到普通目录后标签消失即可安装。对照测试表明：工作区外的中文安装路径 + `/S /currentuser` 成功、ASCII 安装包 + 中文工作目录成功、工作区内的中文目录（无论是否 `/currentuser`）失败；用 `icacls <安装包> /setintegritylevel Medium` 提升工作区内副本的标签后也从工作区安装成功。因此根因是文件完整性标签，而不是中文路径或 `/currentuser` 参数；安装包内容未变，SHA-256 与上表一致。普通图形向导安装仍未逐页点击验证。
- 修复与复验：已将 `release/LoomWork-0.1.0-win-x64-setup.exe` 与 zip 的完整性标签提升为 Medium，并在 `C:\Users\qqq\Desktop\LoomWork-Install\` 创建普通目录副本。从该桌面副本以 `/S /currentuser /D=<测试目录>` 安装成功，桌面/开始菜单快捷方式与 HKCU 卸载项存在；已安装应用通过打包冒烟（`isPackaged=true`、Electron 45.8.3、demo 档案进入聊天壳）；随后以 `/S` 卸载，安装目录、快捷方式和卸载注册表项均已清理，桌面副本目录保留供用户安装。两份 README 已补充 Low integrity 的原因、复制到普通目录和 `icacls /setintegritylevel Medium` 的解决办法。重新执行 `npm run dist:win` 仍可能在该受限工作区继承 Low 标签，需要复制到普通目录或提升标签后再运行。
- 本地网络下 GitHub Release 资源下载卡在 0 字节；按 README 设置 `ELECTRON_MIRROR` 与 `ELECTRON_BUILDER_BINARIES_MIRROR`（npmmirror）后 electron-builder 成功获取 Electron 运行时、图标包与 NSIS 资源。镜像配置仅作为文档中的可选环境变量，未写入源码或产物。

### 16.3 macOS 配置边界

- macOS 的 dmg + zip（x64、arm64）目标、图标与分类已写入 `electron-builder.json`；该配置文件在 Windows 构建时由 electron-builder 26.18.0 正常加载。
- **未在本机实际生成或运行 macOS 产物**：当前为 Windows 机器，dmg 构建、Intel/Apple Silicon 产物启动验证、Developer ID 签名与 notarization 必须在 macOS 环境（本机 Mac 或 macOS CI）完成。默认未配置签名、公证与自动更新；README 已说明 Gatekeeper 和可选签名环境变量。

### 16.4 质量门禁

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试仍为 **18 个测试文件、82 项：81 项通过，1 项可选 myBlog 真实联调用例跳过**，与打包前基线一致。
- `npm audit --registry=https://registry.npmjs.org/`：0 个漏洞；`npm ls` 退出码 0。锁文件经全新目录重新解析、`npm ci` 干净安装后验证。
- `npm run test:electron` 通过（Electron 45.8.3：内嵌服务、preload 桥、桌面登录与聊天壳）。本轮只改打包配置、依赖和文档，未改运行时源码；未在本轮重复 15.5 的浏览器与 GitHub/Google 登录冒烟，上一轮结果仍作为运行时基线。

## 17. 登录页 GitHub 配置与仓库重命名（新增，Unreleased）

> 日期：2026-12-30
>
> 实现位置：`src/shared/auth-config.ts`、`src/server/auth/config-store.ts`、`src/server/storage/paths.ts`、`src/server/config.ts`、`src/server/auth/github.ts`、`src/server/routes/auth.ts`、`src/server/index.ts`、`src/client/App.tsx`、`src/client/pages/LoginPage.tsx`、`src/client/styles/login.css`、`src/client/locales/zh-CN.ts`、`src/client/locales/en-US.ts`、`tests/integration/github-setup.test.ts`、`scripts/github-login-smoke.mjs`、`docs/assets/github-setup.png`、`.env.example`、`package.json`，以及两份 README、CHANGELOG、SECURITY、CONTRIBUTING、OVERVIEW、产品规范、工程规范和路线图。

### 17.1 登录页首次配置 GitHub 登录

- 当 `authMode=github` 且未配置 Client ID 时，登录页显示 GitHub 配置表单：说明文字、**GitHub Client ID** 输入框、帮助提示、**保存并启用 GitHub 登录** 按钮以及创建 GitHub OAuth App 的外链。文案同时说明需要开启 Device Flow、无需 Client Secret，并完整提供 zh-CN / en-US 翻译。
- 客户端在提交前将值 trim 并校验（8–128 位字母、数字或 `._-`）；空值或非法值在表单内显示可读错误、设置 `aria-invalid`，不会调用接口。合法提交调用 `PUT /api/auth/github/config`。
- 服务端仅在该路由处于 GitHub 模式且当前未配置 Client ID 时接受请求；校验后通过 `writeJsonAtomic` 原子写入 `<dataDir>/auth-config.json`（`schemaVersion: 1`，仅包含公开的 `github.clientId`），随后更新运行中的 GitHub OAuth 服务和个人配置，并返回新的 AuthConfig。页面立即以 GitHub 登录按钮替换表单，无需重启。
- 错误语义：非法输入或额外字段返回 400 `VALIDATION_ERROR`；已配置（环境变量或文件）返回 409 `GITHUB_ALREADY_CONFIGURED`；demo 模式返回 403 `GITHUB_SETUP_UNAVAILABLE`；写入失败返回 500 `AUTH_CONFIG_WRITE_FAILED`。新错误码均有双语翻译，失败响应不回显提交的 Client ID。
- 启动时 `loadConfig` 按“非空 `GITHUB_CLIENT_ID` 环境变量/`.env` > `auth-config.json`”的顺序解析；缺失、损坏、版本不支持或 Client ID 非法的文件在启动时被忽略并记录通用警告，应用仍可启动并重新显示配置表单。
- 文件不保存 Client Secret、access token 或其他密钥；新接口沿用既有 Host、Origin/`Sec-Fetch-Site`、1 MB JSON 上限与 CSP 防护。已配置后表单不再展示；README 说明可以编辑或删除 `auth-config.json` 更换页面保存的 Client ID，而环境变量仍可覆盖它。
- `.env.example`、两份 README 的登录步骤/配置表/数据目录树/打包配置说明/安全边界、SECURITY、CONTRIBUTING、英文 OVERVIEW、产品规范和工程规范（认证流程、测试矩阵）均已同步。

### 17.2 仓库重命名

- GitHub 仓库从 `a-dai-1/loomwork-ai-workbench` 重命名为 **`a-dai-1/loomwork-ai-agent-workbench`**：保留 `LoomWork` 品牌并增加 AI、Agent、Workbench 关键词，贴合“本地优先的 AI Agent 工作台（模型、MCP 工具、连接器与技能）”定位。GitHub 重命名保留提交历史、分支、标签与 Deploy Key。
- 本地 `origin` 更新为 `ssh://git@ssh.github.com:443/a-dai-1/loomwork-ai-agent-workbench.git`；重命名后 `git ls-remote origin` 验证仍可读取 `main` 与 `v0.1.0`。`package.json` 的 `repository`、`homepage`、`bugs` 已同步为新地址。
- 当前 GitHub 仓库为 Public；本轮仅重命名和更新元数据，未修改可见性。`v0.1.0` 标签未移动。

### 17.3 验证结果

- 新增 `tests/integration/github-setup.test.ts`（3 项）覆盖：未配置→保存→立即启用 Device Flow 与文件/启动读取；非法值/额外字段、重复配置、预览模式拒绝；损坏、版本不支持、非法 Client ID 文件在启动时忽略。原有 auth、google-auth 测试保持通过。
- `npm run test:github-ui` 通过：以未配置 Client ID 的 GitHub 模式启动构建产物，断言首次配置表单可见、空提交显示错误并设置 `aria-invalid`、保存合法 ID 后生成 `auth-config.json` 且 GitHub 按钮立即出现；随后完成 Device Flow、Cookie、刷新、登出、无令牌落盘、GitHub 数值 ID 数据隔离等既有断言，并输出 `docs/assets/github-setup.png`。
- `npm run test:google-ui` 通过，确认同一登录页的 Google / Chrome 双入口、PKCE、loopback 回调、自动登录、会话保持、登出、无令牌落盘与等待超时处理未回归。
- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试为 **19 个测试文件、85 项：84 项通过，1 项真实 myBlog 联调用例默认跳过**；`npm audit --registry=https://registry.npmjs.org/` 为 0 个漏洞。
- 打包验证：重新执行 `npm run dist:win` 成功，生成包含首次配置功能的新产物；在隔离的 ASCII 测试目录启动新 `win-unpacked/LoomWork.exe`（使用独立 Electron `--user-data-dir`，`WORKLOOM_AUTH_MODE=github`、无 `GITHUB_CLIENT_ID`、独立 `WORKLOOM_DATA_DIR`），验证了表单显示、空提交校验、保存后表单被 GitHub 按钮替换、`auth-config.json` 内容正确、`isPackaged=true` 且无渲染错误。期间未关闭/干扰用户正在运行的 `D:\LoomWork\LoomWork.exe`。
- Electron 回归冒烟说明：标准 `test:electron` / `test:electron:github` / `test:electron:google` 本次因用户已运行 `D:\LoomWork\LoomWork.exe` 并占用 LoomWork 单实例锁/用户数据目录而退出（日志显示 Electron 进程被单实例逻辑退出，缓存目录访问被占用）；因此本轮未完成这三项标准冒烟，上一轮通过记录见第 15.5 节。新功能在浏览器层冒烟与独立用户目录的打包 Electron 冒烟中通过。NSIS 安装/卸载机制已在第 16 节验证；为避免影响正在运行的用户应用，本轮未重复执行 NSIS 安装测试。
- 重新打包后的桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已更新，两个文件均已提升为 Medium 完整性标签（避免 16.2 的安装失败问题复现）：

| 新产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,798,261 字节（120.9 MiB） | `44AC25DE5D61705C171DBFEF4442A827F36B125CEB88CE7233C0759917480488` |
| `LoomWork-0.1.0-win-x64.zip` | 161,078,230 字节（153.6 MiB） | `D87B86DF5B6BB8AA536881AB798C34C226DA213EF43149D0F345F66D00564674` |

## 18. 移除 Chrome / Google 登录（新增，Unreleased）

> 日期：2026-12-30
>
> 实现与清理位置：`src/server/auth/google.ts`（删除）、`src/server/config.ts`、`src/server/services.ts`、`src/server/app.ts`、`src/server/auth/user-store.ts`、`src/server/storage/paths.ts`、`src/server/routes/auth.ts`、`src/server/index.ts`、`src/shared/types.ts`、`src/electron/main.ts`、`src/electron/security-policy.ts`、`src/client/pages/LoginPage.tsx`、`src/client/styles/login.css`、`src/client/locales/zh-CN.ts`、`src/client/locales/en-US.ts`、`.env.example`、`package.json`、`tests/helpers/test-app.ts`、`tests/integration/auth.test.ts`、`tests/integration/github-setup.test.ts`、`tests/unit/security-boundaries.test.ts`、`scripts/github-login-smoke.mjs`、`scripts/electron-github-smoke.mjs`；删除 `tests/integration/google-auth.test.ts`、`tests/helpers/fake-google.ts`、`scripts/google-login-smoke.mjs`、`scripts/electron-google-smoke.mjs`、`scripts/fake-google-upstream.mjs` 及 5 张 Google/Chrome 登录截图；同步两份 README、CHANGELOG、SECURITY、CONTRIBUTING、ROADMAP、英文 OVERVIEW、产品规范、工程规范和 ADR-0006。

### 18.1 移除范围

- 服务端：删除 Google OAuth 服务、`/api/auth/google/start`、`/api/auth/google/callback`、`/api/auth/google/poll` 路由与回调 HTML；移除 `GoogleOAuthConfig`、`GoogleOAuthService`、`services.google`、`AuthConfig.googleEnabled`、`GoogleLoginStart`/`GoogleLoginPollResult`、`upsertGoogle`、`google-*` 存储键支持与 Google 头像 CSP 来源；移除 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GOOGLE_AUTH_BASE`、`GOOGLE_TOKEN_BASE`、`GOOGLE_USERINFO_BASE`、`GOOGLE_LOGIN_WAIT_TIMEOUT_MS` 的读取逻辑。
- Electron：删除 Google 授权 URL 白名单、系统 Chrome 查找/启动逻辑、`LOOMWORK_CHROME_PATH`、Chrome 启动记录冒烟钩子及相关 `spawn`/`existsSync` 导入；`setWindowOpenHandler` 现在统一把 http(s) 外链交给系统默认浏览器，`will-navigate` 仍阻止跨源导航，preload 与权限白名单不变。
- 客户端：登录页在非预览模式下只保留 GitHub 登录/首次 Client ID 配置表单；删除 Chrome 按钮、禁用提示、等待面板、超时处理、轮询、Chrome 图标、分隔线、对应状态与样式，以及 `chrome*`/`google*`/`or` 登录文案和 `GOOGLE_NOT_CONFIGURED` 错误码。zh-CN 与 en-US 同步。
- 配置、脚本与测试：`.env.example` 删除全部 Google 变量；`package.json` 删除 `test:google-ui` 与 `test:electron:google`；删除 Google 登录的集成测试、假上游辅助、浏览器/Electron 冒烟脚本与假上游脚本；`test:github-ui` 与 `test:electron:github` 移除“Chrome 入口禁用/提示”的断言和 `GOOGLE_*` 测试环境变量，其余 GitHub 冒烟覆盖保留。
- 数据：不会删除磁盘上已有的 `google-*` 用户数据；未过期的 Google 会话也没有被显式吊销，但已无法发起新的 Google 登录。需要时由用户自行备份或清理这些数据。
- 文档：移除 README 的 Chrome / Google 登录步骤并重排章节；更新配置表、截图链接、测试命令和测试矩阵；产品规范升级为 **0.1.7**；工程规范删除 Google OAuth 章节并重排 4.x；ADR-0006 标记为 **Superseded**；CHANGELOG 新增 `Removed`。第 1–17 节涉及该功能的内容保留为历史记录。

### 18.2 验证结果

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试为 **18 个测试文件、80 项：79 项通过，1 项真实 myBlog 联调用例默认跳过**（删除 `google-auth.test.ts` 的 4 项和 Google 授权源白名单 1 项后，文件数 19→18、测试数 85→80）。
- `npm run test:github-ui` 通过：移除后登录页只显示 GitHub 与本地预览；首次配置表单、Client ID 校验、`auth-config.json` 写入、GitHub 登录入口、Device Flow、Cookie、刷新、登出与无令牌落盘均正常；`docs/assets/github-setup.png` 已更新为不含 Chrome 入口的当前界面。
- `grep` 检查 `src`、`tests`、`scripts`、`package.json`：无 `GoogleOAuth*`、`GoogleLogin*`、`googleEnabled`、`GOOGLE_*`、`isAllowedGoogleAuthUrl`、`ChromeMark`、`google-auth`、`fake-google`、`google-login`、`test:google-ui`、`test:electron:google` 等残留；剩余的 Chrome / Chromium 字样仅出现在浏览器冒烟测试的浏览器可执行文件查找与“无头 Chrome”说明中，与登录功能无关。
- `npm audit --registry=https://registry.npmjs.org/`：0 个漏洞。
- 重新执行 `npm run dist:win` 成功并更新桌面副本（均为 Medium 完整性）：`LoomWork-0.1.0-win-x64-setup.exe` 为 126,790,008 字节，SHA-256 `2EC619255B0477E7E6F1C4D8AC408BB2009C29C024885DC8A51D68301C271076`；`LoomWork-0.1.0-win-x64.zip` 为 161,067,795 字节，SHA-256 `58DAACC61F4EAB2EC0C37DD7D14514BF9E530EE74F45868F5630A84410D1ABA0`。
- 新打包应用在隔离 Electron `--user-data-dir` 下启动通过：登录页未出现任何 Chrome/Google 按钮或文案；GitHub 首次配置表单、空提交校验、保存到 `auth-config.json` 后 GitHub 登录入口立即可用，`isPackaged=true` 且无渲染错误。用户正在运行的安装版未被打断。
- 标准 Electron 冒烟未重跑：本机已有安装版 LoomWork 正在运行并占用单实例锁/用户数据目录；本轮以浏览器 GitHub 登录页冒烟与隔离用户目录的打包 Electron 冒烟验证，移除的正是旧 Chrome/Google 登录分支。

## 19. 模型 API Key 保存状态与开始对话页（新增，Unreleased）

> 日期：2026-12-30
>
> 实现位置：`src/client/components/ModelSettings.tsx`、`src/client/styles/components.css`、`src/client/locales/zh-CN.ts`、`src/client/locales/en-US.ts`、`src/client/pages/ChatPage.tsx`、`src/client/styles/chat.css`、`scripts/ui-smoke.mjs`；同步 CHANGELOG、两份 README、英文 OVERVIEW、产品规范、工程规范和 5 张截图。

### 19.1 问题与修复

- **API Key 不是丢失**：保存的密钥一直有效，因此对话正常；后端按既有安全设计只返回 `hasApiKey`，从不下发密钥原文。原界面重新进入时只显示空的密码框和占位提示，容易误以为未保存。
- **仍不回显密钥**：模型设置页对已保存密钥显示“已保存密钥 / Key saved”状态与固定掩码占位，不再渲染空的可编辑输入框；点击“更改 API Key / Change API Key”才出现空密码框，可点“取消更改 / Cancel change”恢复掩码。保存时留空继续保留原密钥，测试连接和对话继续使用已保存密钥。没有修改后端契约，也没有把密钥发送到界面。
- **开始对话页**：保留“你好，我是 LoomWork / Hi, I'm LoomWork”和原有配置引导，欢迎语改为说明模型对话、MCP 工具与审批、API 连接器、按需技能及本机数据边界；新增四项能力说明与“推荐提示词 / Suggested prompts”三张卡片（会议纪要、周报、方案决策，含标题、用途说明和填入按钮）。点击卡片只把带结尾空行的模板填入输入框并聚焦，不直接发送；未配置模型时仍引导到模型设置。桌面端 900px 内容列在默认与 16px 字号下完整展示，24px 字号可滚动；小屏改为单列能力与单列卡片。

### 19.2 验证结果

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`；`git diff --check` 通过。默认测试保持 **18 个测试文件、80 项：79 项通过，1 项真实 myBlog 联调用例默认跳过**。`npm audit --registry=https://registry.npmjs.org/` 为 0 个漏洞。
- `npm run test:ui` 通过：模型设置保存并重新打开后显示 `Key saved` 状态、掩码与掩码的无障碍名称，且不存在可编辑密钥输入框；点击更改出现空输入框，点击取消恢复掩码。欢迎页断言 4 项能力、3 张推荐卡片、推荐提示词标题、页面无横向溢出；点击第一张卡片后断言模板填入并带结尾空行、未发送消息、输入框获得焦点。原登录、设置页、MCP 审批、连接器审计/回档、主题/语言/字号、持久化、隔离与移动端断言全部保持通过。
- 更新并经人工检查的截图：`chat-welcome.png`、`chat-setup.png`、`model-settings.png`、`chat-light.png`（16px 亮色）、`chat-light-24.png`（24px，可滚动）。其余因时间戳等运行差异变化的无关截图已还原，不计入本次改动。
- 重新执行 `npm run dist:win` 成功。新版打包应用在隔离 ASCII 目录、独立 Electron `--user-data-dir` 与隔离数据目录中启动通过（`isPackaged=true`，无渲染错误）：欢迎页四项能力与三张卡片正常且无横向溢出；未配置模型时点击推荐提示词进入模型设置；配置后点击卡片填入并聚焦输入框且不发送；重新打开设置显示掩码、无空输入框；“更改 → 取消”恢复掩码；“更改后留空保存”关闭并重开后仍显示已保存状态，磁盘上的 `providers.json` 密钥保持原值；随后对话的真实流式请求携带已保存密钥并收到回复（共 2 次模型请求，均鉴权成功）。
- 新打包应用测试结束后已清理隔离目录；用户正在运行的安装版 LoomWork 进程未被打断。因该安装版仍占用单实例锁，标准 `npm run test:electron` 未重跑，改以隔离用户目录的打包应用冒烟覆盖本次界面。
- 重新打包后的桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已更新，两个文件均带 Medium 完整性标签：

| 新产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,791,004 字节（120.9 MiB） | `34BD182B0805779ABACA9153F64C41B05C7429ED3F579250C36F288019E141E4` |
| `LoomWork-0.1.0-win-x64.zip` | 161,068,792 字节（153.6 MiB） | `DF454061503A9942762F9A039E25AE2FAC55E979EAB8AF9E74F8737E2E4A06D2` |

## 20. 移除登录，改为单一本地通用工作区（新增，Unreleased）

> 日期：2026-12-31
>
> 新增：`src/server/workspace.ts`（单一本地工作区装配与旧数据迁移）、`tests/integration/local-workspace.test.ts`、`tests/unit/config.test.ts`。删除：`src/server/auth/config-store.ts`、`github.ts`、`middleware.ts`、`session-store.ts`、`user-store.ts`、`src/server/routes/auth.ts`、`src/server/user-context.ts`、`src/server/express.d.ts`、`src/shared/auth-config.ts`、`src/client/pages/LoginPage.tsx`、`src/client/components/Avatar.tsx`、`src/client/styles/login.css`、`tests/integration/auth.test.ts`、`tests/integration/github-setup.test.ts`、`tests/helpers/fake-github.ts`、`scripts/github-login-smoke.mjs`、`scripts/electron-github-smoke.mjs`、`scripts/fake-github-upstream.mjs`，以及 6 张登录/账号截图。
>
> 修改：`src/server/config.ts`、`services.ts`、`app.ts`、`index.ts`、`chat/run-registry.ts`、`storage/paths.ts`、各业务路由、`src/shared/types.ts`、`src/server/utils.ts`、`src/client/App.tsx`、`AppHeader.tsx`、`lib/api.ts`、`main.tsx`、`locales/*`、`styles/*`、`package.json`、`.env.example`、`scripts/ui-smoke.mjs`、`scripts/electron-smoke.mjs`；同步 README、CHANGELOG、SECURITY、CONTRIBUTING、ROADMAP、英文 OVERVIEW、产品规范（0.1.8）、工程规范（0.1.8）、AI 工作台方案与 ADR-0001/0002/0003/0005。

### 20.1 行为变化

- **打开即用**：移除登录页、GitHub Device Flow、Google/Chrome 残留、本地预览档案、账号/用户头像/预览徽章/退出登录、Cookie、本地会话与 `/api/auth/*` 路由。`App` 直接挂载 `AppHeader` 与 `ChatPage`；顶栏仅保留品牌与桌面徽章，启动不再请求认证接口。所有业务 API 直接访问单一 `services.workspace`，`/api/auth/*` 返回 404。
- **配置本地通用**：模型服务、MCP 服务、技能、API 连接器、会话消息、内置工具审批与连接器审计统一保存在 `<dataDir>/workspace/`。使用同一数据目录的任意本地窗口、浏览器标签或 API 客户端共享全部配置，不再按用户或档案拆分。
- **旧数据自动迁移**：首次启动若 `workspace/` 不存在，读取旧 `users.json` 的 `lastLoginAt` 选择最近使用的旧账号目录（`users/gh-<id>` 或 `users/demo-<profile>`；索引缺失/损坏时按目录修改时间）。先把该目录完整复制到临时目录，再原子重命名为 `workspace/`；已有工作区永不覆盖。其他旧档案、`users.json`、`sessions.json`、`auth-config.json` 均保留作备份，不再作为有效配置读取，也不会被自动删除。
- **安全边界**：保留 Host 白名单、Origin/`Sec-Fetch-Site` 校验、1 MB JSON 上限、CSP、密钥不回传与逐工具审批。由于不再有登录，默认只允许回环地址；`WORKLOOM_HOST` 设为非回环地址时必须显式设置 `WORKLOOM_ALLOW_REMOTE=true`，否则启动失败。日志与文档明确说明任何能访问本地服务的人都拥有全部工具能力；CSP 移除 GitHub 头像来源。
- **脚本与环境**：移除 `test:github-ui`、`test:electron:github`、`dev:demo`、`dev:web:demo`、`start:demo`、`desktop:start:demo`；`WORKLOOM_AUTH_MODE`、`GITHUB_CLIENT_ID`、`WORKLOOM_COOKIE_SECURE` 等旧配置不再被读取。`scripts/electron-smoke.mjs` 增加独立 `--user-data-dir`，避免与正在运行的安装版争抢单实例锁。

### 20.2 验证结果

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试为 **18 个测试文件、78 项：77 项通过，1 项真实 myBlog 联调用例默认跳过**（删除认证/登录配置 7 项，新增本地工作区、迁移、回环边界等 5 项）。`npm audit --registry=https://registry.npmjs.org/` 为 0 个漏洞。
- 新增测试覆盖：无登录访问与 `/api/auth/*` 返回 404；无需 Cookie 即由两个客户端共享模型服务与技能；不生成 `users/`、`sessions.json`、`auth-config.json`；旧档案按 `lastLoginAt` 选择最近一项迁移到 `workspace/`，嵌套文件完整复制，旧目录与旧 `auth-config.json` 保留且无迁移临时目录残留；已有 `workspace/` 不会被覆盖；旧索引损坏时按目录修改时间回退；非回环 `WORKLOOM_HOST` 需显式 opt-in；已删除的登录环境变量被忽略。
- `npm run test:ui` 通过：浏览器直接进入欢迎页，无登录页、账号控件、顶栏用户信息或退出入口；无需 Cookie 的全新浏览器上下文可直接看到并打开同一份会话。原有模型设置（含已保存密钥掩码/更改/取消）、欢迎页能力与推荐提示词、MCP 工具审批、连接器引导/标签页/审计/回档、主题/语言/字号、持久化、i18n 与移动端断言全部保持通过。因顶栏移除账号区，相关界面截图全部刷新；6 张登录截图已删除。
- `npm run test:electron` 通过（Electron 45.8.3）：使用隔离 `--user-data-dir` 启动真实 Electron，验证内嵌服务、preload 桥、无登录/账号控件，以及直接打开本地工作区与聊天壳；更新 `docs/assets/desktop-chat.png`。本轮不再因用户运行中的安装版占用默认单实例锁而跳过标准 Electron 冒烟。
- 重新执行 `npm run dist:win` 后，在隔离 ASCII 目录和独立 `--user-data-dir` 中验证打包应用（`isPackaged=true`，退出后清理测试目录，用户运行中的安装版未被打断）：
  - 无登录页、账号徽章、用户信息或退出按钮，直接进入欢迎页；`/api/auth/config` 与 `/api/auth/me` 返回 404；即使设置旧的 `WORKLOOM_AUTH_MODE=demo` 与 `GITHUB_CLIENT_ID` 也直接进入本地工作区。
  - 在未登录状态下可通过 API 创建模型服务；换用另一个 Electron 用户目录（profile B）、使用同一 `WORKLOOM_DATA_DIR` 后直接读取到同一模型配置，确认配置本地通用。
  - 用包含两个旧档案的合成数据验证：最近使用的 `gh-222222` 被迁移到 `workspace/providers.json`，旧的两个用户目录与 `auth-config.json` 保持原样，迁移临时目录不存在；`isPackaged=true` 且无渲染错误。
  - 真实用户数据目录 `%APPDATA%\LoomWork` 未被测试改动；当前机器安装版首次升级启动时会将最近使用的旧档案自动迁移到其 `workspace/`。
- 重新打包后的桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已更新，两个文件均带 Medium 完整性标签：

| 新产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,777,520 字节（120.9 MiB） | `F9C0CE0F9885A67422538F788378BF1076FA17E5767FA4D8DD14A9758CEA8F37` |
| `LoomWork-0.1.0-win-x64.zip` | 161,051,905 字节（153.6 MiB） | `88E04417199D2EC2A9997E95C5A21903105600A4A6BF502C52C2CC3F62BF0FF3` |

## 21. 修复 Windows 本地打包失败（新增，Unreleased）

> 日期：2026-12-31
>
> 修改：`vite.config.ts`、新增 `scripts/package-win.mjs`、`package.json`（`dist:win` 改为运行打包脚本）；同步 README、README.zh-CN、CHANGELOG 与工程规范。应用运行时代码未改变。

### 21.1 根因

- 通过 `%LOCALAPPDATA%\npm-cache\_logs` 确认用户在 08:35 运行过 `npm run dist:win` 并以退出码 1 结束；按默认终端环境复现后，失败发生在 `vite build`，尚未进入 electron-builder：
  `[vite:esbuild-transpile] remove C:\Users\qqq\AppData\Local\Temp\esbuild-<hash>: Access is denied.`
  该终端的系统临时目录不允许 Vite 嵌套 esbuild 服务删除其 stdin 临时文件，导致约 5 秒后失败。
- 将构建临时目录切到项目内 `.tmp/` 后可继续进入 electron-builder；随后在未设置镜像的默认环境中又复现下载失败：
  `connect ETIMEDOUT 20.205.243.166:443`。本机无法直连 GitHub Release 下载 Electron；原有打包命令要求人工先设置 `ELECTRON_MIRROR` 与 `ELECTRON_BUILDER_BINARIES_MIRROR`。

### 21.2 修复

- `vite.config.ts` 在加载时创建并切换到项目内 `.tmp/`，为 Vite 与其嵌套 esbuild 设置 `TEMP`、`TMP`、`TMPDIR`。这同时修复 `npm run build:web`、`npm run build`、`npm run dev` 与 `npm run check` 在受限临时目录下的同类失败。
- 新增 `scripts/package-win.mjs`，`npm run dist:win` 现在由该脚本执行：创建 `.tmp/` 并为整个 `desktop:build` + electron-builder 链设置临时目录；清除从终端继承的 `ELECTRON_RUN_AS_NODE`；未设置时默认将 `ELECTRON_MIRROR` 指向 `https://npmmirror.com/mirrors/electron/`、`ELECTRON_BUILDER_BINARIES_MIRROR` 指向 `https://npmmirror.com/mirrors/electron-builder-binaries/`。环境变量仍可覆盖这两个默认镜像。

### 21.3 验证结果

- 修复后用默认环境（`TEMP=C:\Users\qqq\AppData\Local\Temp`、继承 `ELECTRON_RUN_AS_NODE=1`、未设置镜像）运行 `npm run build:web`，Vite 构建在约 5 秒内成功（修复前必现 Access is denied）。
- 同一默认环境下直接运行 `npm run dist:win` 成功（退出码 0），无需手工设置临时目录、镜像或清理 `ELECTRON_RUN_AS_NODE`；生成 NSIS 安装包、zip 与 blockmap。
- `npm run check` 通过（退出码 0）：18 个测试文件、78 项测试（77 项通过，1 项真实 myBlog 联调跳过），Web/服务端/Electron 构建与 `verify:dist` 均通过。
- 对最终安装包内容（`release/win-unpacked` 的隔离副本）再次运行打包应用冒烟通过：`isPackaged=true`、无登录页直接进入本地工作区、认证接口返回 404、跨 Electron 配置目录共享本地数据、最近使用的旧档案自动迁移。测试结束后清理隔离目录。
- 桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已用本次成功构建更新，两个文件均带 Medium 完整性标签；下方校验值取代第 20 节的临时构建校验值：

| 最终产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,777,520 字节（120.9 MiB） | `756DC7AB70C753E4EA2BE44605D019C64F81DF78960B4CD1F673E06B1BDA3A25` |
| `LoomWork-0.1.0-win-x64.zip` | 161,051,905 字节（153.6 MiB） | `144FC4458755D9EC196AA896E2B36650D99FD90D93ED0F0318D9D4F63D299CB3` |

## 22. API 连接器的 AI 文档生成与嵌套入参表格（新增，Unreleased）

> 日期：2026-12-31
>
> 新增：`src/server/connectors/generator.ts`、`src/client/components/ApiDocumentTable.tsx`、`src/client/components/ConnectorSpecGenerator.tsx`。修改：`src/shared/constants.ts`（来源数量/字符与生成超时限制）、`src/shared/connectors.ts`（API 预览与生成类型）、`src/server/connectors/openapi.ts`（`toConnectorSpecPreview`）、`src/server/routes/connectors.ts`（`POST /api/connectors/inspect`、`POST /api/connectors/generate`）、`src/client/lib/api.ts`（可选 `timeoutMs`）、`src/client/components/ConnectorSettings.tsx`、`src/client/styles/pages.css`、`src/client/locales/zh-CN.ts`、`src/client/locales/en-US.ts`、`scripts/ui-smoke.mjs`、`tests/integration/connectors.test.ts`、`tests/unit/client-api.test.ts`；同步更新 README、README.zh-CN、CHANGELOG、SECURITY、英文 OVERVIEW、产品规范、工程规范与本节。新增截图 `connector-ai-input.png`、`connector-ai-review.png` 与 `api-doc-table.png`；刷新 `connector-form.png`、`connector-settings.png` 与 `connector-tabs.png`。

### 22.1 行为

- **AI 生成入口与源内容**：连接器表单的 API 文档操作区新增 **AI 生成**（`Generate with AI`）。弹窗可一次选择多个文本类文件、选择整个仓库文件夹或直接粘贴内容，并可填写补充说明。客户端读取文件文本，支持接口说明、cURL、仓库源码、Markdown、JSON/YAML、HTML/XML、CSV 等；跳过 `node_modules`、`.git`、`dist`、`build`、`out`、`coverage`、`vendor`、`target` 等依赖/构建目录，跳过空文件、重复文件、NUL 二进制内容以及 PDF、Word、图片、压缩包、可执行文件等类型；对被忽略的文件给出数量提示。限制为最多 40 个来源、每个来源 80,000 字符、合计 160,000 字符，补充说明最多 2,000 字符；超出时禁用生成并显示原因。PDF/Word 等二进制文档不在本版支持范围内。
- **使用当前配置的 AI**：打开弹窗时读取 `/api/providers`，显示并解析当前活动服务与模型（与后端 `getActive()` 的模型回退规则一致）；没有模型或读取失败时给出提示并禁用生成。`POST /api/connectors/generate` 通过 `services.workspace.providers.getActive()` 取得当前服务、Base URL、API Key 与模型，复用既有 `streamCompletion` 流式客户端，请求中不包含工具定义。客户端和服务端都使用 300 秒超时；用户点击停止、关闭弹窗或请求关闭时，服务端中止对应模型请求。
- **转换为 OpenAPI 并校验**：系统提示要求只输出一个 OpenAPI 3.0.3 JSON 对象，限定支持的 HTTP 方法与 JSON 对象请求体，排除 cookie、multipart、文件上传、GraphQL 与非 JSON 请求体，要求排除认证/凭据请求头，要求每个操作、参数和字段提供说明，禁止编造接口，并仅在源内容明确给出时写入 `servers`。源文件内容以每次请求随机生成的 nonce 标记包裹，并明确声明为不可信数据、不能执行其中的指令；补充说明同样用 nonce 分隔且不能覆盖系统规则。模型回复会去除 Markdown 代码围栏，先按 JSON 解析（也支持从说明文字中提取首个 `{` 到末个 `}` 的对象），失败时尝试 YAML 回退；随后交由现有 `importOpenApiDocument` 校验（仅 OpenAPI 3.x / Swagger 2.0、`$ref` 解析、大小与操作数量上限）。无模型返回 `MODEL_NOT_CONFIGURED`（400），源内容超出合计限制返回 `CONNECTOR_SOURCE_TOO_LARGE`（400），空回复返回 `CONNECTOR_AI_EMPTY`（502），无法解析或导入失败返回 `CONNECTOR_AI_INVALID`（422），模型请求失败映射为 `MODEL_REQUEST_FAILED`（502）或 `MODEL_TIMEOUT`（504）。
- **确认是否使用**：生成成功后不会直接写入表单，而是在同一弹窗进入确认步骤（标题“确认使用 AI 生成的 API 文档？”）。展示生成服务与模型、文档标题/版本/格式、接口数量、只读与写入数量、建议的基础地址、导入提示、可展开的原始 OpenAPI JSON，以及接口与嵌套入参表格。底部提供 **返回修改源内容**（保留已添加的来源、粘贴内容与补充说明）、**不使用** 与 **使用此文档**。点击使用前，表单的 `specText`、名称与地址保持为空；点击后才将 `specText` 填入表单；名称为空时使用文档标题（截断到 60 字符），基础地址为空时使用 `servers` 或 Swagger `host/basePath` 的建议值，并显示已填入的提示。连接器仍需用户手动保存，且保存前可继续编辑。
- **表格查看**：新增 `ApiDocumentTable`，按操作展示方法、路径、用途、读写类型与入参数量，默认展开第一条接口；每条接口可展开或收起，展示请求参数与 JSON 请求体字段的扁平化表格，包含缩进后的嵌套关系（对象属性、数组 `items` 属性）、所在位置（路径/查询/请求头/请求体）、解析后的类型（含对象、`array<T>`、联合/可空类型、格式与枚举）、是否必填与说明。字段无说明时显示 `—`；每个接口最多展示 300 个字段、最多 7 层嵌套，超出时显示截断提示。表单中的 **表格查看** 调用 `POST /api/connectors/inspect` 只读解析当前 `specText`（编辑已有连接器且未粘贴新文档时，可直接使用已保存的能力数据）；已保存连接器卡片的 **表格查看** 直接使用 `ConnectorView.capabilities` 映射出预览，不需要重新解析。表格只展示请求入参，不包含响应结构；解析要求与连接器导入器一致。
- **持久化与隐私**：源文件、粘贴内容、补充说明和生成中的草稿不会写入本地工作区；不新增数据文件。模型服务会收到用户选择分析的源内容，界面在输入步骤和生成步骤均给出明确说明。只有确认后的 OpenAPI 文本进入表单，随后按既有连接器保存流程校验并落盘。生成的文档不会自动启用或调用任何接口。
- **界面与无障碍**：新增 `ConnectorSpecGenerator` 三阶段弹窗（输入源内容/生成中/确认结果），复用共享 `Modal` 的焦点陷阱、ESC 关闭、焦点恢复与页脚；生成弹窗与表格弹窗均可取消。按钮、展开/收起控件使用可访问名称与 `aria-expanded`/`aria-controls`，表格使用表头；来源列表、字符计数、来源上限、跳过文件、无模型与错误状态均有 zh-CN/en-US 文案，字典键与占位符保持一致。

### 22.2 交互与边界

- 表单文档操作区现为 **表格查看**、**AI 生成**、**载入文件** 三个按钮；表格查看在新建且文档为空时禁用，编辑已有连接器且能力为空时也可禁用。已保存连接器卡片的文档摘要行追加 **表格查看** 按钮。
- 表格里的 `type` 直接取解析后的 JSON Schema 类型（字符串或类型数组），而不是简单回退到 `any`；本轮冒烟用 `string`、`integer`、`object`、`boolean` 以及嵌套对象与枚举进行了断言。
- 表单已有的“取消”会丢弃尚未保存的表单内容，因此取消后 AI 填入的文档也被丢弃；列表页与已保存连接器不受影响。
- 生成过程不携带工具，不执行源文件中的任何内容，也不自动调用生成的接口；没有模型时不会发送请求。模型输出仍需通过导入器，不能借生成流程绕过连接器的操作数、路径、参数或大小限制。
- 本版不支持 PDF、Word、图片等二进制文档的直接解析；用户需先转换为文本内容。表格不展示响应结构；现有存储与导入器也不保留响应 Schema。

### 22.3 验证结果

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试为 **18 个测试文件、83 项测试：82 项通过，1 项真实 myBlog 联调用例默认跳过**。
- 新增测试：`tests/integration/connectors.test.ts` 增加 4 项——粘贴文档的只读表格预览（保留嵌套字段说明且不泄露导入内部字段）、通过当前活动模型把带代码围栏的模型回复转换为草案（检查来源与补充说明进入提示、系统提示声明不可信数据、请求无工具定义、使用活动服务凭据与模型、不创建连接器）、无效/空回复错误码、无模型与合计来源超限拒绝；`tests/unit/client-api.test.ts` 增加 1 项自定义长请求超时断言。`scripts/ui-smoke.mjs` 覆盖多文件上传、图片被忽略、粘贴与补充说明、当前模型展示、确认前表单为空、确认表格的 7 个嵌套字段与类型/缩进、原始 JSON、返回修改后重新生成、显式使用、表单表格查看、取消丢弃，以及已保存连接器表格的类型、说明、缺失说明占位符与嵌套字段；同时保持原有连接器导入/测试/审批/回读/审计/回档流程。
- `npm run test:ui` 通过；新增截图 [connector-ai-input.png](../assets/connector-ai-input.png)、[connector-ai-review.png](../assets/connector-ai-review.png)、[api-doc-table.png](../assets/api-doc-table.png)，并确认 [connector-form.png](../assets/connector-form.png)、[connector-settings.png](../assets/connector-settings.png)、[connector-tabs.png](../assets/connector-tabs.png) 已显示新增操作。仅因时间戳等运行差异变化且与本功能无关的截图已还原。
- `npm run test:electron` 通过（Electron 45.8.3）：内嵌服务、preload 桥、直接进入本地工作区与聊天壳保持正常。
- 重新执行 `npm run dist:win` 成功（退出码 0），生成 NSIS 安装包、zip 与 blockmap，未手动设置临时目录、镜像或 `ELECTRON_RUN_AS_NODE`。桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已更新，两个文件均带 Medium 完整性标签：

| 最终产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,790,727 字节（120.9 MiB） | `74B68DB19F67FC3F66558D65E2B5A092923FC835BCC6163FFF6B7A91C62F0842` |
| `LoomWork-0.1.0-win-x64.zip` | 161,070,211 字节（153.6 MiB） | `55A226E2E9CD156673B175E4BC51B0470F6460A1CB323234BFD094B09245F1F1` |

- 对最终安装包内容（`release/win-unpacked` 的隔离 ASCII 副本，独立 `--user-data-dir` 与数据目录）再次运行打包应用冒烟通过：`isPackaged=true`、无登录页直接进入本地工作区、认证接口返回 404、跨 Electron 配置目录共享本地数据、最近使用的旧档案自动迁移；测试结束后已清理隔离目录。该冒烟验证打包运行时；新增 AI 生成与表格交互由上述 `npm run test:ui` 在构建后的同一前端产物上覆盖。

## 23. AI 文档解析兼容与 Swagger 2.0 支持（修复，Unreleased）

> 日期：2026-12-31
>
> 修改：`src/server/connectors/generator.ts`（多候选解析、jsonc/注释/尾随逗号容错、长度截断续写、格式修正重试、Swagger 2.0 提示词与更准确的错误说明）、`src/client/locales/zh-CN.ts`、`src/client/locales/en-US.ts`（说明同时支持 OpenAPI 3.x 与 Swagger 2.0）、`tests/integration/connectors.test.ts`；同步更新 README、README.zh-CN、CHANGELOG、SECURITY、英文 OVERVIEW、产品规范、工程规范与本节；刷新截图 `connector-ai-review.png`。本次没有改动数据格式、连接器存储或界面交互流程。

### 23.1 问题与根因

- 用户报告的完整错误为：`AI 生成的文档无法通过 OpenAPI 校验。请调整源内容后重试。 The model reply did not contain a readable JSON API document.` 前缀来自 `CONNECTOR_AI_INVALID` 的本地化文案，英文详情来自 `parseDocument` 在全部候选都无法解析为对象时抛出的错误。
- 旧实现只做三步：用正则取第一个 `json`/`yaml` 代码围栏内容；严格 `JSON.parse`，失败后截取首个 `{` 到末个 `}` 再解析；最后用 `JSON_SCHEMA` 解析 YAML。它没有处理代码围栏的 `jsonc` 等其他语言标记、JSON 前后的说明文字中带花括号、字符串外的注释或尾随逗号，也完全忽略模型回复的 `finishReason`。当模型因输出 token 上限被截断（`finish_reason=length`）时，旧实现不会续写，残缺 JSON 直接落入这条通用错误；当非截断回复格式不符合严格 JSON 时也只报同一错误。
- 源内容和模型原始回复按隐私设计不会持久化，因此无法回看该次具体输出；但错误只会从这一解析分支产生。本次针对所有常见成因进行了处理，并保留最终错误码不变。若模型确实拒绝或无法提供 API 文档，仍会给出可解释错误而不是生成虚假连接器。

### 23.2 修复内容

- **宽容提取**：识别任意语言标记（包括 `jsonc`）的 Markdown 代码围栏；同时把完整回复、每个围栏内容、按花括号配对提取的 JSON 对象（跳过字符串内部的花括号）、从首个 `openapi:`/`swagger:` 行开始的 YAML、以及去除字符串外注释后的候选纳入解析。优先返回含 `openapi` 或 `swagger` 字符串的对象；其余对象仅作为明确错误消息（`{"error":"..."}`）的回退。JSON 中的 `//`、`/* */` 注释与对象/数组末尾的逗号会在不修改字符串内容的前提下被清理；双编码的 JSON 字符串也可再解析一层。
- **截断续写**：当模型回复的 `finish_reason=length` 时，把本次助手内容与“从截断处继续、只输出剩余字符、不要重复或添加新代码围栏”的用户指令追加到同一消息序列，最多续写 3 次（最多 4 次模型请求），拼接后的文本再解析。若续写后已经是完整文档则提前停止。若 3 次续写后仍无法解析，返回明确说明“被输出长度限制截断”的错误，而不是通用的不可读错误。
- **格式修正重试**：对于非截断回复，若没有找到可用的 `openapi`/`swagger` 文档（且不是模型明确返回的 `{"error":"..."}`），则保留同一系统提示与原始来源提示，追加一条要求“从来源重新生成完整、合法的 OpenAPI 3.x 或 Swagger 2.0 原始 JSON”的修正指令，重试 1 次。模型明确返回的 `error` 不会触发重试，而是直接展示其简短说明。
- **允许 Swagger 2.0**：系统提示与用户提示现在同时接受 OpenAPI 3.0.3（优先）和 Swagger 2.0，并明确要求不得混用两个版本的字段；分别为 OpenAPI 3 的 `openapi`/`servers`/`requestBody` 与 Swagger 2.0 的 `swagger`/`host`/`basePath`/`schemes`/body 参数给出写法。现有导入器原本就支持 Swagger 2.0，因此生成结果会按其实际类型返回 `swagger-json`（或 `swagger-yaml` 回退）并在预览、表格与表单中照常使用；`host`+`basePath`+`schemes` 会生成基础地址建议。界面说明与校验提示同步改为“OpenAPI / Swagger”。
- **边界保持不变**：仍不使用工具定义；源内容仍以随机 nonce 标记并声明为不可信数据；模型输出仍必须经过现有导入器；仍然只有用户确认后才填入表单且连接器需手动保存；源文件/草稿不持久化；总超时仍为 300 秒，续写和修正请求共用同一个可取消信号；原始回复总字符上限为文档上限的 4 倍，避免异常循环。未放宽连接器导入限制。

### 23.3 验证结果

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试为 **18 个测试文件、86 项测试：85 项通过，1 项真实 myBlog 联调用例默认跳过**（取代第 22 节记录的 83 项）。
- `tests/integration/connectors.test.ts` 由 15 项增至 18 项，新增并通过：① Swagger 2.0 输出，带 `jsonc` 代码围栏、说明文字、注释与尾随逗号，返回 `swagger-json`、`Legacy Tasks API` v1.4.0、`https://tasks.example.test/v2`，body 字段进入入参表格；② `finish_reason=length` 的回复自动续写，检查第二次请求的消息序列为 `system/user/assistant/user`、助手部分内容与截断前一致且续写指令存在；③ 首次回复不可解析时的一次格式修正重试成功，且第二次请求仍不带工具。既有无效回复用例现在显式断言失败前共进行 2 次请求，空回复用例断言不触发重试。
- `npm run test:ui` 通过：原有 AI 生成、确认前不填入、确认后填入、嵌套表格、取消丢弃与已保存连接器表格流程保持通过；[connector-ai-review.png](../assets/connector-ai-review.png) 已更新为“OpenAPI / Swagger validation”文案。仅时间戳等运行差异变化且与本修复无关的截图已还原。
- `npm run test:electron` 通过（Electron 45.8.3）：内嵌服务、preload 桥、直接进入本地工作区与聊天壳正常。
- 重新执行 `npm run dist:win` 成功（退出码 0），生成更新后的 NSIS 安装包、zip 与 blockmap。桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已更新，两个文件均带 Medium 完整性标签；以下校验值取代第 22 节的旧构建值：

| 最终产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,793,477 字节（120.9 MiB） | `1A3519380AA967FF8F077F9895615EB4C6530FD9CB774476BAC7DC9093E7F9AB` |
| `LoomWork-0.1.0-win-x64.zip` | 161,074,445 字节（153.6 MiB） | `9D72BD5EC199CBFD43B46A812C0E2ED4F8F1108DA1D9E7A953B47F5F51FE9310` |

- 对最终安装包内容（`release/win-unpacked` 的隔离 ASCII 副本，独立 `--user-data-dir` 与数据目录）再次运行打包应用冒烟通过：`isPackaged=true`、无登录页直接进入本地工作区、认证接口返回 404、跨 Electron 配置目录共享本地数据、最近使用的旧档案自动迁移；测试结束后已清理隔离目录。模型解析修复的服务端代码已包含在 `app.asar` 内，构建与 `verify:dist` 一同通过；模型交互分支由使用假上游的集成测试和浏览器冒烟覆盖。

## 24. API 连接器默认全部可用与逐接口审批开关（新增，Unreleased）

> 日期：2026-12-31
>
> 修改：`src/server/connectors/store.ts`（默认策略、能力 PATCH 更新、version 1→2 迁移）、`src/server/workspace.ts`（启动时迁移）、`src/server/routes/connectors.ts`、`src/server/connectors/service.ts`（工具导出描述与 `requiresApproval` 元数据）、`src/server/chat/agent.ts`（按能力审批开关决定是否请求批准，覆盖读取与写入）、`src/server/builtin-mcp/service.ts`（工具说明更新，审批字段保持不可传入）、`src/client/components/ConnectorSettings.tsx`、`src/client/styles/pages.css`、`src/client/locales/zh-CN.ts`、`src/client/locales/en-US.ts`、`scripts/ui-smoke.mjs`、`tests/integration/connectors.test.ts`、`tests/integration/builtin-mcp.test.ts`；同步 README、README.zh-CN、CHANGELOG、SECURITY、英文 OVERVIEW、产品规范、工程规范、API 中台方案附录 B 与本节。刷新 `connector-settings.png`、`connector-tabs.png`、`connector-change.png`、`connector-rolled-back.png`、`chat-welcome.png`、`chat-setup.png`、`chat-light.png`、`chat-light-24.png`、`desktop-chat.png`（欢迎页能力文案随连接器审批策略更新）。

### 24.1 行为变化

- **所有接口默认可用**：导入 OpenAPI/Swagger 或生成文档后，所有能力的 `enabled` 默认都是 `true`；读取、写入都不再因默认策略被隐藏。仍保留“可用”开关，用户可逐个停用接口；被停用的能力不会导出给 Agent，直接调用会被 `CONNECTOR_CAPABILITY_DISABLED` 拒绝。
- **逐接口“需要批准”开关**：每个能力有独立的 `requiresApproval`，与 `enabled` 一起显示在连接器卡片上（“可用 / 需要批准”，英文 “Available / Requires approval”）。默认值为 **GET 为 `false`，其余方法（POST/PUT/PATCH/DELETE/HEAD）为 `true`**；判断依据是 HTTP 方法而不是 `readOnly` 分类，因此 HEAD 和使用 `x-loomwork-readonly` 的非 GET 读取接口也默认需要批准，但可按需手动关闭。
- **API**：`PATCH /api/connectors/:id/capabilities/:capabilityId` 现在接受 `{ enabled?: boolean, requiresApproval?: boolean }`，要求至少提供一项，校验其他未知字段并返回更新后的连接器视图。旧的 `{ enabled }` 请求保持兼容；UI 分别提交 `{ enabled }` 与 `{ requiresApproval }`。
- **读取接口审批**：Agent 的初始工具状态与执行分支不再依据 `readOnly` 决定是否审批，而是依据 `ConnectorToolMeta.requiresApproval`。当 GET/读取接口开启批准时，初始状态为 `pending_approval`，展示通用审批弹窗（无写入字段预览，仅工具与参数），批准后调用 `executeRead`；拒绝后记录“用户拒绝”且不触碰上游。默认 GET 仍直接执行，保持原有读取体验。
- **写入接口审批**：默认写操作仍先 `prepareAction`（参数校验、回读快照、字段差异预览）再等待审批；若用户关闭该能力的批准，则不再请求审批，但仍调用 `prepareAction` 与 `commitPrepared`，保留提交前状态复核、写后回读验证、审计和满足条件时的回档。工具描述、`meta.requiresApproval` 与 Agent 的初始/审批状态都来自能力记录。
- **不可由内置 MCP 修改审批要求**：`connectors_create`、`connectors_update`、`connectors_set_capability_enabled` 继续使用严格 schema，不接受 `requiresApproval`；内置 MCP 仍可启用/停用能力，但不能关闭审批。工具说明已更新为“所有能力默认启用；审批仅在本机界面配置”。这避免模型通过工具调用绕过审批闸门。
- **旧数据一次性迁移**：`connectors.json` 升级为 `version: 2`，`createLocalWorkspace()` 启动时调用 `ConnectorStore.migrateCapabilityDefaults()` 在写锁内执行并以原子写入落盘：
  - 旧策略中属于默认值的写能力 `enabled: false` 改为 `true`；显式关闭的读能力（`readOnly=true` 且 `enabled=false`）保留关闭；其他 `enabled` 值不变。
  - `requiresApproval` 若仍等于旧的 `!readOnly` 默认值（或缺失），按新规则 `method !== 'GET'` 写入；若旧值是非默认的自定义值则保留（例如手工设置的写能力免审批），因此迁移不会覆盖显式策略。
  - 迁移只执行一次（version ≥ 2 直接返回）；之后重新导入同一操作（按 `operationKey` 匹配）会保留已有的 `enabled` 与 `requiresApproval`，新操作使用新默认值。
  - 旧默认关闭的写能力如果曾被用户手工保持关闭，在旧文件中无法与默认值区分，迁移后会变为可用；用户可在卡片中再次关闭。这是实现“所有接口默认可用”的一次性明确取舍。
- **界面**：连接器卡片每个接口右侧现在有两行带文字的开关（可用 / 需要批准），标题标签拆分为访问类型（只读/写入）与审批状态（需批准/无需批准），停用接口额外显示“已停用”。提示文案、空状态、变更审计空状态、新手引导第 2/3 步和欢迎页能力文案同步更新；中英文键与占位符保持一致。

### 24.2 验证结果

- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest、Web/服务端构建、Electron 构建与 `verify:dist`。默认测试为 **18 个测试文件、88 项测试：87 项通过，1 项真实 myBlog 联调用例默认跳过**（取代第 23 节的 86 项）。
- `tests/integration/connectors.test.ts` 由 18 项增至 20 项，新增并通过：① 所有能力默认 `enabled: true`，GET 默认 `requiresApproval: false`，写操作默认 `true`；能力 PATCH 空对象/错误类型返回 400；开启 GET 审批后 Agent 初始为 `pending_approval`、批准前没有访问上游、批准后读取成功；关闭写操作审批后无 `approval_required` 事件、仍生成预览并完成写入、回读验证与审计；工具描述分别反映“需要”与“不需要”显式批准。② version 1 文件的启动迁移：默认读保持启用、显式停用的读保持停用、HEAD 读改为需要批准、旧默认关闭的写能力和 `write-enabled` 变为可用、非默认的写能力免审批保留；落盘为 version 2，后续切换后再次执行迁移不会重置。`tests/integration/builtin-mcp.test.ts` 增加断言：所有能力默认启用、写能力默认需要批准、读能力默认无需批准；尝试通过 `connectors_set_capability_enabled` 传入 `requiresApproval` 会被拒绝，审批值保持为 `true`。
- `npm run test:ui` 通过：在已保存连接器卡片上断言 3 个接口的“Enable capability”开关均为开启、2 个 GET 的“Requires approval”为关闭、POST 写操作为开启，并断言页面显示 1 个“Approval required”与 2 个“No approval”标签；将写能力的“可用”开关关闭/开启、将“需要批准”开关关闭/开启并等待对应 Toast 与 `aria-checked` 状态恢复，确保两个开关都真正持久化。既有 AI 文档生成/确认、表格查看、测试连接、第二连接器标签页、真实写审批、回读验证、审计与回档流程全部保持通过。
- 更新界面截图：[connector-settings.png](../assets/connector-settings.png)、[connector-tabs.png](../assets/connector-tabs.png)、[connector-change.png](../assets/connector-change.png)、[connector-rolled-back.png](../assets/connector-rolled-back.png)，以及因欢迎页能力文案更新而刷新的 [chat-welcome.png](../assets/chat-welcome.png)、[chat-setup.png](../assets/chat-setup.png)、[chat-light.png](../assets/chat-light.png)、[chat-light-24.png](../assets/chat-light-24.png)、[desktop-chat.png](../assets/desktop-chat.png)。仅因时间戳等运行差异变化、与本功能无关的截图已还原。
- `npm run test:electron` 通过（Electron 45.8.3）：内嵌服务、preload 桥、直接进入本地工作区与聊天壳正常。
- 重新执行 `npm run dist:win` 成功（退出码 0），生成更新后的 NSIS 安装包、zip 与 blockmap。桌面副本 `C:\Users\qqq\Desktop\LoomWork-Install\` 已更新，两个文件均带 Medium 完整性标签；以下校验值取代第 23 节的旧构建值：

| 最终产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `LoomWork-0.1.0-win-x64-setup.exe` | 126,795,534 字节（120.9 MiB） | `C1967DB24D04CF4A0F13044168AE07D7AA66BD94F261E77CAB809A8AA68BE828` |
| `LoomWork-0.1.0-win-x64.zip` | 161,077,286 字节（153.6 MiB） | `E3B2014A125AAD042C7367FC7A729B7881EDA42100643B51280ECEF67E20A601` |

- 对最终安装包内容（`release/win-unpacked` 的隔离 ASCII 副本，独立 `--user-data-dir` 与数据目录）再次运行打包应用冒烟通过：`isPackaged=true`、无登录页直接进入本地工作区、认证接口返回 404、跨 Electron 配置目录共享本地数据、最近使用的旧档案自动迁移；测试结束后已清理隔离目录。能力策略、审批开关与迁移逻辑已包含在服务的 `app.asar` 内，并由上面的集成测试、浏览器冒烟与构建产物校验覆盖。

## 25. README 文档优化与中英文截图区分（新增，Unreleased）

> 日期：2026-12-31
>
> 修改：`README.md`、`README.zh-CN.md`、`scripts/ui-smoke.mjs`、`scripts/electron-smoke.mjs`、`CHANGELOG.md` 与本节；新增 26 张中文界面截图（`docs/assets/*-zh.png`）并覆盖更新 `chat-zh.png`。没有修改应用运行时源码；安装包内容未变，仍为第 24 节构建的版本与校验值。

### 25.1 文档与界面截图

- **英文 README 只使用英文截图，中文 README 只使用中文截图。** `README.md` 引用 28 个英文界面图像，`README.zh-CN.md` 引用 27 个中文界面图像；自动检查确认两页不存在跨语言图像链接，所有引用文件均存在。英文页说明中文截图位于中文 README，中文页说明英文截图位于英文 README。
- 两份 README 顶部都增加了语言切换、截图画廊、快速开始、架构和质量测试入口；首图分别为英文 `desktop-chat.png` 与真实 Electron 中文截图 `desktop-chat-zh.png`，并加注对应语言图库的说明。原先的单行超长“更多截图”链接串改为 `Screenshots` / `界面预览` 分区图库：按“对话与本地工作区”“API 连接器”“模型、MCP、技能与设置”分组，每组提供可点击放大的两列预览图和补充视图链接。
- 同步修正了 README 中仍保留的旧连接器策略文案（例如“读接口可启用、写接口默认关闭”与“API 连接器写操作始终审批”），改为所有接口默认可用、GET 默认无需批准、其他方法默认需要批准，并保留逐接口开关、写入预览/复核/回读验证/审计/回档的说明；中文快速开始中的英文入口名称改为界面实际中文标签“模型设置”。
- 图库中新增的中文截图由 `scripts/ui-smoke.mjs` 末尾的 **中文截图流程** 自动生成，覆盖：欢迎页、模型设置、MCP 服务、内置 MCP 17 个工具、技能、知识库、API 连接器（可用/需要批准开关）、新手引导第 1 步与第 4 步、导入表单、AI 生成源内容与确认弹窗、嵌套入参表格、API 文档表格、连接器标签页、中文 MCP 工具审批、中文连接器写入审批、变更审计与回档后、MCP/连接器明暗主题、亮色外观设置、中文对话、亮色对话与 24px 字号、移动端对话和移动端设置页。中文流程会先清理前面英文流程创建的会话，使中文图库的会话列表也只包含中文标题。
- 模型模拟服务增加中文分支：中文消息会收到中文回复，中文连接器写入测试使用标题“中文界面演示”，从而生成中文对话、工具审批、字段差异和变更审计截图；英文流程使用的消息与断言保持原样。中文流程同时验证了中文语言切换、中文页面渲染、中文连接器写入审批、回读验证、审计与界面回档。
- `scripts/electron-smoke.mjs` 在真实 Electron 窗口中切换到中文，断言 `html lang="zh-CN"`，并额外输出 `docs/assets/desktop-chat-zh.png`；原有英文 `desktop-chat.png` 保留。英文流程产生的无关时间戳变化截图已还原，保证英文图库与所有英文界面截图仍来自英文界面。

### 25.2 验证结果

- `npm run test:ui` 通过：原有英文冒烟流程全部保持通过，并成功运行中文截图流程，输出英文与中文两套截图；中文流程会在完成后把主题恢复为暗色、字号恢复为 14px，页面无浏览器错误。
- `npm run test:electron` 通过（Electron 45.8.3）：英文与中文窗口截图均生成，中文切换断言通过。
- 文档链接检查：英文 README 引用的 28 张图片、中文 README 引用的 27 张图片全部存在；英文 README 无 `-zh` 图片引用，中文 README 无英文截图引用。中文图库共 27 张截图（26 张新增 `*-zh.png` 与覆盖更新的 `chat-zh.png`），合计约 2.29 MB。
- `npm run check` 通过（退出码 0）：typecheck、lint、format:check、Vitest（**18 个测试文件、88 项测试：87 项通过，1 项真实 myBlog 联调用例默认跳过**）、Web/服务端构建、Electron 构建与 `verify:dist` 全部通过；`npm audit` 为 0。
- 本次仅修改 README、截图与冒烟脚本，没有改动 `src/` 中的应用运行时代码；安装包仍为第 24 节构建的 `LoomWork-0.1.0-win-x64-setup.exe`（SHA-256 `C1967DB24D04CF4A0F13044168AE07D7AA66BD94F261E77CAB809A8AA68BE828`）与 `LoomWork-0.1.0-win-x64.zip`（SHA-256 `E3B2014A125AAD042C7367FC7A729B7881EDA42100643B51280ECEF67E20A601`），无需重新打包。
