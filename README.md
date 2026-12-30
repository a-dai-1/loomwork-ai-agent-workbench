# LoomWork

**A local-first, open-source AI workbench for the desktop.** Bring your own model, connect MCP tools, turn existing HTTP APIs into approval-gated Agent tools, load reusable skills, and keep your data on your own machine. LoomWork runs as an Electron + React + TypeScript desktop app with an embedded loopback service; a browser mode is also available.

[简体中文](./README.zh-CN.md) · [English project overview](./docs/en/OVERVIEW.md) · [Product specification](./docs/zh-CN/01-product-spec.md) · [Engineering standards](./docs/zh-CN/02-engineering-standards.md) · [AI workbench plan](./docs/zh-CN/03-ai-workbench-plan.md)

![LoomWork desktop window](./docs/assets/desktop-chat.png)

## Why LoomWork

Most AI chat clients stop at conversation. Real work needs tools, permissions, memory, and an honest boundary around what the agent can do. LoomWork is an opinionated starting point for that boundary:

- **Local-first by default.** Chats, provider keys, MCP configuration, and skills live in local JSON files scoped by user. UI preferences live in IndexedDB. There is no database, no telemetry, and no mandatory cloud backend.
- **A real identity boundary.** Sign in with GitHub OAuth Device Flow or Chrome / Google OAuth. Public clients use PKCE, Google tokens are never persisted, and local data is keyed by the immutable GitHub numeric ID or Google `sub` rather than a renameable username/email.
- **Tools require permission.** External MCP tools wait for explicit approval unless the user opts in to auto-approve for that server. API connector writes always require approval. Built-in MCP tools have per-tool approval settings: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. Denials are fed back to the model honestly.
- **Existing APIs become tools, without changing them.** Import an OpenAPI or Swagger document as a connector. Reads can be enabled for the Agent; writes stay disabled until you opt in, then require an approval showing the before/after fields, are checked against the current resource, read back for verification, and keep an auditable, limited-time rollback path.
- **Open from the core.** Apache-2.0 licensed, fully typed, bilingual, tested, and documented.

## Features

| Area | v0.1 status | What it does |
| --- | --- | --- |
| GitHub identity | Shipped | OAuth 2.0 Device Flow, `read:user` scope only, HttpOnly session cookie, token hashes at rest, no GitHub access token persisted |
| Chrome / Google sign-in | Shipped (configuration required) | The login page always shows **Continue with Chrome** (disabled with a hint to set `GOOGLE_CLIENT_ID` until configured): Google OAuth 2.0 Authorization Code + PKCE, Google consent in system Chrome, loopback callback on `127.0.0.1`, and polling from the original LoomWork page; data is scoped by Google `sub`; access tokens are never persisted |
| Local preview mode | Shipped (opt-in) | Two isolated local profiles for evaluation and UI testing; never enabled unless `WORKLOOM_AUTH_MODE=demo` |
| Model settings | Shipped | DeepSeek / OpenAI / Ollama / OpenRouter presets, base URL, write-only API key, model list, default model, connection test, streaming chat, reasoning-effort fallback. The settings page edits the active configuration in the right content area; the multi-provider API and storage format are retained |
| External MCP servers | Shipped | stdio, Streamable HTTP, SSE; tool discovery, connection status, reconnect, masked secrets, live tool invocation |
| Built-in MCP | Shipped | A fixed local **LoomWork Built-in MCP** entry that cannot be edited, disabled, deleted, or server-level auto-approved. Its 17 tools have per-user approval settings: read-only tools default to no approval; writes, deletions, network requests, and other changes default to approval. Tools cover per-user workspace files, bounded HTTP requests, API connector management, and skill management. Credential-like arguments and sensitive HTTP headers/query/JSON fields are redacted from approval views and chat history |
| Tool approvals | Shipped | Action-time approval modal, deny-and-resume, opt-in per-server auto-approve for external MCP servers, per-tool approval toggles for built-in MCP, always-approval for connector writes, single-use approvals |
| API connectors | Shipped (v1) | Import OpenAPI 3.x or Swagger 2.0 JSON/YAML, test a connection, and expose its operations as Agent tools. Each connector appears in its own tab, with its card and change audit filtered to that connector. A four-step in-app guide opens automatically only once (on the first empty-list visit) and can be reopened from the page. Read operations start enabled; write operations start disabled. Credentials are encrypted at rest and never returned. Each approved write shows a field-level preview, re-checks state immediately before committing, reads back for verification, records an audit entry, and can be rolled back within 24 hours when the change is fully mapped and the connector has not changed. Supported request bodies are JSON; authentication is none, Bearer, or a custom header |
| Tool-use policy | Shipped, internal | Applied inside the local service only for MCP, built-in MCP, or connector tools; no UI or API exposes it, and it is never written to conversations |
| Skills | Shipped | Create, edit, toggle, delete, import/export `SKILL.md`; catalog injection plus on-demand `load_skill`; no built-in skill templates are seeded |
| Knowledge base | Entry only | Reserved entry and API status marked **in development**; no fake upload/search capability |
| Chat | Shipped | Desktop-style shell: 44px top bar, 280px conversation sidebar, welcome suggestions, model selector, deep-thinking toolbar, streaming text and thinking, tool timeline, approvals, stop generation with partial-result persistence; new/switch/delete conversations in the UI (rename remains available through the API) |
| Internationalization | Shipped | Complete Simplified Chinese and English UI, localized errors and dates, persisted language choice |
| Appearance & general settings | Shipped | A distinct **Settings** row at the bottom of the signed-in sidebar (below a divider under Knowledge, with icon and label) opens a settings page in the right content area for light/dark theme (dark default), CN/EN language, and general font size presets 12/14/16/20/24 px plus a custom whole-number size from 10 to 32 px; the header language switcher has been removed and language is chosen here; changes apply instantly and persist in IndexedDB |
| Persistence | Shipped | Per-user local JSON with atomic writes; IndexedDB for UI preferences only; JSON and IndexedDB are the only stores |
| Desktop shell | Shipped | Electron 45 desktop window that starts the same local service on a random loopback port; sandboxed renderer, minimal preload bridge, external links open in the system browser; browser mode kept |

![LoomWork chat with an MCP tool approval](./docs/assets/chat-approval.png)

More screenshots: [Electron login window](./docs/assets/desktop-login.png) · [Electron chat shell](./docs/assets/desktop-chat.png) · [Electron Device Flow login (fake upstream)](./docs/assets/desktop-github-login-device.png) · [Electron Chrome sign-in entry (fake upstream)](./docs/assets/desktop-google-login.png) · [login](./docs/assets/login.png) · [GitHub Device Flow login (fake upstream)](./docs/assets/github-login-device.png) · [Chrome sign-in setup hint when Google is unconfigured](./docs/assets/login-chrome-unconfigured.png) · [Chrome / Google sign-in entry](./docs/assets/google-login.png) · [Google callback success page](./docs/assets/google-login-success.png) · [Google sign-in timeout hint](./docs/assets/google-login-timeout.png) · [welcome](./docs/assets/chat-welcome.png) · [model settings page](./docs/assets/model-settings.png) · [MCP servers page with built-in MCP](./docs/assets/mcp-settings.png) · [built-in MCP per-tool approvals](./docs/assets/mcp-builtin-settings.png) · [API connector tabs](./docs/assets/connector-tabs.png) · [API connectors page](./docs/assets/connector-settings.png) · [API connector guide](./docs/assets/connector-guide.png) · [guide step 4](./docs/assets/connector-guide-rollback.png) · [connector import form](./docs/assets/connector-form.png) · [connector write approval preview](./docs/assets/chat-connector-approval.png) · [connector change audit](./docs/assets/connector-change.png) · [rolled-back connector change](./docs/assets/connector-rolled-back.png) · [skills page](./docs/assets/skill-settings.png) · [knowledge base page](./docs/assets/kb-settings.png) · [appearance settings page (dark)](./docs/assets/appearance-settings.png) · [appearance settings page (light)](./docs/assets/appearance-settings-light.png) · [settings page on mobile](./docs/assets/settings-mobile.png) · [light theme](./docs/assets/chat-light.png) · [light theme at 24 px](./docs/assets/chat-light-24.png) · [light theme with conversation](./docs/assets/chat-light-messages.png) · [answer and tool timeline](./docs/assets/chat.png) · [Chinese UI](./docs/assets/chat-zh.png) · [mobile](./docs/assets/chat-mobile.png)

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

### 2. Try the desktop app without configuring GitHub

Local preview mode is deliberately explicit and isolated. Start the Electron development window:

```bash
npm run dev:demo
```

This builds the Electron main/preload bundles, starts the API on `http://127.0.0.1:8787` and Vite on `http://localhost:5173`, then opens the Electron window loading the Vite renderer. Data is stored in `.data/demo`, and two local profiles are available (`Alex Chen`, `Maya Lin`). Open **Models** at the bottom of the sidebar to configure any OpenAI-compatible endpoint; it opens as a page in the right content area and the connection test exercises the real `/chat/completions` endpoint you configured. The separate **Settings** row below the Knowledge divider opens the **Display & general** page, where you can switch themes, choose CN/EN, and set the general font size.

To run the built desktop app:

```bash
npm run desktop:build
npm run desktop:start:demo
```

The production desktop entry point starts the embedded local service on a random loopback port and loads the built renderer. Data goes to `.data/desktop-demo` in this demo script (the normal desktop default is the Electron user data directory).

The browser mode is still available:

```bash
npm run dev:web:demo      # Vite + API, open http://localhost:5173
npm run build && npm run start:demo   # built single service, open http://127.0.0.1:8787
```

> **Never enable demo mode on an untrusted or public network.** It is an evaluation convenience, not an authentication mechanism.

### 3. Enable GitHub sign-in

Choose the in-app setup form (recommended for local desktop use) or environment configuration (useful for deployment automation).

**Option A — configure on the login page**

1. Create a GitHub OAuth App under **Settings → Developer settings → OAuth Apps** and enable **Device Flow**. LoomWork uses only the public **Client ID**; no Client Secret or callback redirect is needed.
2. Start LoomWork normally (not preview/demo mode) without a non-empty `GITHUB_CLIENT_ID`.
3. On the login page, paste the Client ID into **GitHub Client ID** and choose **Save and enable GitHub sign-in**. The value is validated, written atomically to `<dataDir>/auth-config.json`, and applied immediately; no restart is required. The form is shown in [github-setup.png](./docs/assets/github-setup.png).

**Option B — configure with environment variables**

Create the OAuth App as described above (or use an existing one) and enable **Device Flow**. Then:

1. Create your local environment file from the template:

   ```bash
   cp .env.example .env
   ```

2. Copy the public **Client ID** from the OAuth App into `.env`:

   ```bash
   GITHUB_CLIENT_ID=your_public_client_id
   ```

3. Start normally:

   ```bash
   npm run dev                                  # Electron window + Vite + API
   # or build the desktop app:
   npm run desktop:build && npm run desktop:start
   # or run the browser workbench:
   npm run build && npm start
   ```

The app requests only the `read:user` scope. The GitHub access token is used once to read the public profile and is never returned to the browser, written to disk, or kept after sign-in. In the desktop app, the Device Flow verification link opens in your system browser. A non-empty `GITHUB_CLIENT_ID` in the environment or `.env` takes precedence over the page-saved value. The saved Client ID is public and stored in `<dataDir>/auth-config.json`; that file contains no client secret or access token. To change a page-saved ID later, edit or remove `auth-config.json` — the setup form is offered only while no Client ID is configured. The Device Flow protocol, first-run form, file persistence, and local session handling are covered against a local fake GitHub upstream; **real GitHub authorization requires your own public Client ID** — no Client ID or secret is shipped in the repository. See [`.env.example`](./.env.example) for every option.

### 4. Enable Chrome / Google sign-in (optional)

The login page always shows **Continue with Chrome** alongside GitHub sign-in. Until Google OAuth is configured the button is disabled and a hint below it explains how to set `GOOGLE_CLIENT_ID` (Desktop app) in `.env`; once configured the button becomes active:

1. In [Google Cloud Console](https://console.cloud.google.com/), configure the **APIs & Services → OAuth consent screen** (External or Internal as appropriate) and add the `openid`, `email`, and `profile` scopes.
2. Under **Credentials → Create credentials → OAuth client ID**, choose **Desktop app** as the application type.
3. Add the credentials to `.env`:

   ```bash
   GOOGLE_CLIENT_ID=your_desktop_client_id
   # Google Desktop app clients may require the accompanying client secret at
   # token exchange. If prompted, put it in the local .env as well:
   # GOOGLE_CLIENT_SECRET=your_desktop_client_secret
   ```

4. Restart LoomWork and choose **Continue with Chrome**. The desktop app prefers your installed Google Chrome for the Google authorization page; after consent, Chrome returns to the local loopback callback and the LoomWork page signs in automatically. If Chrome is not found, the default browser is used. Set `LOOMWORK_CHROME_PATH` to point at a specific Chrome executable. Browser mode opens a new tab in the current browser.
5. The login page waits up to 120 seconds for browser authorization by default. If the page cannot be opened in Chrome or authorization never completes, it stops waiting, closes the waiting panel, restores the sign-in buttons, and shows a network/VPN/proxy timeout hint. Adjust the limit with `GOOGLE_LOGIN_WAIT_TIMEOUT_MS` (1000–900000 milliseconds).

Google sign-in uses OAuth 2.0 Authorization Code + PKCE (S256) with the loopback callback `http://127.0.0.1:<local-port>/api/auth/google/callback`; a Desktop app client needs no external redirect domain. The callback page only reports the result and never receives or stores the Google access token. The token stays in memory for one userinfo lookup (`sub`, email, name, profile picture) and is then dropped. LoomWork sets its own HttpOnly/SameSite=Lax session cookie in the polling response from the original page, and stores user data under `google-<sub>` keyed by the immutable Google subject. **Real Google sign-in needs your own OAuth Client ID**; no Google credentials are shipped. Google's consent screen, project quotas, and account security remain managed by Google. When Google is unconfigured, the disabled Chrome button's hint explains how to create a Desktop app client ID and links directly to the Google Cloud Console credentials page.

### 5. Turn an existing API into Agent tools

The first time the connector list is empty, a four-step guide opens automatically. LoomWork remembers locally that it was shown, so it does not open automatically again; reopen it at any time with **Guide**. The guide explains the API document, connecting and testing, using operations in chat, and verification/rollback. Choose **Start adding a connector** at the end to go straight to the form. Screenshots: [guide step 1](./docs/assets/connector-guide.png), [guide step 4](./docs/assets/connector-guide-rollback.png).

1. Open **API connectors** in the signed-in sidebar footer and choose **Add connector**.
2. Enter the base URL, pick authentication (**none**, **Bearer token**, or a **custom header**), enter a credential, and paste or load an OpenAPI 3.x / Swagger 2.0 document in JSON or YAML. The importer reports skipped operations as warnings rather than silently dropping them.
3. Save and press **Test**. The connection test calls a read-only operation that requires no inputs.
4. Each connector has its own tab. Read capabilities are exposed to the Agent by default; write capabilities stay hidden until you enable each one in that connector's card. The card and **Change audit** shown below it belong only to the selected tab.
5. Ask the Agent to perform an operation. A write opens an approval dialog with the HTTP method/path, before/after fields, the read-back capability, and rollback availability. After approval LoomWork re-reads the resource, submits the write, reads it back, and records verification in that connector's **Change audit**. **Roll back** writes the recorded previous values back in the same way and verifies the result.

**v1 scope and honest limits**

- Supported documents: OpenAPI 3.x and Swagger 2.0, JSON or YAML. Supported requests: HTTP with JSON object bodies (top-level fields become tool arguments), primitive path/query/header parameters, and `none`, Bearer, or custom-header authentication. Response verification understands a resource object at `data` or at the response root.
- Not included: multipart/file uploads, OAuth flows or external token brokers, GraphQL/SOAP/gRPC, domain-specific orchestration, RBAC/policy packs, shared enterprise credentials, or a team gateway. Cookie/formData parameters, non-JSON bodies, composed `oneOf`/`anyOf` request bodies, and GET/HEAD operations with bodies are skipped with import warnings.
- Verification is linked automatically: for a non-DELETE write the importer looks for a read-only operation whose required inputs are a subset of the write's required inputs, preferring the closest path. Renamed or transformed response fields, fields missing from the read-back object, or an unlinked read keep the write **unverified**. Those cases do not offer rollback.
- Rollback is offered only when every changed field has a comparable previous value, the connector and relevant capabilities are still enabled and unchanged, read-back verification succeeded, and the 24-hour window has not expired. The rollback re-checks the current values before writing and verifies the restored state. Failures are recorded as failed changes, not silently retried.
- Connector credentials are encrypted at rest with AES-256-GCM and are never returned to the UI or HTTP API. Set `LOOMWORK_CONNECTOR_SECRET_KEY` to supply a stable 32-byte key; otherwise LoomWork creates a per-user key file in the local data directory.
- Deleting a connector or changing its endpoint/auth/capability shape makes older changes non-rollbackable. Audit records for a deleted connector remain under its archived **Deleted** tab, with rollback disabled. Pending approvals are bound to the prepared arguments and connector configuration and are rejected if either changes.

### 6. Package Windows and macOS builds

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

The first build downloads the Electron runtime and NSIS/winCodeSign tooling. If GitHub release downloads are slow or blocked, set `ELECTRON_MIRROR` (for example `https://npmmirror.com/mirrors/electron/`) and `ELECTRON_BUILDER_BINARIES_MIRROR` (for example `https://npmmirror.com/mirrors/electron-builder-binaries/`), then rerun the command. These are optional third-party download sources; use a source you trust.

Artifacts are **unsigned** by default. Windows SmartScreen may warn, and macOS Gatekeeper requires a Developer ID signature and notarization before regular distribution. Supply your own credentials through electron-builder's standard environment variables: `CSC_LINK` and `CSC_KEY_PASSWORD` for a Windows `.pfx` or macOS `Developer ID Application` certificate, plus Apple notarization credentials such as `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` (or App Store Connect API key variables) when releasing. Certificates, credentials, signing scripts, and publishing tokens are not included in the repository.

Configuration is not baked into the installer. GitHub's public Client ID can be entered on the login page and is saved to `<dataDir>/auth-config.json` in the installed app's data directory (no restart needed). The desktop main process also reads process environment variables and a `.env` file from its working directory; for an installed build, set optional Google credentials as system/user environment variables (or launch it from a folder containing `.env`). A non-empty `GITHUB_CLIENT_ID` environment variable takes precedence over the saved value. For a local demo of a packaged build, set `WORKLOOM_AUTH_MODE=demo` (and optionally `WORKLOOM_DATA_DIR`). Never place real credentials in the repository, installer, or a shared build.

### If startup fails

- The desktop launcher and Electron smoke tests use the Electron binary from `node_modules` unless `LOOMWORK_ELECTRON_PATH` is set. If Electron exits immediately with no output, run `node scripts/run-electron.mjs --version`; it should print the Electron version. If it does not, point the launcher at a trusted Electron 45 executable in `.env`:

  ```bash
  LOOMWORK_ELECTRON_PATH=C:/path/to/electron.exe
  ```

  The launcher and all Electron smoke tests read this value from the environment or `.env`. A copy of the project's Electron runtime placed outside a restricted workspace is one option. On Windows, keep the runtime under an ASCII-only path: Electron may exit immediately when the checkout path contains non-ASCII characters.
- Development modes and the single-service browser mode bind the local API to port `8787`; Vite uses `5173`. An address-in-use error usually means an older LoomWork server is still running. Stop it before retrying or set another `WORKLOOM_PORT`. The built desktop commands (`desktop:start`, `desktop:start:demo`) do not use port 8787 because their embedded service picks a free loopback port.
- If the UI stays on a loading state: ordinary local requests time out after 60 seconds with a localized timeout error, and a model stream that sends nothing for 60 seconds stops waiting with a localized model-timeout error. If GitHub sign-in reports that GitHub cannot be reached after about 15 seconds, this machine cannot connect to `github.com:443`; check your network, VPN, or proxy (the embedded desktop service does not automatically inherit a browser-only proxy).
- On headless Linux, run Electron under `xvfb-run`.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORKLOOM_HOST` | `127.0.0.1` | Local listen address for the browser/single-service mode. The desktop shell always binds a random loopback port. |
| `WORKLOOM_PORT` | `8787` | Local service port for the browser/single-service mode; the desktop shell picks a free loopback port |
| `WORKLOOM_DATA_DIR` | Electron user data directory (desktop) / `~/.workloom` (web) | Persistent JSON data directory. Relative paths resolve from the process working directory |
| `GITHUB_CLIENT_ID` | unset | Public GitHub OAuth App Client ID (Device Flow enabled). A non-empty value takes precedence over the login-page setup saved in `auth-config.json` |
| `GOOGLE_CLIENT_ID` | unset | Public Google OAuth Desktop app Client ID; enables Chrome / Google sign-in on the login page |
| `GOOGLE_CLIENT_SECRET` | unset | Optional client secret for Google Desktop app token exchange; read only from local env/.env, never returned to the browser or stored in user data |
| `WORKLOOM_AUTH_MODE` | `github` | Set to `demo` only for local preview |
| `WORKLOOM_COOKIE_SECURE` | `false` | Set to `true` when serving over HTTPS |
| `WORKLOOM_APP_ORIGIN` | request host | Exact origin allowed for state-changing requests |
| `WORKLOOM_ALLOWED_HOSTS` | loopback only | Extra allowed Host header names |
| `LOOMWORK_ELECTRON_PATH` | electron package binary | Optional absolute path to an Electron 45 executable for the desktop launcher and Electron smoke tests; read from the environment or `.env` |
| `LOOMWORK_CHROME_PATH` | standard Chrome install paths | Optional absolute path to Chrome for desktop Google sign-in; falls back to the default browser if not found |
| `GOOGLE_LOGIN_WAIT_TIMEOUT_MS` | `120000` | Maximum wait for browser authorization (1000–900000 ms); on timeout the waiting panel closes and a network/proxy hint is shown |
| `LOOMWORK_CONNECTOR_SECRET_KEY` | per-user generated key file | Optional 32-byte base64 or 64-character hex key used to encrypt API connector credentials at rest. Losing the key makes stored connector credentials unrecoverable |

Advanced/test overrides for Google sign-in: `GOOGLE_AUTH_BASE` (default `https://accounts.google.com`), `GOOGLE_TOKEN_BASE` (default `https://oauth2.googleapis.com`), and `GOOGLE_USERINFO_BASE` (default `https://openidconnect.googleapis.com`). Use the official HTTPS endpoints in production.

## How it works

```text
Electron main process
   ├─ starts the embedded Express service on 127.0.0.1:<random port>
   └─ BrowserWindow (contextIsolation + sandbox, minimal preload)
         │  same-origin /api, HttpOnly cookie, NDJSON chat events
         ▼
React SPA (Vite build; Vite dev server in development)
   ▼
Embedded local Node service (Express, loopback only)
   ├─ GitHub Device Flow + local sessions
   ├─ Provider store + streaming OpenAI-compatible client
   ├─ MCP manager (official @modelcontextprotocol/sdk)
   ├─ Built-in in-process MCP: workspace files, HTTP requests, API connector and skill management tools
   ├─ API connector gateway: OpenAPI import, encrypted credentials, read/write tools, read-back verification, rollback audit
   ├─ Agent runtime: skills, tool loop, approvals, cancellation
   └─ Per-user JSON stores: users/gh-<id>/
   ▼
Model APIs · GitHub · user-configured MCP servers · API connectors
```

The same service and SPA also run in a normal browser without Electron (`npm run dev:web`, `npm start`); only the shell differs.

### Built-in local MCP

The **MCP servers** page always shows a fixed **LoomWork Built-in MCP** card above your external servers. It cannot be edited, enabled/disabled, reconnected, or deleted, and it has no server-level auto-approve switch. Its 17 localized tools each have an approval switch: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. The choices are saved for the current account and apply to later Agent runs. The card also shows the per-user workspace folder.

- **Workspace files** — `files_list`, `files_read`, `files_write`, `files_delete`. Files live under `<dataDir>/users/<storageKey>/workspace/`; the exact path is shown in the built-in MCP card. Only relative paths inside that folder are accepted. Absolute paths, traversal outside the folder, and symlinks are rejected. Reads and writes are UTF-8 text with bounded sizes; reads support character offsets for paging. Missing parent folders are created by `files_write`; non-empty folders require `recursive=true` to delete.
- **HTTP requests** — `http_request` sends GET/POST/PUT/PATCH/DELETE/HEAD with optional headers, raw body or JSON object body, and a bounded timeout. Only http(s) URLs without embedded credentials are accepted; link-local and known cloud-metadata hosts are blocked. Redirects are **not** followed: a 3xx response is returned with its `Location` header so a new approved call can be made. Responses are size-limited and truncated with metadata when large. Sensitive headers, query values, and JSON fields are masked in approval views and chat history, while execution uses the real arguments.
- All outbound targets for built-in HTTP requests and connectors are validated twice: the hostname is canonicalized (including trailing-dot FQDNs) and every DNS-resolved address is checked against link-local and known cloud-metadata ranges, including IPv4-mapped IPv6 forms. Redirects remain disabled.
- **API connector management** — `connectors_list` (connectors and compact capability metadata), `connectors_changes` (change history, optionally by connector), `connectors_create`, `connectors_update`, `connectors_set_enabled`, and `connectors_set_capability_enabled`. Create/update accept the API document inline (`specText`) or as a workspace-relative file (`specPath`); bearer/header credentials can be supplied through the tool and are redacted from approval views and chat history. Creating or updating connectors uses the same validation, encryption, and rollback-safety rules as the UI. Connector deletion, connection testing, and rollback remain UI-only in this version.
- **Skill management** — `skills_list`, `skills_get`, `skills_create`, `skills_update`, `skills_set_enabled`, and `skills_delete`. The list omits full instruction bodies; `skills_get` returns one skill including its content.

The built-in server is in-process and its definition is not stored as an external server. Only per-user built-in tool approval overrides are stored in `mcp-servers.json` alongside external server records. `GET /api/mcp` returns external servers in `servers` and the immutable built-in entry separately in `builtin`; `PATCH /api/mcp/builtin/tools/:toolName` updates one tool's `requiresApproval` choice.

### Local data layout

```text
<dataDir>/
├── meta.json
├── users.json
├── sessions.json                  # SHA-256 token hashes only
├── auth-config.json               # page-configured public GitHub Client ID (no secrets)
└── users/
    └── gh-<githubId>/
        ├── providers.json         # includes local API keys
        ├── mcp-servers.json       # external servers; built-in tool approval overrides
        ├── skills.json
        ├── connectors.json        # encrypted credentials and imported capabilities
        ├── connector-changes.json # write audit, verification and rollback data
        ├── connector-secrets.key  # per-user key when the env override is unset
        ├── workspace/             # built-in MCP file tools (sandboxed per user)
        └── chat/
            ├── conversations.json
            └── messages/<id>.json
```

In the packaged-style desktop launch, `<dataDir>` defaults to the Electron `userData` directory; the browser and single-service modes default to `~/.workloom`, and `WORKLOOM_DATA_DIR` overrides both. Browser IndexedDB (`workloom-preferences`) stores only UI preferences: language, theme, general font size, deep-thinking toggle, effort, and whether the API connector onboarding guide has been shown. **No business data is kept in localStorage or sessionStorage.**

### Security boundaries you should know

- Provider API keys and MCP environment variables/headers are stored as **plaintext in local JSON files**. Protect your OS account and data directory. They are masked in every API response and never returned to the browser.
- API connector credentials are stored **encrypted** (AES-256-GCM) in local JSON and never returned by the API. The encryption key is a per-user file in the data directory unless `LOOMWORK_CONNECTOR_SECRET_KEY` supplies it. A lost key makes those credentials unrecoverable.
- Connector base URLs accept http(s) only, reject embedded credentials, and block link-local and known cloud-metadata hosts. Redirects are disabled. Local and private-network hosts are allowed on purpose because connectors are meant to call local or internal APIs; only import API documents and endpoints you trust.
- MCP tools run with the user's local privileges. Only connect servers and commands you trust. Stdio children receive only the SDK's safe default environment plus the variables you configure; they do not inherit LoomWork's own process environment.
- The built-in MCP is fixed and cannot be modified or server-level auto-approved. Its per-tool approval settings are saved per user; read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. Its file tools are confined to the per-user workspace and reject absolute paths, traversal, and symlinks; its HTTP tool blocks link-local/cloud-metadata hosts and does not follow redirects. Review which tools you have exempted, because those calls can read files or send network requests without a prompt.
- Sensitive built-in tool arguments (connector credentials, sensitive HTTP headers/query parameters/JSON fields) are replaced with `***` in approval views, tool timelines, and persisted conversation history; execution still uses the original arguments supplied by the model.
- External MCP tool approvals are mandatory by default; auto-approve is a per-server opt-in and is visibly highlighted in amber. Built-in MCP approvals are configured per tool (read-only tools default off; high-risk tools default on). API connector writes always require approval in this version and have no auto-approve path.
- Connector writes show a field-level approval preview, re-check the resource before writing, and read back the result. Fields that cannot be mapped to a readable response stay unverified and are not rollback-enabled. Failed write attempts are audited with an explicit unconfirmed outcome rather than being reported as successful.
- The internal tool-use policy is enforced by runtime controls (approval, timeouts, iteration limits, result truncation), not by prompt text alone. The client bundle is scanned in CI to ensure that policy text is absent.
- The local service applies Host allowlisting, Origin/`Sec-Fetch-Site` checks on mutations, a 1 MB JSON limit, HttpOnly/SameSite cookies, no-store API responses, and a production CSP. There is no CORS opt-in.
- The login page can save a public GitHub Client ID only while GitHub is unconfigured. The value is validated and written atomically to `auth-config.json`; a non-empty environment value takes precedence, and no client secret or access token is accepted or stored.
- The Electron renderer is sandboxed with context isolation and no Node integration. The preload exposes only frozen runtime metadata. The main process blocks cross-origin navigation and opens external links in the system browser (Google authorization URLs prefer installed Chrome, falling back to the default browser); there is no arbitrary IPC or filesystem bridge.
- Do not expose the local service directly to the internet. For team deployment, terminate TLS at a trusted reverse proxy, set `WORKLOOM_COOKIE_SECURE=true`, and review [SECURITY.md](./SECURITY.md).

## Quality and testing

```bash
npm run check          # typecheck → lint → format check → tests → web/server builds → Electron build → bundle verification
npm run dist:win       # Windows x64 NSIS installer + zip; unsigned by default
npm run dist:mac       # macOS x64 + arm64 dmg + zip; must run on macOS
npm run test:myblog    # optional live myBlog integration; requires myBlog on 127.0.0.1:3002
npm run test:ui        # headless Chrome browser smoke; requires a prior build
npm run test:github-ui # GitHub Device Flow login UI smoke against a local fake upstream; requires a prior build
npm run test:google-ui # Chrome / Google login UI smoke against a local fake Google upstream; requires a prior build
npm run test:electron  # real Electron smoke; requires desktop:build and a display
npm run test:electron:github # Electron Device Flow login smoke against a local fake upstream; requires desktop:build and a display
npm run test:electron:google # Electron Chrome / Google login smoke against a local fake upstream; requires desktop:build and a display
```

The default suite currently runs 19 test files and 85 tests: 84 pass and the optional live-myBlog fixture is skipped unless enabled (it passes separately when myBlog is running). The automated suite covers:

- GitHub Device Flow against a local fake upstream, pending polls, HttpOnly cookies, logout, and no token persistence
- GitHub login-page setup: Client ID validation, atomic persistence in `auth-config.json`, environment-variable precedence, immediate Device Flow enablement, repeat-setup blocking, preview-mode refusal, and corrupt-file fallback
- User isolation and cross-user denial for providers, MCP, skills, conversations, approvals, and runs
- Atomic JSON writes, corruption handling, and traversal guards
- OpenAI SSE parsing with fragmented chunks, reasoning, incremental tool calls, non-stream fallback, and reasoning-effort retry
- Model-stream idle timeout (`MODEL_TIMEOUT`) and local API request timeout (`REQUEST_TIMEOUT`), so a stalled upstream or local service ends in an error instead of an endless loading state
- Google OAuth: Authorization Code + PKCE (S256), loopback callback, one-time state and invalid-state rejection, denial/upstream-failure handling, optional Desktop client secret never exposed, Google access token never persisted, isolation by immutable `sub`, and data ownership surviving profile renames
- Real stdio, Streamable HTTP, and SSE MCP servers, secret masking, environment isolation, preserved masked secrets on edit
- OpenAPI/Swagger import (JSON/YAML, `$ref` resolution, warnings for unsupported operations, verification-link planning) and a connector gateway with credential isolation, argument validation, approval binding, pre-write conflict detection, read-back verification, audit, rollback, rollback blockers, custom header/Bearer auth, and both HTTP error and HTTP 200 `success:false` handling
- Built-in MCP: fixed entry and immutability, per-tool default approval classes, saved overrides and reload persistence, read-only auto-execution, approval-required mutating execution, workspace file CRUD and path/symlink confinement, bounded HTTP requests with redirect/sensitive-field handling, connector create/update/toggle/list/change-history tools, skill CRUD/toggle tools, argument redaction in history, and denial
- A complete agent loop with approval, denial, auto-approve, skill loading, cancellation with partial persistence, error recovery, and internal-policy non-disclosure; plus long-running agent coverage for completing more than eight steps, automatically continuing replies cut off at `finish_reason: length`, preserving 20,000-character tool results, truncating results above the raised limit with an explicit total-length and retrieval notice, and saving partial content with `limitReached` at the 80-step limit
- Security-boundary unit coverage for trailing-dot metadata hostnames, link-local/cloud-metadata IP classification (including IPv4-mapped IPv6), DNS-answer inspection for aliases, Google authorization origin allowlisting, and the trusted-origin clipboard permission policy
- i18n key/placeholder parity and a source scan for forbidden browser storage
- Appearance preference validation (font-size presets and custom bounds) plus browser smoke coverage for the sidebar Settings entry and divider, removal of the header language switcher, styled select controls, theme, language, font sizes, invalid custom input, and reload persistence
- Skill startup behavior: new users have an empty skill list, legacy built-in records are ignored, and agent tests create their own custom skill

`npm run test:ui` drives the built browser mode through login, the model settings page (preset, connection test, save), the MCP settings page with the fixed built-in MCP card (no server-level controls; 17 per-tool approval switches with read-only/high-risk defaults, a persisted toggle, and restore) plus a real stdio server and tool, the automatic API connector guide (skip, reload, confirm it does not auto-open again, reopen from Guide, step through all four steps), API connector file import, connection test and write-capability opt-in, two connectors with tab-isolated cards and change audits, the skills settings page (empty for a fresh user), and the knowledge page, followed by the separate **Settings** row below Knowledge (position, icon and divider assertions; light/dark theme, CN/EN language, 20/18/24 px font sizes, invalid custom size handling). Each of the six entries is asserted to render as a `role=region` page in the right content area without a modal backdrop or dialog, with the active entry highlighted in the sidebar; direct page-to-page switching and a mobile settings page (drawer closes, header keeps the sidebar toggle) are also covered. It also covers reload persistence of theme and font size, a real approval dialog, live language switching from Settings, second-profile isolation, and a mobile viewport, and asserts that the top bar contains no language dropdown or floating settings button. A second connector pass covers chat-driven approval with a before/after preview, verified write-back, the change audit filtered by the selected tab, and rollback from the UI. Set `CHROME_PATH` if Chrome is not in a standard location. It writes the screenshots used in this README into [`docs/assets`](./docs/assets).

`npm run test:myblog` runs the optional live connector test against a local myBlog backend (`127.0.0.1:3002`). It signs a short-lived token in memory from that backend's local `.env`, enables the imported read/update capabilities, reads a temporary draft article, updates its title through the Agent approval flow, verifies the real API response, rolls the title back, and removes the temporary row. The myBlog version used for verification currently fails its own `POST /api/blog/create` because `posts.postsId` has no default/auto-increment; the test fixture therefore inserts its own uniquely identified draft row directly and deletes exactly that row. No myBlog source, schema, or existing article is changed. The live test is skipped in `npm test` unless `LOOMWORK_MYBLOG_LIVE=1`.

`npm run test:github-ui` starts the built app in GitHub mode (not demo, with Google unconfigured and no Client ID) against a local fake GitHub upstream and drives the login page: first-run GitHub setup form, invalid Client ID feedback, saving the Client ID to `auth-config.json`, the GitHub entry appearing immediately, visible but disabled Chrome entry with a setup hint, one-time code and verification link, an `authorization_pending` retry, automatic sign-in, HttpOnly session cookie, reload persistence, logout, no access token in `sessions.json`, and data keyed by the numeric GitHub ID. It writes [github-setup.png](./docs/assets/github-setup.png) and checks the upstream request headers real GitHub requires. This is the UI-level contract test for Device Flow and first-run setup; **real GitHub authorization still requires a deployment-supplied public Client ID**.

`npm run test:google-ui` starts the app in non-demo mode with GitHub and a local fake Google upstream configured. It verifies both **Continue with GitHub** and **Continue with Chrome** are shown, clicking Chrome sign-in opens the Google authorization page in a new browser tab, the loopback callback succeeds, the original page signs in automatically, the session cookie is HttpOnly/SameSite=Lax, reload and logout behave correctly, and the PKCE verifier, redirect URI, token and userinfo requests match the contract. It also checks that `sessions.json` has no access token and that data is scoped by Google `sub`. It then simulates an authorization page that never completes, asserting that the wait timeout closes the waiting panel, shows the timeout hint, restores the Chrome button, exchanges no tokens, and creates no session; it writes [google-login-timeout.png](./docs/assets/google-login-timeout.png). It never contacts real Google.

`npm run test:electron` launches the built Electron app through Playwright, verifies that the embedded loopback service responds, the preload bridge is present, the desktop window shows the login screen, and preview login reaches the chat shell. It writes the two `desktop-*.png` screenshots. On headless Linux run it under `xvfb-run`. Unit, integration, browser, and Electron tests never contact GitHub, model providers, or third-party MCP servers.

`npm run test:electron:github` launches Electron in GitHub mode against the shared local fake upstream. It verifies the Device Flow code screen, that clicking **Open GitHub** hands the verification URL to the system browser (recorded in-process instead of launching a real browser) without opening a second Electron window, automatic sign-in, and reload persistence. It writes `docs/assets/desktop-github-login-device.png`. Both GitHub login smoke tests share `scripts/fake-github-upstream.mjs` and never contact real GitHub.

`npm run test:electron:google` launches Electron with both GitHub and Google providers configured against the shared fake Google upstream. It verifies both login entries, that clicking Chrome sign-in hands the authorization URL to the Chrome launcher (recorded in-process, no real Chrome is started), that the LoomWork window does not navigate and no second window is created, and that simulating Chrome following Google's loopback redirect signs the app in automatically as the Google user. It also checks reload persistence and that the access token is not persisted. It writes `docs/assets/desktop-google-login.png`. The browser and Electron Google smokes share `scripts/fake-google-upstream.mjs` and never contact real Google.

## Internationalization

The interface ships complete `zh-CN` and `en-US` dictionaries in [`src/client/locales`](./src/client/locales). All static UI text, buttons, empty states, errors, warnings, and ARIA labels are localized. API errors carry stable codes and are translated by the client. After signing in, open the **Settings** row below Knowledge and switch CN/EN on the **Display & general** page; changes take effect immediately and persist in IndexedDB. The top-bar language switcher has been removed. Skills are created or imported by the user; no built-in templates are seeded.

When contributing copy: update both dictionaries, keep interpolation placeholders identical, and run `npm test`.

## Documentation

The detailed design documents are currently written in Simplified Chinese. An [English project overview](./docs/en/OVERVIEW.md) summarizes the architecture, security model, API, and workbench plan; full English translations of the detailed documents are welcome.

| Document | Contents |
| --- | --- |
| [English overview](./docs/en/OVERVIEW.md) | English summary of architecture, identity, persistence, MCP behavior, API, i18n, and workbench plan |
| [Product specification](./docs/zh-CN/01-product-spec.md) | Scope, requirement IDs, acceptance criteria, explicit non-goals |
| [Engineering standards](./docs/zh-CN/02-engineering-standards.md) | Architecture, data and API contracts, security rules, testing, release process |
| [AI workbench plan](./docs/zh-CN/03-ai-workbench-plan.md) | Executable plan for turning the agent into a governed enterprise workbench |
| [Acceptance report](./docs/zh-CN/04-acceptance-report.md) | Verification evidence and requirement-to-test mapping |
| [API middle-platform automation](./docs/zh-CN/05-api-middle-platform-automation-plan.md) ([PDF](./docs/exports/LoomWork-企业中台API自动化方案-v0.3-20261229.pdf)) | Design and appendix for a generic multi-platform connector factory and zero-modification sidecar onboarding. The first local vertical slice (OpenAPI/Swagger import, encrypted credentials, read tools, approval-gated writes with preview, read-back verification, audit, and limited-time rollback) is now implemented; protocol adapters, policy packs, enterprise gateway features, and the broader roadmap remain design. The PDF is the v0.3 design snapshot; Appendix B's implementation record is in the Markdown only |
| [Architecture decisions](./docs/adr) | Local-first web architecture (partially superseded), GitHub Device Flow, persistence, hidden prompt policy, Electron desktop shell, Chrome / Google sign-in |
| [Changelog](./CHANGELOG.md) / [Roadmap](./ROADMAP.md) | Release history and next milestones |

## Status and roadmap

v0.1.0 is a foundation release. The initial local Web baseline has since been extended with an Electron desktop shell and a dark, reference-aligned interaction: top bar, conversation sidebar, and settings that now open as pages in the right content area for Models, MCP servers, Skills, API connectors, Knowledge, and Display & general. Configuration is no longer hosted in modals; approvals and delete/rollback confirmations remain dialogs. The knowledge base is intentionally an **in-development entry**, not a hidden uploader or a toy demo. The AI workbench plan explains how a governed action layer, policy engine, approvals, audit, and persistent memory build on this base. The API middle-platform proposal is a broader direction; its first local connector slice is now implemented (see section 5), while protocol adapters, domain capability packs, enterprise policy/RBAC, and the team gateway remain future work. The implementation is API-document-driven rather than hard-coded to myBlog or product operations.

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

LoomWork's feature scope, local-first approach, and desktop interaction are inspired by [`qqqsdx/chat-desktop`](https://gitee.com/qqqsdx/chat-desktop) (AGPL-3.0). LoomWork is an independent implementation: no source code, interface copy, skill text, or prompt text from that project is copied. The reference project uses a self-hosted phone login; LoomWork replaces that with GitHub Device Flow. LoomWork's desktop shell starts an embedded local service and intentionally narrows the MCP prompt feature to an internal server-side policy. The interaction alignment covers the shell, sidebar, welcome area, composer, and settings area; per a later user request, the six sidebar configuration entries now render as pages in the right content area while approvals and confirmations remain dialogs; attachments, voice, recruitment/resume features, and built-in MCP servers from the reference project are not included.
