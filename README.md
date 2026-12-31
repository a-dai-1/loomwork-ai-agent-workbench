# LoomWork

**A local-first, open-source AI workbench for the desktop.** Bring your own model, connect MCP tools, turn existing HTTP APIs into Agent tools with per-operation approval, load reusable skills, and keep your data on your own machine. LoomWork runs as an Electron + React + TypeScript desktop app with an embedded loopback service; a browser mode is also available.

[简体中文](./README.zh-CN.md) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Quality and testing](#quality-and-testing)

[English project overview](./docs/en/OVERVIEW.md) · [Product specification](./docs/zh-CN/01-product-spec.md) · [Engineering standards](./docs/zh-CN/02-engineering-standards.md) · [AI workbench plan](./docs/zh-CN/03-ai-workbench-plan.md)

![LoomWork desktop window](./docs/assets/desktop-chat.png)

*English interface shown. The [Chinese README](./README.zh-CN.md) contains the matching Chinese-language screenshots.*

## Why LoomWork

Most AI chat clients stop at conversation. Real work needs tools, permissions, memory, and an honest boundary around what the agent can do. LoomWork is an opinionated starting point for that boundary:

- **Local-first by default.** Chats, provider keys, MCP configuration, connectors, and skills live in one shared local JSON workspace. UI preferences live in IndexedDB. There is no database, no telemetry, and no mandatory cloud backend.
- **No sign-in, one local workspace.** Open the app and start working immediately. Providers, tools, connectors, skills, conversations, and approval settings are shared by every local window or browser tab using the same data directory. There are no accounts, sessions, or per-user profiles.
- **Tools require permission.** External MCP tools wait for explicit approval unless the user opts in to auto-approve for that server. API connector operations are all available by default and have per-operation approval switches; GET calls skip approval by default while all other methods require it. Built-in MCP tools have per-tool approval settings: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. Denials are fed back to the model honestly.
- **Existing APIs become tools, without changing them.** Import an OpenAPI 3.x or Swagger 2.0 document as a connector. Every operation starts available; GET calls skip approval by default, while other methods ask first unless you change their per-operation approval switch. Writes show a before/after preview, are checked against the current resource, are read back for verification, and keep an auditable, limited-time rollback path. The selected AI model can also draft the document from API notes, repository source code, or pasted text.
- **Open from the core.** Apache-2.0 licensed, fully typed, bilingual, tested, and documented.

## Features

| Area | v0.1 status | What it does |
| --- | --- | --- |
| Local workspace | Shipped | Opens directly without a sign-in page, account, session, or per-user profile. All configuration and conversations are shared by local windows and browser tabs that use the same data directory. On first start after upgrading from an earlier per-account build, the most recently used legacy profile is copied automatically into the new workspace; old folders are kept as a backup |
| Model settings | Shipped | DeepSeek / OpenAI / Ollama / OpenRouter presets, base URL, write-only API key, model list, default model, connection test, streaming chat, reasoning-effort fallback. A saved key reopens as a **Key saved** status with a masked placeholder; **Change API Key** opens an empty input and can be cancelled, while leaving it blank on save keeps the saved key. The settings page edits the active configuration in the right content area; the multi-provider API and storage format are retained |
| External MCP servers | Shipped | stdio, Streamable HTTP, SSE; tool discovery, connection status, reconnect, masked secrets, live tool invocation |
| Built-in MCP | Shipped | A fixed local **LoomWork Built-in MCP** entry that cannot be edited, disabled, deleted, or server-level auto-approved. Its 17 tools have shared local approval settings: read-only tools default to no approval; writes, deletions, network requests, and other changes default to approval. Tools cover local workspace files, bounded HTTP requests, API connector management, and skill management. Credential-like arguments and sensitive HTTP headers/query/JSON fields are redacted from approval views and chat history |
| Tool approvals | Shipped | Action-time approval modal, deny-and-resume, opt-in per-server auto-approve for external MCP servers, per-tool approval toggles for built-in MCP, per-operation approval for API connectors (GET off by default, other methods on), single-use approvals |
| API connectors | Shipped (v1) | Import OpenAPI 3.x or Swagger 2.0 JSON/YAML, test a connection, and expose its operations as Agent tools. Each connector appears in its own tab, with its card and change audit filtered to that connector. A four-step in-app guide opens automatically only once (on the first empty-list visit) and can be reopened from the page. All operations start available; each has an availability switch and an approval switch. GET skips approval by default, while other methods require approval by default. Credentials are encrypted at rest and never returned. Each write prepares a field-level preview, re-checks state immediately before committing, reads back for verification, records an audit entry, and can be rolled back within 24 hours when the change is fully mapped and the connector has not changed; with approval enabled it waits for approval first. Supported request bodies are JSON; authentication is none, Bearer, or a custom header. The form can also use the **currently selected model** to turn uploaded API notes, repository source files, or pasted text into an OpenAPI 3.x or Swagger 2.0 draft; nothing is applied until you confirm the review dialog. The form and each saved connector card offer a **Table view** that expands every operation into nested request fields with location, type, required flag, and description |
| Tool-use policy | Shipped, internal | Applied inside the local service only for MCP, built-in MCP, or connector tools; no UI or API exposes it, and it is never written to conversations |
| Skills | Shipped | Create, edit, toggle, delete, import/export `SKILL.md`; catalog injection plus on-demand `load_skill`; no built-in skill templates are seeded |
| Knowledge base | Entry only | Reserved entry and API status marked **in development**; no fake upload/search capability |
| Chat | Shipped | Desktop-style shell: 44px top bar, 280px conversation sidebar, a welcome page that explains models, MCP tools, API connectors, and skills with three suggested prompts that fill the composer, model selector, deep-thinking toolbar, streaming text and thinking, tool timeline, approvals, stop generation with partial-result persistence; new/switch/delete conversations in the UI (rename remains available through the API) |
| Internationalization | Shipped | Complete Simplified Chinese and English UI, localized errors and dates, persisted language choice |
| Appearance & general settings | Shipped | A distinct **Settings** row at the bottom of the sidebar (below a divider under Knowledge, with icon and label) opens a settings page in the right content area for light/dark theme (dark default), CN/EN language, and general font size presets 12/14/16/20/24 px plus a custom whole-number size from 10 to 32 px; the header language switcher has been removed and language is chosen here; changes apply instantly and persist in IndexedDB |
| Persistence | Shipped | One shared local JSON workspace with atomic writes; IndexedDB for UI preferences only; JSON and IndexedDB are the only stores |
| Desktop shell | Shipped | Electron 45 desktop window that starts the same local service on a random loopback port; sandboxed renderer, minimal preload bridge, external links open in the system browser; browser mode kept |

## Screenshots

This gallery shows the **English interface**. The [Chinese README](./README.zh-CN.md) uses the matching Chinese-language screenshots throughout.

### Chat and local workspace

| Welcome | MCP tool approval |
| --- | --- |
| [![Welcome page](./docs/assets/chat-welcome.png)](./docs/assets/chat-welcome.png) | [![MCP tool approval](./docs/assets/chat-approval.png)](./docs/assets/chat-approval.png) |
| **Chat and tool timeline** | **Light theme** |
| [![Chat and tool timeline](./docs/assets/chat.png)](./docs/assets/chat.png) | [![Light theme welcome page](./docs/assets/chat-light.png)](./docs/assets/chat-light.png) |

More chat views: [first-run setup](./docs/assets/chat-setup.png) · [Electron shell](./docs/assets/desktop-chat.png) · [light theme at 24 px](./docs/assets/chat-light-24.png) · [light theme with conversation](./docs/assets/chat-light-messages.png) · [mobile chat](./docs/assets/chat-mobile.png) · [mobile settings](./docs/assets/settings-mobile.png)

### API connectors

| Operation card with availability and approval switches | AI document review |
| --- | --- |
| [![API connectors page](./docs/assets/connector-settings.png)](./docs/assets/connector-settings.png) | [![AI API document review](./docs/assets/connector-ai-review.png)](./docs/assets/connector-ai-review.png) |
| **Nested API document table** | **Connector write approval** |
| [![Nested API document table](./docs/assets/api-doc-table.png)](./docs/assets/api-doc-table.png) | [![Connector write approval](./docs/assets/chat-connector-approval.png)](./docs/assets/chat-connector-approval.png) |

More connector views: [tabs](./docs/assets/connector-tabs.png) · [guide step 1](./docs/assets/connector-guide.png) · [guide step 4](./docs/assets/connector-guide-rollback.png) · [import form](./docs/assets/connector-form.png) · [AI source inputs](./docs/assets/connector-ai-input.png) · [change audit](./docs/assets/connector-change.png) · [rolled-back change](./docs/assets/connector-rolled-back.png)

### Models, MCP, skills, and settings

| Model settings | MCP servers and built-in tools |
| --- | --- |
| [![Model settings](./docs/assets/model-settings.png)](./docs/assets/model-settings.png) | [![MCP servers and built-in MCP](./docs/assets/mcp-settings.png)](./docs/assets/mcp-settings.png) |
| **Built-in MCP approvals** | **Appearance settings** |
| [![Built-in MCP per-tool approvals](./docs/assets/mcp-builtin-settings.png)](./docs/assets/mcp-builtin-settings.png) | [![Appearance settings](./docs/assets/appearance-settings.png)](./docs/assets/appearance-settings.png) |

More views: [light appearance settings](./docs/assets/appearance-settings-light.png) · [skills](./docs/assets/skill-settings.png) · [knowledge base](./docs/assets/kb-settings.png)

## Quick start

### Requirements

- Node.js **22.12 or newer**
- npm 10+
- A desktop session for Electron. On headless Linux run Electron under Xvfb.
- Optional: Google Chrome / Chromium for the browser smoke test (current Chrome, Edge, Firefox, or Safari can run browser mode)

### 1. Install

```bash
npm ci
```

### 2. Run the app

There is no sign-in or account selection. Start the Electron development window:

```bash
npm run dev
```

This builds the Electron main/preload bundles, starts the API on `http://127.0.0.1:8787` and Vite on `http://localhost:5173`, then opens the Electron window loading the Vite renderer. The window opens directly into the single local workspace. Open **Models** at the bottom of the sidebar to configure any OpenAI-compatible endpoint; it opens as a page in the right content area and the connection test exercises the real `/chat/completions` endpoint you configured. The separate **Settings** row below the Knowledge divider opens the **Display & general** page, where you can switch themes, choose CN/EN, and set the general font size.

To run the built desktop app:

```bash
npm run desktop:build
npm run desktop:start
```

The production desktop entry point starts the embedded local service on a random loopback port and loads the built renderer. Data is stored in the Electron user data directory by default; set `WORKLOOM_DATA_DIR` to use another location.

The browser mode is still available:

```bash
npm run dev:web                           # Vite + API, open http://localhost:5173
npm run build && npm start                # built single service, open http://127.0.0.1:8787
```

> **Keep the service local.** LoomWork has no sign-in or authorization layer. Do not expose the HTTP service to an untrusted or public network; anyone who can reach it can operate your configured models, tools, connectors, and exposed local files.

### 3. Turn an existing API into Agent tools

The first time the connector list is empty, a four-step guide opens automatically. LoomWork remembers locally that it was shown, so it does not open automatically again; reopen it at any time with **Guide**. The guide explains the API document, connecting and testing, using operations in chat, and verification/rollback. Choose **Start adding a connector** at the end to go straight to the form. Screenshots: [guide step 1](./docs/assets/connector-guide.png), [guide step 4](./docs/assets/connector-guide-rollback.png).

1. Open **API connectors** in the sidebar footer and choose **Add connector**.
2. Enter the base URL, pick authentication (**none**, **Bearer token**, or a **custom header**), enter a credential, and paste or load an OpenAPI 3.x / Swagger 2.0 document in JSON or YAML. The importer reports skipped operations as warnings rather than silently dropping them.
3. To draft a document from other material, choose **Generate with AI**. Select one or more text-based files, choose a repository folder, or paste content, and optionally add short instructions. LoomWork shows the currently selected model and sends the sources to that model to produce an OpenAPI 3.x or Swagger 2.0 JSON draft. The review dialog shows the document summary, operation count, import warnings, a raw JSON toggle, and the nested input table. Choose **Use this document** to fill the form (empty name and base URL fields are suggested from the title and `servers` or Swagger `host`/`basePath`), **Back to edit sources** to revise the inputs, or **Discard**. The connector is not saved until you save the form. Source content is sent to your configured model provider and is not stored as source files in the workspace. Binary formats such as PDF, Word, and images are skipped.
4. Use **Table view** while editing or on a saved connector card to inspect every operation. Each row shows the method, path, purpose, read/write type, and input count, and expands into a table of request parameters and JSON body fields with nesting, location, type/format/enum, required flag, and description. Response schemas are not shown.
5. Save and press **Test**. The connection test calls a read-only operation that requires no inputs.
6. Each connector has its own tab. All operations are exposed to the Agent by default. In the connector card, each operation has **Available** and **Requires approval** switches. GET operations skip approval by default; POST, PUT, PATCH, DELETE, and HEAD operations require approval by default. Turning approval off removes the confirmation dialog for that operation; the agent still prepares a preview and verifies writes. The card and **Change audit** shown below it belong only to the selected tab.
7. Ask the Agent to perform an operation. With approval enabled (the default for non-GET methods), a call opens an approval dialog with the HTTP method/path, arguments, and—for a write—before/after fields, the read-back capability, and rollback availability. After approval LoomWork re-reads the resource, submits the write, reads it back, and records verification in that connector's **Change audit**. **Roll back** writes the recorded previous values back in the same way and verifies the result.

**v1 scope and honest limits**

- Supported documents: OpenAPI 3.x and Swagger 2.0, JSON or YAML. Supported requests: HTTP with JSON object bodies (top-level fields become tool arguments), primitive path/query/header parameters, and `none`, Bearer, or custom-header authentication. Response verification understands a resource object at `data` or at the response root.
- Capability policy: every operation is enabled when imported; GET operations start with approval off and all other HTTP methods start with approval on. Each operation can be disabled or have its approval requirement changed independently in the connector card. Approval requirements are stored locally and are not exposed to the built-in MCP management tools. Existing version-1 connector files are migrated once: writes that were disabled by the old default become available, while explicitly disabled reads and non-default approval values are preserved; approval defaults are then derived from the HTTP method.
- AI document generation accepts text-based sources only: API notes, cURL examples, source code, Markdown, JSON/YAML, HTML/XML, CSV, and similar files. Up to 40 sources are accepted, each up to 80,000 characters and 160,000 characters combined; supplementary instructions are limited to 2,000 characters. Folder selection skips `node_modules`, `.git`, `dist`, `build`, `out`, `coverage`, `vendor`, `target`, and similar generated or dependency folders. The model may return one OpenAPI 3.x or Swagger 2.0 JSON object (OpenAPI 3.0.3 is preferred by the prompt; a YAML fallback is parsed when needed), which then passes through the same importer as manual input. Replies may contain markdown fences with any language tag, commentary, `//` or block comments, or trailing commas; balanced JSON objects and unfenced YAML are extracted. If the model stops because of its output length limit, LoomWork automatically asks it to continue from the exact point (up to three continuations). If a non-truncated reply still lacks a usable document, one format-correction retry reuses the original sources. Requests use no tools, can be cancelled, and time out after five minutes. Prompt-injection text inside a source is treated as untrusted data, credential headers are excluded, and the generator is instructed not to invent endpoints. Source text is not persisted by LoomWork; the configured model provider receives it for analysis.
- The table view shows **request inputs only** (path/query/header parameters and JSON request bodies). It renders names, locations, resolved primitive/object/array types, formats/enums, required flags, and descriptions, with nested arrays and objects indented under their parent field. Display is capped at 300 fields per operation and seven nesting levels; truncation notices appear when a limit is reached.
- Not included: multipart/file uploads, OAuth flows or external token brokers, GraphQL/SOAP/gRPC, domain-specific orchestration, RBAC/policy packs, shared enterprise credentials, or a team gateway. Cookie/formData parameters, non-JSON bodies, composed `oneOf`/`anyOf` request bodies, and GET/HEAD operations with bodies are skipped with import warnings.
- Verification is linked automatically: for a non-DELETE write the importer looks for a read-only operation whose required inputs are a subset of the write's required inputs, preferring the closest path. Renamed or transformed response fields, fields missing from the read-back object, or an unlinked read keep the write **unverified**. Those cases do not offer rollback.
- Rollback is offered only when every changed field has a comparable previous value, the connector and relevant capabilities are still enabled and unchanged, read-back verification succeeded, and the 24-hour window has not expired. The rollback re-checks the current values before writing and verifies the restored state. Failures are recorded as failed changes, not silently retried.
- Connector credentials are encrypted at rest with AES-256-GCM and are never returned to the UI or HTTP API. Set `LOOMWORK_CONNECTOR_SECRET_KEY` to supply a stable 32-byte key; otherwise LoomWork creates a key file in the local workspace.
- Deleting a connector or changing its endpoint/auth/capability shape makes older changes non-rollbackable. Audit records for a deleted connector remain under its archived **Deleted** tab, with rollback disabled. Pending approvals are bound to the prepared arguments and connector configuration and are rejected if either changes.

### 4. Package Windows and macOS builds

LoomWork uses [electron-builder](https://www.electron.build/) to produce distributable desktop packages. With Node.js 22.12+ and dependencies installed (`npm ci`):

```bash
npm run dist:win   # Windows x64: NSIS installer + zip
npm run dist:mac   # macOS x64 + arm64: dmg + zip; must run on macOS
```

| Platform | Artifacts written to `release/` |
| --- | --- |
| Windows x64 | `LoomWork-0.1.0-win-x64-setup.exe` (assisted NSIS installer: per-user by default, selectable install directory, desktop/Start Menu shortcuts, user data kept on uninstall) and `LoomWork-0.1.0-win-x64.zip` |
| macOS x64 / arm64 | `LoomWork-0.1.0-mac-x64.dmg`, `LoomWork-0.1.0-mac-arm64.dmg`, and the matching `.zip` archives |

Each script builds the renderer and Electron bundles, then runs electron-builder with `--publish never` and writes to the git-ignored `release/` directory. Configuration lives in [electron-builder.json](./electron-builder.json); [build/icon.png](./build/icon.png) (1024×1024) is converted by electron-builder into the Windows and macOS application icons. Windows packages must be built on Windows and macOS packages on macOS (a local Mac or a macOS CI runner). The macOS targets are separate x64 and arm64 builds, not a Universal binary. No release workflow or auto-update channel is included.

On Windows, install or extract LoomWork to an ASCII-only path. Electron 45 may fail to start when the application path contains non-ASCII characters (for example, a Chinese user name); the NSIS installer lets you choose a different directory during setup.

If a local build sits in a restricted or sandboxed workspace, its files may inherit **Low** integrity (`icacls <file>` shows `Mandatory Label\Low Mandatory Level`). Windows starts such an installer at low integrity, which can make installation fail or exit without installing anything. Copy the installer and zip to a normal folder such as Desktop or Downloads before running them (copying drops the inherited label); for a local build you can also raise the label on the generated installer with `icacls <path-to-installer> /setintegritylevel Medium`. This affects local builds in restricted workspaces only, not the application code or normal downloads.

The first build downloads the Electron runtime and NSIS/winCodeSign tooling. On Windows, `npm run dist:win` creates the git-ignored `.tmp` directory and runs the web/Electron build and electron-builder with `TEMP`, `TMP`, and `TMPDIR` pointing there, avoiding temporary-file access errors in restricted terminals. The same script defaults `ELECTRON_MIRROR` to `https://npmmirror.com/mirrors/electron/` and `ELECTRON_BUILDER_BINARIES_MIRROR` to `https://npmmirror.com/mirrors/electron-builder-binaries/` when they are unset. These are third-party mirror defaults used only for packaging tool downloads; set either variable to another mirror (or an official GitHub download base) to override them.

Artifacts are **unsigned** by default. Windows SmartScreen may warn, and macOS Gatekeeper requires a Developer ID signature and notarization before regular distribution. Supply your own credentials through electron-builder's standard environment variables: `CSC_LINK` and `CSC_KEY_PASSWORD` for a Windows `.pfx` or macOS `Developer ID Application` certificate, plus Apple notarization credentials such as `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` (or App Store Connect API key variables) when releasing. Certificates, credentials, signing scripts, and publishing tokens are not included in the repository.

Configuration is not baked into the installer. The installed app opens directly into its local workspace under the Electron user data directory. Data and provider/MCP/connector credentials are created in that workspace when you use the app; set `WORKLOOM_DATA_DIR` through the process environment or a working-directory `.env` to use another location. Never place real credentials in the repository, installer, or a shared build.

### If startup fails

- The desktop launcher and Electron smoke tests use the Electron binary from `node_modules` unless `LOOMWORK_ELECTRON_PATH` is set. If Electron exits immediately with no output, run `node scripts/run-electron.mjs --version`; it should print the Electron version. If it does not, point the launcher at a trusted Electron 45 executable in `.env`:

  ```bash
  LOOMWORK_ELECTRON_PATH=C:/path/to/electron.exe
  ```

  The launcher and all Electron smoke tests read this value from the environment or `.env`. A copy of the project's Electron runtime placed outside a restricted workspace is one option. On Windows, keep the runtime under an ASCII-only path: Electron may exit immediately when the checkout path contains non-ASCII characters.
- Development modes and the single-service browser mode bind the local API to port `8787`; Vite uses `5173`. An address-in-use error usually means an older LoomWork server is still running. Stop it before retrying or set another `WORKLOOM_PORT`. The built desktop command (`desktop:start`) does not use port 8787 because its embedded service picks a free loopback port.
- If the UI stays on a loading state: ordinary local requests time out after 60 seconds with a localized timeout error, and a model stream that sends nothing for 60 seconds stops waiting with a localized model-timeout error.
- On headless Linux, run Electron under `xvfb-run`.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORKLOOM_HOST` | `127.0.0.1` | Local listen address for the browser/single-service mode. The desktop shell always binds a random loopback port. |
| `WORKLOOM_PORT` | `8787` | Local service port for the browser/single-service mode; the desktop shell picks a free loopback port |
| `WORKLOOM_DATA_DIR` | Electron user data directory (desktop) / `~/.workloom` (web) | Persistent JSON data directory. Relative paths resolve from the process working directory |
| `WORKLOOM_ALLOW_REMOTE` | `false` | Explicit opt-in required to bind a non-loopback address. LoomWork has no sign-in; remote exposure grants full local tool access, so enable only with an external trusted network boundary |
| `WORKLOOM_APP_ORIGIN` | request host | Exact origin allowed for state-changing requests |
| `WORKLOOM_ALLOWED_HOSTS` | loopback only | Extra allowed Host header names |
| `LOOMWORK_ELECTRON_PATH` | electron package binary | Optional absolute path to an Electron 45 executable for the desktop launcher and Electron smoke tests; read from the environment or `.env` |
| `LOOMWORK_CONNECTOR_SECRET_KEY` | generated key file in the local workspace | Optional 32-byte base64 or 64-character hex key used to encrypt API connector credentials at rest. Losing the key makes stored connector credentials unrecoverable |

## How it works

```text
Electron main process
   ├─ starts the embedded Express service on 127.0.0.1:<random port>
   └─ BrowserWindow (contextIsolation + sandbox, minimal preload)
         │  same-origin /api, NDJSON chat events
         ▼
React SPA (Vite build; Vite dev server in development)
   ▼
Embedded local Node service (Express, loopback only)
   ├─ Direct local workspace (no sign-in or sessions)
   ├─ Provider store + streaming OpenAI-compatible client
   ├─ MCP manager (official @modelcontextprotocol/sdk)
   ├─ Built-in in-process MCP: workspace files, HTTP requests, API connector and skill management tools
   ├─ API connector gateway: OpenAPI import, encrypted credentials, read/write tools, read-back verification, rollback audit
   ├─ Agent runtime: skills, tool loop, approvals, cancellation
   └─ Shared local JSON store: workspace/
   ▼
Model APIs · user-configured MCP servers · API connectors
```

The same service and SPA also run in a normal browser without Electron (`npm run dev:web`, `npm start`); only the shell differs.

### Built-in local MCP

The **MCP servers** page always shows a fixed **LoomWork Built-in MCP** card above your external servers. It cannot be edited, enabled/disabled, reconnected, or deleted, and it has no server-level auto-approve switch. Its 17 localized tools each have an approval switch: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. The choices are saved in the shared local workspace and apply to later Agent runs. The card also shows the local workspace folder.

- **Workspace files** — `files_list`, `files_read`, `files_write`, `files_delete`. Files live under `<dataDir>/workspace/workspace/`; the exact path is shown in the built-in MCP card. Only relative paths inside that folder are accepted. Absolute paths, traversal outside the folder, and symlinks are rejected. Reads and writes are UTF-8 text with bounded sizes; reads support character offsets for paging. Missing parent folders are created by `files_write`; non-empty folders require `recursive=true` to delete.
- **HTTP requests** — `http_request` sends GET/POST/PUT/PATCH/DELETE/HEAD with optional headers, raw body or JSON object body, and a bounded timeout. Only http(s) URLs without embedded credentials are accepted; link-local and known cloud-metadata hosts are blocked. Redirects are **not** followed: a 3xx response is returned with its `Location` header so a new approved call can be made. Responses are size-limited and truncated with metadata when large. Sensitive headers, query values, and JSON fields are masked in approval views and chat history, while execution uses the real arguments.
- All outbound targets for built-in HTTP requests and connectors are validated twice: the hostname is canonicalized (including trailing-dot FQDNs) and every DNS-resolved address is checked against link-local and known cloud-metadata ranges, including IPv4-mapped IPv6 forms. Redirects remain disabled.
- **API connector management** — `connectors_list` (connectors and compact capability metadata), `connectors_changes` (change history, optionally by connector), `connectors_create`, `connectors_update`, `connectors_set_enabled`, and `connectors_set_capability_enabled`. Create/update accept the API document inline (`specText`) or as a workspace-relative file (`specPath`); bearer/header credentials can be supplied through the tool and are redacted from approval views and chat history. Creating or updating connectors uses the same validation, encryption, and rollback-safety rules as the UI. Connector deletion, connection testing, and rollback remain UI-only in this version.
- **Skill management** — `skills_list`, `skills_get`, `skills_create`, `skills_update`, `skills_set_enabled`, and `skills_delete`. The list omits full instruction bodies; `skills_get` returns one skill including its content.

The built-in server is in-process and its definition is not stored as an external server. Only built-in tool approval overrides are stored in `mcp-servers.json` alongside external server records. `GET /api/mcp` returns external servers in `servers` and the immutable built-in entry separately in `builtin`; `PATCH /api/mcp/builtin/tools/:toolName` updates one tool's `requiresApproval` choice.

### Local data layout

```text
<dataDir>/
├── meta.json
├── workspace/                     # the single shared local workspace
│   ├── providers.json             # includes local API keys
│   ├── mcp-servers.json           # external servers; built-in tool approval overrides
│   ├── skills.json
│   ├── connectors.json            # encrypted credentials, capabilities, availability and approval switches
│   ├── connector-changes.json     # write audit, verification and rollback data
│   ├── connector-secrets.key      # generated key when the env override is unset
│   ├── workspace/                 # built-in MCP file tools sandbox
│   └── chat/
│       ├── conversations.json
│       └── messages/<id>.json
└── users/, users.json             # legacy pre-workspace data, kept after automatic migration
```

The first start after upgrading from an earlier build copies the most recently used legacy profile directory (`users/<storageKey>/`) into `workspace/` with an atomic rename. The old `users/` folders, `users.json`, `sessions.json`, and `auth-config.json` are no longer used as active configuration and are left in place as a backup; they are not merged across profiles or deleted. Only one legacy profile is migrated automatically. In the packaged-style desktop launch, `<dataDir>` defaults to the Electron `userData` directory; the browser and single-service modes default to `~/.workloom`, and `WORKLOOM_DATA_DIR` overrides both. Browser IndexedDB (`workloom-preferences`) stores only UI preferences: language, theme, general font size, deep-thinking toggle, effort, and whether the API connector onboarding guide has been shown. **No business data is kept in localStorage or sessionStorage.**

### Security boundaries you should know

- Provider API keys and MCP environment variables/headers are stored as **plaintext in local JSON files**. Protect your OS account and data directory. They are masked in every API response and never returned to the browser.
- API connector credentials are stored **encrypted** (AES-256-GCM) in local JSON and never returned by the API. The encryption key is a file in the local workspace unless `LOOMWORK_CONNECTOR_SECRET_KEY` supplies it. A lost key makes those credentials unrecoverable.
- Connector base URLs accept http(s) only, reject embedded credentials, and block link-local and known cloud-metadata hosts. Redirects are disabled. Local and private-network hosts are allowed on purpose because connectors are meant to call local or internal APIs; only import API documents and endpoints you trust.
- MCP tools run with the user's local privileges. Only connect servers and commands you trust. Stdio children receive only the SDK's safe default environment plus the variables you configure; they do not inherit LoomWork's own process environment.
- The built-in MCP is fixed and cannot be modified or server-level auto-approved. Its per-tool approval settings are stored locally and apply to every local client; read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. Its file tools are confined to the local workspace sandbox and reject absolute paths, traversal, and symlinks; its HTTP tool blocks link-local/cloud-metadata hosts and does not follow redirects. Review which tools you have exempted, because those calls can read files or send network requests without a prompt.
- Sensitive built-in tool arguments (connector credentials, sensitive HTTP headers/query parameters/JSON fields) are replaced with `***` in approval views, tool timelines, and persisted conversation history; execution still uses the original arguments supplied by the model.
- External MCP tool approvals are mandatory by default; auto-approve is a per-server opt-in and is visibly highlighted in amber. Built-in MCP approvals are configured per tool (read-only tools default off; high-risk tools default on). API connector operations all start available; approval is controlled per operation (GET off by default, other methods on) and approval requirements cannot be changed through built-in MCP tools.
- Connector writes show a field-level approval preview, re-check the resource before writing, and read back the result. Fields that cannot be mapped to a readable response stay unverified and are not rollback-enabled. Failed write attempts are audited with an explicit unconfirmed outcome rather than being reported as successful.
- The internal tool-use policy is enforced by runtime controls (approval, timeouts, iteration limits, result truncation), not by prompt text alone. The client bundle is scanned in CI to ensure that policy text is absent.
- The local service applies Host allowlisting, Origin/`Sec-Fetch-Site` checks on mutations, a 1 MB JSON limit, no-store API responses, and a production CSP. There is no CORS opt-in.
- **There is no sign-in and no authorization boundary between local clients.** The login page, accounts, sessions, cookies, GitHub Device Flow, and user profiles have been removed. Anyone who can open the app, or reach the HTTP service, can use the configured models, tools, connectors, API keys, and built-in file workspace. Keep the service on loopback (`WORKLOOM_HOST=127.0.0.1`) and protect access to the operating-system account and data directory.
- The Electron renderer is sandboxed with context isolation and no Node integration. The preload exposes only frozen runtime metadata. The main process blocks cross-origin navigation and opens external links in the system browser; there is no arbitrary IPC or filesystem bridge.
- Do not expose the local service directly to the internet. Binding beyond loopback requires explicitly setting `WORKLOOM_ALLOW_REMOTE=true`; doing so without a separate trusted network boundary exposes full tool access to everyone who can reach the address. Review [SECURITY.md](./SECURITY.md).

## Quality and testing

```bash
npm run check          # typecheck → lint → format check → tests → web/server builds → Electron build → bundle verification
npm run dist:win       # Windows x64 NSIS installer + zip; unsigned by default
npm run dist:mac       # macOS x64 + arm64 dmg + zip; must run on macOS
npm run test:myblog    # optional live myBlog integration; requires myBlog on 127.0.0.1:3002
npm run test:ui        # headless Chrome browser smoke; requires a prior build
npm run test:electron  # real Electron smoke; requires desktop:build and a display
```

The default suite currently runs 18 test files and 88 tests: 87 pass and the optional live-myBlog fixture is skipped unless enabled (it passes separately when myBlog is running). The automated suite covers:

- Direct local workspace: removed auth endpoints return 404, providers and skills are shared across clients without cookies, no session or auth files are created, loopback is enforced unless remote access is explicitly enabled, and the most recently used legacy profile is migrated atomically while old data is kept
- Atomic JSON writes, corruption handling, and traversal guards
- OpenAI SSE parsing with fragmented chunks, reasoning, incremental tool calls, non-stream fallback, and reasoning-effort retry
- Model-stream idle timeout (`MODEL_TIMEOUT`) and local API request timeout (`REQUEST_TIMEOUT`), so a stalled upstream or local service ends in an error instead of an endless loading state
- Real stdio, Streamable HTTP, and SSE MCP servers, secret masking, environment isolation, preserved masked secrets on edit
- OpenAPI/Swagger import (JSON/YAML, `$ref` resolution, warnings for unsupported operations, verification-link planning) and a connector gateway with credential isolation, argument validation, approval binding, pre-write conflict detection, read-back verification, audit, rollback, rollback blockers, custom header/Bearer auth, and both HTTP error and HTTP 200 `success:false` handling
- AI API document inspection and generation: nested table previews for pasted documents, fenced model replies converted with the active provider/model without saving a connector, no tool definitions in the request, untrusted-source system instructions, Swagger 2.0 output with a jsonc fence, comments, and trailing commas, automatic continuation when `finish_reason=length`, one format-correction retry, invalid/empty reply errors, missing-model rejection, combined source-size limits, and a custom client timeout for long-running generation
- Connector capability policy: all operations enabled by default; GET approval off and other methods on; per-operation availability and approval switches; approval-gated GET execution; approval-free write execution when opted out; one-time legacy capability migration that preserves explicit read disables and non-default approval choices; built-in MCP tools reject attempts to change approval requirements
- Built-in MCP: fixed entry and immutability, per-tool default approval classes, saved overrides and reload persistence, read-only auto-execution, approval-required mutating execution, workspace file CRUD and path/symlink confinement, bounded HTTP requests with redirect/sensitive-field handling, connector create/update/toggle/list/change-history tools, skill CRUD/toggle tools, argument redaction in history, and denial
- A complete agent loop with approval, denial, auto-approve, skill loading, cancellation with partial persistence, error recovery, and internal-policy non-disclosure; plus long-running agent coverage for completing more than eight steps, automatically continuing replies cut off at `finish_reason: length`, preserving 20,000-character tool results, truncating results above the raised limit with an explicit total-length and retrieval notice, and saving partial content with `limitReached` at the 80-step limit
- Security-boundary unit coverage for trailing-dot metadata hostnames, link-local/cloud-metadata IP classification (including IPv4-mapped IPv6), DNS-answer inspection for aliases, and the trusted-origin clipboard permission policy
- i18n key/placeholder parity and a source scan for forbidden browser storage
- Appearance preference validation (font-size presets and custom bounds) plus browser smoke coverage for the sidebar Settings entry and divider, removal of the header language switcher, styled select controls, theme, language, font sizes, invalid custom input, and reload persistence
- Skill startup behavior: a fresh local workspace has an empty skill list, legacy built-in records are ignored, and agent tests create their own custom skill

`npm run test:ui` opens the built browser app directly with no login screen or account controls, then drives the model settings page (preset, connection test, save, masked/change/cancel saved-key states), the welcome capabilities and suggested prompts, the MCP settings page with the fixed built-in MCP card (no server-level controls; 17 per-tool approval switches with read-only/high-risk defaults, a persisted toggle, and restore) plus a real stdio server and tool, the automatic API connector guide (skip, reload, confirm it does not auto-open again, reopen from Guide, step through all four steps), then **Generate with AI** with two uploaded text files (plus an ignored image), pasted content, instructions, the active model display, review table assertions for nested fields/types/indentation, raw JSON, back-to-edit, and **Use this document**; it verifies the form stays empty until confirmation and is filled afterwards, opens the form **Table view**, cancels it to discard the generated document, and continues the original local-file import flow. A saved connector's **Table view** is also opened and checked for resolved types, descriptions, a missing-description dash, and nested body fields. For a saved connector it also asserts that all operations start available, GET operations default to no approval, non-GET operations default to approval, and that both availability and approval switches persist when toggled off and back on. Further coverage includes connection test, two connectors with tab-isolated cards and change audits, the skills settings page (empty for a fresh workspace), and the knowledge page, followed by the separate **Settings** row below Knowledge (position, icon and divider assertions; light/dark theme, CN/EN language, 20/18/24 px font sizes, invalid custom size handling). Each of the six settings entries is asserted to render as a `role=region` page in the right content area without a modal backdrop or dialog, with the active entry highlighted in the sidebar; direct page-to-page switching and a mobile settings page (drawer closes, header keeps the sidebar toggle) are also covered. It also covers reload persistence of theme and font size, a real approval dialog, live language switching from Settings, a fresh browser context without cookies that sees the same providers and conversations, and a mobile viewport, and asserts that the top bar contains no language dropdown, sign-in controls, or floating settings button. A second connector pass covers chat-driven approval with a before/after preview, verified write-back, the change audit filtered by the selected tab, and rollback from the UI. Set `CHROME_PATH` if Chrome is not in a standard location. It writes the English screenshots used in this README and a matching Chinese-language set (`*-zh.png`) used by [README.zh-CN.md](./README.zh-CN.md) into [`docs/assets`](./docs/assets).

`npm run test:myblog` runs the optional live connector test against a local myBlog backend (`127.0.0.1:3002`). It signs a short-lived token in memory from that backend's local `.env`, enables the imported read/update capabilities, reads a temporary draft article, updates its title through the Agent approval flow, verifies the real API response, rolls the title back, and removes the temporary row. The myBlog version used for verification currently fails its own `POST /api/blog/create` because `posts.postsId` has no default/auto-increment; the test fixture therefore inserts its own uniquely identified draft row directly and deletes exactly that row. No myBlog source, schema, or existing article is changed. The live test is skipped in `npm test` unless `LOOMWORK_MYBLOG_LIVE=1`.

`npm run test:electron` launches the built Electron app through Playwright, verifies that the embedded loopback service responds, the preload bridge is present, and the desktop window opens directly into the chat shell without sign-in controls. It writes the English `docs/assets/desktop-chat.png` and the Chinese `docs/assets/desktop-chat-zh.png` captures. On headless Linux run it under `xvfb-run`. Unit, integration, browser, and Electron tests never contact external model providers or third-party MCP servers.

## Internationalization

The interface ships complete `zh-CN` and `en-US` dictionaries in [`src/client/locales`](./src/client/locales). All static UI text, buttons, empty states, errors, warnings, and ARIA labels are localized. API errors carry stable codes and are translated by the client. Open the **Settings** row below Knowledge and switch CN/EN on the **Display & general** page; changes take effect immediately and persist in IndexedDB. The top-bar language switcher has been removed. Skills are created or imported by the user; no built-in templates are seeded.

When contributing copy: update both dictionaries, keep interpolation placeholders identical, and run `npm test`.

## Documentation

The detailed design documents are currently written in Simplified Chinese. An [English project overview](./docs/en/OVERVIEW.md) summarizes the architecture, security model, API, and workbench plan; full English translations of the detailed documents are welcome.

| Document | Contents |
| --- | --- |
| [English overview](./docs/en/OVERVIEW.md) | English summary of architecture, local workspace, persistence, MCP behavior, API, i18n, and workbench plan |
| [Product specification](./docs/zh-CN/01-product-spec.md) | Scope, requirement IDs, acceptance criteria, explicit non-goals |
| [Engineering standards](./docs/zh-CN/02-engineering-standards.md) | Architecture, data and API contracts, security rules, testing, release process |
| [AI workbench plan](./docs/zh-CN/03-ai-workbench-plan.md) | Executable plan for turning the agent into a governed enterprise workbench |
| [Acceptance report](./docs/zh-CN/04-acceptance-report.md) | Verification evidence and requirement-to-test mapping |
| [API middle-platform automation](./docs/zh-CN/05-api-middle-platform-automation-plan.md) ([PDF](./docs/exports/LoomWork-企业中台API自动化方案-v0.3-20261229.pdf)) | Design and appendix for a generic multi-platform connector factory and zero-modification sidecar onboarding. The first local vertical slice (OpenAPI/Swagger import, encrypted credentials, read tools, approval-gated writes with preview, read-back verification, audit, and limited-time rollback) is now implemented; protocol adapters, policy packs, enterprise gateway features, and the broader roadmap remain design. The PDF is the v0.3 design snapshot; Appendix B's implementation record is in the Markdown only |
| [Architecture decisions](./docs/adr) | Local-first web architecture (partially superseded), persistence, hidden prompt policy, Electron desktop shell; superseded GitHub sign-in ADRs remain as history |
| [Changelog](./CHANGELOG.md) / [Roadmap](./ROADMAP.md) | Release history and next milestones |

## Status and roadmap

v0.1.0 is a foundation release. The initial local Web baseline has since been extended with an Electron desktop shell and a dark, reference-aligned interaction: top bar, conversation sidebar, and settings that now open as pages in the right content area for Models, MCP servers, Skills, API connectors, Knowledge, and Display & general. The app now opens directly into one local workspace with no login or per-user isolation. Configuration is no longer hosted in modals; approvals and delete/rollback confirmations remain dialogs. The knowledge base is intentionally an **in-development entry**, not a hidden uploader or a toy demo. The AI workbench plan explains how a governed action layer, policy engine, approvals, audit, and persistent memory build on this base. The API middle-platform proposal is a broader direction; its first local connector slice is now implemented (see section 3), while protocol adapters, domain capability packs, enterprise policy/RBAC, and the team gateway remain future work. The implementation is API-document-driven rather than hard-coded to myBlog or product operations.

Next milestones:

1. Knowledge base with local capture, retrieval, citations, and opt-in persistent memory.
2. Distribution: code signing/notarization and auto-update for the Windows and macOS packages (unsigned `dist:win` / `dist:mac` packaging is available now), plus optional OS keychain integration for local secrets.
3. Enterprise workbench pilot: SSO, task-oriented connectors, dry-run, approval binding, idempotent writes, audit, and evaluation gates.
4. Connector v2: multipart/asset uploads, OAuth or token-broker authentication, richer OpenAPI features, configurable verification mappings, idempotency keys, and policy packs.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md). Security issues should follow [SECURITY.md](./SECURITY.md) and must not be filed as public issues with exploit details.

## License

[Apache License 2.0](./LICENSE). You may use, modify, and distribute LoomWork for personal or commercial purposes, subject to the license terms.

## Acknowledgements

LoomWork's feature scope, local-first approach, and desktop interaction are inspired by [`qqqsdx/chat-desktop`](https://gitee.com/qqqsdx/chat-desktop) (AGPL-3.0). LoomWork is an independent implementation: no source code, interface copy, skill text, or prompt text from that project is copied. The reference project uses a self-hosted phone login; LoomWork deliberately uses a direct local workspace with no sign-in. LoomWork's desktop shell starts an embedded local service and intentionally narrows the MCP prompt feature to an internal server-side policy. The interaction alignment covers the shell, sidebar, welcome area, composer, and settings area; per a later user request, the six sidebar configuration entries now render as pages in the right content area while approvals and confirmations remain dialogs; attachments, voice, recruitment/resume features, and built-in MCP servers from the reference project are not included.
