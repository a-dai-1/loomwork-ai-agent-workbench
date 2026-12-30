# LoomWork v0.1 — English Overview

> This overview summarizes the project for English readers. The authoritative, detailed product specification, engineering standards, architecture decisions, and AI workbench plan are currently maintained in Simplified Chinese under `docs/zh-CN` and `docs/adr`. English translations are welcome.

## What LoomWork is

LoomWork is a local-first, open-source AI workbench that runs as an Electron + React + TypeScript desktop app. A user signs in with GitHub, configures an OpenAI-compatible model endpoint, connects MCP servers, imports existing HTTP APIs as API connectors, enables reusable skills, and works with an agent that asks for permission before running tools.

v0.1 deliberately focuses on a trustworthy local foundation rather than breadth:

- no cloud database, mandatory backend account system, telemetry, or hosted model credits;
- local data isolated by the immutable GitHub numeric ID or Google `sub`, depending on the sign-in provider;
- GitHub Device Flow plus Chrome / Google sign-in (OAuth 2.0 Authorization Code + PKCE with a loopback callback and system Chrome authorization);
- real tool execution over stdio, Streamable HTTP, and SSE MCP servers, with approval gates;
- an API connector v1 vertical slice: OpenAPI/Swagger import, encrypted credentials, read tools, and writes gated by previews, explicit approval, state re-checks, read-back verification, audit, and limited-time rollback;
- a fixed local **LoomWork Built-in MCP** with per-tool approval settings for workspace file CRUD, bounded HTTP requests, and API connector/skill management tools (read-only tools default to no approval; writes, deletions, and network requests default to approval); and a four-step API connector onboarding guide that opens automatically only once;
- an honest knowledge-base entry marked **in development**;
- complete Simplified Chinese and English UI;
- a **Display & general** page opened from the signed-in sidebar's **Settings** row (below a divider under Knowledge), with light/dark themes (dark default), CN/EN language selection, and a general font size of 12/14/16/20/24 px or a custom 10–32 px value, stored in IndexedDB.
- a desktop shell whose interaction follows the reference project: dark theme, top bar, 280px conversation sidebar, welcome suggestions, and settings opened as pages in the right content area from the sidebar footer.
- a broader Chinese design for a **generic multi-platform connector factory with zero-modification sidecar onboarding**: domain-agnostic core, protocol adapters, connector instances, pre-authorized connections, pluggable domain capability packs, business rollback plans, and approval gates. The first local connector slice is implemented; protocol adapters, policy packs, the enterprise gateway, and the rest remain design: [API middle-platform automation](../zh-CN/05-api-middle-platform-automation-plan.md).

## Architecture at a glance

```text
Electron main process
   ├─ starts the embedded Express service on 127.0.0.1:<random port>
   └─ BrowserWindow (contextIsolation + sandbox, minimal contextBridge)
         │ same-origin /api, HttpOnly session cookie, NDJSON chat events
         ▼
React SPA (Vite, TypeScript; Vite dev server in development)
   ▼
Embedded local Node service (Express, loopback only)
   ├─ GitHub OAuth Device Flow, Google OAuth (PKCE) + local sessions
   ├─ OpenAI-compatible providers + streaming SSE client
   ├─ MCP manager (official @modelcontextprotocol/sdk)
   ├─ Built-in in-process MCP: workspace files, HTTP requests, connector and skill management
   ├─ API connector gateway: OpenAPI import, encrypted credentials, read/write tools, verification and rollback audit
   ├─ Agent runtime: skills, tool calls, approvals, cancellation
   └─ Per-user JSON stores under <dataDir>/users/gh-<id>/
   ▼
Model APIs · GitHub · user-configured MCP servers · built-in MCP tools · API connectors
```

The initial v0.1 delivery was a browser workbench plus a local service. It has been extended with an Electron desktop shell while keeping the same service, API, and SPA. The browser mode remains available (`npm run dev:web`, `npm start`). Authentication, tool execution, storage, and the agent loop stay independently testable, and the Electron smoke test checks the desktop shell separately.

## Desktop shell

- Production desktop startup builds the web and Electron bundles (`npm run desktop:build`), then Electron starts the embedded service on a free loopback port and loads the built renderer. Development (`npm run dev`) loads the Vite dev server and proxies `/api` to the separately running API.
- Desktop data defaults to Electron's `userData` directory unless `WORKLOOM_DATA_DIR` is set; the web/single-service mode still defaults to `~/.workloom`.
- `BrowserWindow` uses `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The preload exposes only frozen runtime metadata (`window.loomworkDesktop`), with no arbitrary IPC or filesystem bridge. Renderer permission requests are denied by default; only sanitized clipboard writes from the trusted app origin are allowed. Google authorization window-open URLs are restricted to `accounts.google.com` or an explicitly configured `GOOGLE_AUTH_BASE` origin with the `/o/oauth2/v2/auth` path.
- External links open in the system browser; cross-origin navigation is blocked; a single-instance lock and a removed application menu are used. The local service is stopped and MCP clients are closed on quit.
- Model, MCP, skills, API connectors, knowledge, and Display & general settings are pages rendered in the right content area instead of modal dialogs. The sidebar remains visible and marks the active entry with `aria-current="page"`; each page has a header with the sidebar toggle, a back arrow, and the current title, a scrollable body, and pinned footer actions. **Back to chat**, **New conversation**, or selecting a conversation returns to chat. On mobile, choosing a page closes the navigation drawer and the page header keeps the sidebar toggle. Add/edit forms and the connector guide stay inside their settings page; tool approvals, delete confirmations, and rollback confirmations remain dialogs. The model page edits the active OpenAI-compatible configuration (presets, base URL, write-only API key, model list, default model, connection test); the multi-provider API and storage format are retained.
- A distinct **Settings** row with an icon and label sits below Knowledge in the signed-in sidebar, separated by a divider. It opens the **Display & general** page; the top-bar language switcher has been removed, so language changes happen on this page. Changes to theme, language, or font size apply immediately. Typography is expressed in `rem` against a configurable root font size, and the sidebar width adapts between `20rem` and 380px so larger text remains usable.
- Interaction alignment is intentionally scoped: attachments, voice, recruitment/resume features, and the reference project's built-in MCP servers are not copied. LoomWork ships its own fixed local built-in MCP (see below). The MCP prompt feature remains an internal server-side policy.
- electron-builder packaging is configured for unsigned Windows (assisted per-user NSIS installer plus zip, x64) and macOS (dmg plus zip, x64 and arm64) builds via `npm run dist:win` and `npm run dist:mac`. Windows packages must be built on Windows and macOS packages on macOS; the macOS targets are separate x64 and arm64 builds, not a Universal binary. `electron-builder.json` packs the renderer, Electron bundles, production dependencies, and `LICENSE` into an asar; output goes to the git-ignored `release/` directory. Code signing/notarization, auto-update, Linux packaging, and system tray are not part of this delivery. Runtime configuration (`GITHUB_CLIENT_ID`, optional Google credentials, demo mode, or `WORKLOOM_DATA_DIR`) is supplied outside the package through environment variables or a working-directory `.env`, never baked into the installer.

## Identity and sessions

- GitHub OAuth 2.0 **Device Flow** is used so no OAuth client secret ships with the open-source app. Only the public Client ID of a GitHub OAuth App with Device Flow enabled is needed. When no non-empty `GITHUB_CLIENT_ID` is configured, the login page shows a setup form that validates the public Client ID, atomically writes `<dataDir>/auth-config.json`, and enables the GitHub entry immediately without a restart. A non-empty `GITHUB_CLIENT_ID` environment variable/.env value takes precedence; the setup form is offered only while no Client ID is configured, and the file contains no secret or access token.
- The browser receives a one-time user code and verification URL. The `device_code` stays in the local service. The GitHub access token is held in memory only for the profile lookup and is never persisted or returned to the browser.
- The requested scope is `read:user`; no email access is requested.
- A second login option, **Continue with Chrome**, is always shown on the non-demo login page; until `GOOGLE_CLIENT_ID` is configured the button is disabled and a hint explains how to create a Desktop app OAuth client in Google Cloud Console, set `GOOGLE_CLIENT_ID`/optional `GOOGLE_CLIENT_SECRET` in `.env`, and restart, with a direct link to the credentials page. It uses Google OAuth 2.0 Authorization Code + PKCE (S256) with a loopback callback (`/api/auth/google/callback`) and one-time state. The desktop app prefers installed Chrome (or `LOOMWORK_CHROME_PATH`) for the Google consent page, falling back to the default browser; the original LoomWork page polls `/api/auth/google/poll` and receives its own session cookie. The callback page never receives the Google access token. `GOOGLE_CLIENT_ID` is required and `GOOGLE_CLIENT_SECRET` is optional for Desktop app clients that require it; neither is shipped. The waiting panel shows the maximum wait time and stops after 120 seconds by default (`GOOGLE_LOGIN_WAIT_TIMEOUT_MS`), closing the panel, restoring the login buttons, and showing a network/VPN/proxy timeout hint without exchanging tokens or creating a session. The access token stays in memory for one `openid email profile` userinfo lookup and is never persisted.
- A random local session token is placed in an HttpOnly, SameSite=Lax cookie. Only its SHA-256 hash is stored in `sessions.json`.
- User data is stored under `gh-<githubId>` or `google-<sub>`, so changing a GitHub username or Google profile does not move or lose data.
- Local preview mode (`WORKLOOM_AUTH_MODE=demo`) is explicit, loopback-only in documentation, and intended solely for local evaluation and browser tests. It is never enabled implicitly.

## Persistence

Server-side durable data is per-user JSON with atomic temp-file + rename writes:

```text
<dataDir>/
├── meta.json
├── users.json
├── sessions.json
├── auth-config.json                # page-configured public GitHub Client ID (no secrets)
└── users/gh-<githubId>/
    ├── providers.json
    ├── mcp-servers.json          # external servers; built-in tool approval overrides
    ├── skills.json
    ├── connectors.json          # encrypted credentials and imported capabilities
    ├── connector-changes.json   # write audit, verification and rollback data
    ├── connector-secrets.key    # generated when the env override is unset
    ├── workspace/               # sandbox for built-in MCP file tools
    └── chat/
        ├── conversations.json
        └── messages/<conversationId>.json
```

Browser IndexedDB (`workloom-preferences`) stores only UI preferences: locale, theme, general font size, deep-thinking toggle, reasoning effort, and whether the API connector onboarding guide has been shown. LoomWork does not use `localStorage` or `sessionStorage` for business data or preferences. The same data layout is used by desktop and browser modes.

Provider API keys and MCP env/headers are **plaintext local files**, protected by the operating-system account and directory permissions. They are masked in API responses and redacted from diagnostics. This is a documented v0.1 design choice; optional OS keychain integration is on the roadmap. API connector credentials are the exception: they are encrypted with AES-256-GCM and never returned. The key is generated per user in the data directory unless `LOOMWORK_CONNECTOR_SECRET_KEY` supplies a stable 32-byte base64/hex value.

## Agent and MCP behavior

1. A chat request saves the user message and creates a conversation if needed.
2. The system prompt combines base instructions, metadata for enabled skills, and an internal tool-use policy whenever tools are exposed (MCP, built-in MCP, or API connectors).
3. The model can call `load_skill` (when skills are enabled), built-in MCP tools, tools discovered from connected MCP servers, and enabled API connector capabilities.
4. External MCP tools require explicit user approval unless the user opted in to auto-approve for that server. Built-in MCP approval is configured per tool: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default; saved overrides are applied to new runs. API connector writes always require approval; connector reads do not. Approvals are single-use, memory-only, and scoped to the run's owner. A denial is returned to the model as a tool result.
5. A run can use up to 80 model requests. Tool calls execute sequentially. Tool results are kept up to 120,000 characters for model replay and storage, and timeline previews up to 20,000 characters; results above those caps are truncated with an explicit total-character count and a hint to narrow, paginate, or filter the request. When the model stops with `finish_reason` `length` and no tool calls, the agent automatically continues from where it stopped and merges the pieces into the same reply; automatic continuations count toward the 80-request limit. Reaching the limit no longer discards the run: partial content and tool steps are saved with `limitReached: true`, and the UI asks the user to send “Continue”.
6. Stopping a run aborts the upstream request, saves any partial assistant output marked `aborted: true`, and fills missing tool results so future context replay stays valid. If nothing was generated, no empty assistant message is saved.

### MCP transports and secrets

- `stdio`: launched with the SDK's safe default environment plus explicit config; the local service's own environment (for example its GitHub configuration) is not inherited.
- `streamable-http` and `sse`: official SDK client transports with optional request headers.
- All configured env/header values are returned as a fixed mask. Editing while keeping the mask preserves the stored secret.
- Connection errors and tool errors are redacted against configured secret values and truncated.

### The internal MCP prompt policy

The reference project exposed editable “MCP prompts” — system prompt sections for tool use. LoomWork intentionally narrows this requirement: the tool-use policy is an internal server-side module (`src/server/chat/prompt-policy.ts`). It is injected only into model requests that expose MCP, built-in MCP, or API connector tools, and it is never exposed through UI, API responses, chat stream events, or persisted conversations. Runtime enforcement (approval, timeouts, iteration limits, truncation) does not rely on the prompt text. The build scan (`npm run verify:dist`) fails if the policy marker or text appears in client assets.

## API connectors (v1)

- A connector is created from an OpenAPI 3.x or Swagger 2.0 document (JSON or YAML) plus a base URL and authentication choice: none, Bearer, or a custom header. Operations become capabilities with generated tool names; read-only operations start enabled and write operations start disabled.
- Each connector appears in its own accessible tab. Selecting a tab shows only that connector's card and change audit, so writes for other connectors are not mixed in. If a connector is deleted, its audit remains under an archived **Deleted** tab with rollback disabled.
- The API connectors page opens with a four-step guide the first time the list is empty and this browser profile has not seen it; LoomWork stores the seen flag in IndexedDB and does not auto-open it again. The guide can be reopened from the Guide button. It covers the API document, connecting/testing, chat usage, and verification/rollback with a production-data caution.
- The importer resolves local `$ref`s, flattens top-level JSON object body fields into tool arguments, supports primitive path/query/header inputs, and skips unsupported operations with warnings. Multipart/file uploads, OAuth flows, GraphQL/SOAP/gRPC, cookie/formData parameters, non-JSON bodies, composed `oneOf`/`anyOf` bodies, and GET/HEAD with bodies are outside v1.
- Credentials are encrypted at rest and never returned. Base URLs must be http(s), cannot embed credentials, and redirects are disabled. Hostnames are canonicalized (including trailing-dot FQDNs) and every DNS-resolved address is checked; link-local and known cloud-metadata targets are blocked while local/private-network targets remain intentionally allowed.
- A read tool executes directly. A write tool is hidden until its capability is enabled, and every call requires user approval. Before approval, LoomWork takes a snapshot through a linked read-only operation and builds a before/after preview. The commit step re-validates arguments, the capability shape, the connector endpoint/auth/credential fingerprint, and the current resource state before writing.
- After writing, LoomWork reads the resource back and classifies verification as verified, partial, unavailable, or failed. Fields absent from the read-back stay unverified. The audit entry records actor, source, fields, verification, and rollback context; credentials and private rollback arguments are not exposed by the API.
- Rollback is offered only when verification succeeded, every changed field has a comparable previous value, the connector and both capabilities still match their write-time fingerprint, and the 24-hour window has not expired. It re-checks the current values, writes the inverse arguments through the same update capability, and verifies restoration. A failed write with no verification is recorded as unconfirmed rather than as a confirmed success.
- The first live integration used the local myBlog backend: read, approved update, read-back verification, rollback, and cleanup all passed. The myBlog version tested fails its own `POST /api/blog/create` because `posts.postsId` lacks a default/auto-increment; the live test inserts and removes its own uniquely named temporary draft without changing myBlog code, schema, or existing articles.

## Built-in MCP

The MCP servers page always shows a fixed **LoomWork Built-in MCP** entry. It is in-process, its definition is not stored as an external server, and it cannot be edited, disabled, reconnected, deleted, or server-level auto-approved. Only per-user tool approval overrides are stored in `mcp-servers.json`. `GET /api/mcp` returns user-managed external servers in `servers` and this fixed entry in `builtin`. Each builtin tool carries a `requiresApproval` value. `PATCH /api/mcp/builtin/tools/:toolName` updates one tool's choice for the signed-in user and rejects unknown tools or invalid bodies.

- **Files**: `files_list`, `files_read`, `files_write`, and `files_delete` operate only inside `<dataDir>/users/<storageKey>/workspace/`. The UI shows this path. Absolute paths, traversal, and symlinks are rejected; reads/writes are UTF-8 text and bounded; reads support character offsets. Writes create missing parent folders and protect existing files unless `overwrite=true`; non-empty folder deletion requires `recursive=true`.
- **HTTP**: `http_request` supports GET/POST/PUT/PATCH/DELETE/HEAD, headers, raw or JSON object bodies, and bounded timeouts. It only accepts http(s) URLs without embedded credentials, canonicalizes trailing-dot hostnames, checks every DNS-resolved address against link-local/known metadata ranges, and does not follow redirects (3xx responses include `Location`). Responses are bounded and large bodies are truncated with metadata. Sensitive headers, query values, and JSON fields are masked in approval views and history.
- **API connectors**: `connectors_list`, `connectors_changes`, `connectors_create`, `connectors_update`, `connectors_set_enabled`, and `connectors_set_capability_enabled`. Create/update accept inline `specText` or workspace-relative `specPath`; credentials can be supplied and are redacted from approval/history. Deletion, connection testing, and connector rollback remain UI-only.
- **Skills**: `skills_list`, `skills_get`, `skills_create`, `skills_update`, `skills_set_enabled`, and `skills_delete`.
- Read-only tools (`files_list`, `files_read`, `connectors_list`, `connectors_changes`, `skills_list`, `skills_get`) skip approval by default. Writes, deletions, HTTP requests, enable/disable operations, and other changes require approval by default. Each of the 17 tools has an explicit switch on the MCP servers page; choices are saved per user and are applied by the existing Agent approval gate. Built-in tool names/descriptions and results are untrusted content in the internal policy. The provider is implemented under `src/server/builtin-mcp/` and the built-in entry is injected by `McpManager` without touching external-server storage.

## Skills

Skills are reusable Markdown instructions with a stable lowercase ID, title, description, and an enabled flag. A new user's skill list starts empty: the application does not seed built-in templates. Legacy built-in records already present in local JSON are ignored and are not offered to the model. The model sees a catalog in the system prompt and calls `load_skill` on demand; the loaded instruction body appears in the tool timeline. Skills can be created, edited, enabled/disabled, deleted, imported from Markdown with frontmatter, and exported again.

## Knowledge base (intentionally not implemented)

The navigation entry and `GET /api/knowledge` endpoint exist and return a planned/unavailable status. No ingestion, search, or memory tool is exposed. The planned phases and memory design are described in the AI workbench plan: JSON metadata plus IndexedDB (or server-side object storage in an enterprise deployment), local retrieval with citations, inspectable and deletable memories, and explicit user consent before remembering anything.

## Internationalization

- Dictionaries: `src/client/locales/zh-CN.ts` and `en-US.ts`, with a compile-time shape check and a Vitest test for key and placeholder parity.
- Every static UI label, empty state, button, warning, error message, ARIA label, and notification is localized.
- Server errors return stable codes; the client maps codes to localized text.
- After signing in, language can be switched in **Display & general**, opened from the **Settings** row below Knowledge; the top-bar switcher has been removed. Switching is immediate, updates `<html lang>`, and persists in IndexedDB.
- Date/time and number formatting use `Intl`.

## API summary

All user routes require the session cookie. Mutations are rejected when `Origin` is cross-site or `Sec-Fetch-Site: cross-site`, and Host headers must be in the allowlist.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health and version |
| GET | `/api/auth/config` | Available sign-in modes |
| POST | `/api/auth/github/start` / `github/poll` | Device Flow start / poll and session creation |
| POST | `/api/auth/demo` | Preview sign-in (demo mode only) |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/logout` | Revoke current session |
| GET/POST | `/api/providers` | List / create providers |
| PUT/DELETE | `/api/providers/:id` | Update / delete a provider |
| PUT | `/api/providers/selection` | Select active provider and model |
| POST | `/api/providers/test` | Test a draft or saved provider |
| GET/POST | `/api/mcp` | List external MCP servers plus the read-only built-in entry / create an external server |
| PATCH | `/api/mcp/builtin/tools/:toolName` | Set one built-in tool's `requiresApproval` choice |
| PUT/PATCH/DELETE | `/api/mcp/:id` | Edit / toggle / delete |
| POST | `/api/mcp/test` | Connection test without persisting |
| POST | `/api/mcp/:id/reconnect` | Reconnect an enabled server |
| GET/POST | `/api/connectors` | List connectors and change audit / create a connector from an API document |
| PUT/PATCH/DELETE | `/api/connectors/:id` | Edit / enable or disable / delete a connector |
| PATCH | `/api/connectors/:id/capabilities/:capabilityId` | Enable or disable one capability |
| POST | `/api/connectors/:id/test` | Test a read-only probe capability and record the result |
| GET | `/api/connectors/changes` | List write changes with verification and rollback availability |
| POST | `/api/connectors/changes/:changeId/rollback` | Roll back one verified change within its window |
| GET/POST | `/api/skills` | List / create |
| PUT/DELETE | `/api/skills/:id` | Update / delete |
| GET | `/api/conversations` | Conversation summaries |
| GET/PATCH/DELETE | `/api/conversations/:id` | Detail / rename / delete |
| POST | `/api/chat` | Agent run as an NDJSON event stream |
| POST | `/api/runs/:runId/approvals/:approvalId` | Approve or deny one tool call |
| POST | `/api/runs/:runId/cancel` | Stop a run, preserving partial output |
| GET | `/api/knowledge` | Planned knowledge-base status |

See the Chinese engineering standards for the complete NDJSON event schema, validation limits, data schema, and test strategy.

## Quality and security verification

- `npm run check`: typecheck, ESLint, Prettier check, Vitest, production web/server builds, Electron build, and bundle isolation scan.
- Automated coverage includes Device Flow and Google OAuth against local fake upstreams (PKCE, loopback callback, one-time/invalid state, denial/error, optional Desktop client secret non-disclosure, immutable `sub` isolation), cross-user denial, atomic persistence, SSE parsing, a stalled model stream timing out with `MODEL_TIMEOUT`, a stalled local API request timing out with `REQUEST_TIMEOUT`, real stdio/Streamable HTTP/SSE MCP servers, approvals/denials/auto-approve, cancellation, model errors, connector import and approval-bound writes, verification/rollback and rollback blockers, built-in MCP file/HTTP/connector/skill tools with per-tool approval defaults, saved overrides, reload persistence, read-only auto-execution, mutating approval and redaction, i18n parity, font-size preference normalization, and absence of forbidden browser storage.
- `npm run test:ui`: headless Chrome smoke using a dedicated profile and generated data; covers login, the model settings page (test and save), the MCP settings page with the fixed built-in MCP card (no server-level enable/edit/delete controls; 17 tool approval switches with read-only/high-risk defaults, a persisted toggle and restore) and a real stdio tool/approval, the automatic API connector guide (skip, reload, confirm no automatic reopening, reopen and step through all four steps), API connector import/test/write opt-in, two connectors with tab-isolated cards and audits, the skills settings page (empty for a fresh user), the knowledge page, the sidebar Settings row and its Knowledge divider, removal of the header language switcher, styled select controls, the appearance page (light/dark theme, CN/EN language, font presets and custom sizes, invalid custom input), appearance persistence across reload, a real approval, language switching from Settings, second-user isolation, and a mobile viewport. All six sidebar entries are asserted to render as `role=region` pages inside the right content area without a modal backdrop or dialog, with the active entry marked in the sidebar; direct page-to-page switching and a mobile settings page (drawer closes, header keeps the sidebar toggle) are also checked. A later connector pass covers a before/after approval preview, verified commit, tab-scoped audit entries, and rollback from the UI. Screenshots are written to `docs/assets`.
- `npm run test:myblog`: optional live integration against a local myBlog backend, gated by `LOOMWORK_MYBLOG_LIVE=1`. It signs an in-memory token from that backend's local secret, imports its API document, reads a temporary article, updates its title through approval and verification, rolls back, and removes the temporary row.
- `npm run test:github-ui`: starts the built app in GitHub mode with no Client ID against a local fake GitHub upstream and drives the login page through first-run setup: Client ID validation feedback, saving to `auth-config.json`, and the GitHub entry appearing immediately. It then completes the Device Flow: one-time code, external verification link, `authorization_pending` retry, session cookie, reload persistence, logout, no access token in the session store, and data keyed by the numeric GitHub ID. It also verifies the upstream request headers required by real GitHub.
- `npm run test:google-ui`: starts the non-demo app with GitHub and a local fake Google upstream, verifying both login entries, the Chrome/Google tab handoff, PKCE loopback callback, automatic sign-in, session persistence, logout, refresh, token non-persistence, Google `sub` scoping, and the authorization-page waiting timeout (panel closes, timeout hint shown, buttons restored, no token exchange or session, no real Google contact).
- `npm run test:electron`: Playwright launches the real Electron app and verifies the embedded loopback service, the preload bridge, the login window, and the chat shell after preview login. It requires prior `desktop:build` and a display (use Xvfb on headless Linux).
- `npm run test:electron:github`: launches Electron in GitHub mode against the shared local fake upstream; verifies the Device Flow code screen, that **Open GitHub** hands the verification URL to the system browser (recorded in-process) without creating a second Electron window, automatic sign-in, and reload persistence.
- `npm run test:electron:google`: launches Electron with both login providers against a local fake Google upstream; verifies both entries, the Chrome launcher handoff, no extra Electron window or navigation, the simulated loopback redirect, automatic sign-in, reload persistence, and no token persistence.

Security boundaries that users and operators must understand:

- model provider keys and MCP configuration are plaintext at rest; API connector credentials are encrypted with a local per-user key or an optional environment key and are not returned;
- MCP servers are trusted local software/endpoints and are not sandboxed beyond environment filtering, timeouts, redaction, and approvals;
- the built-in MCP cannot be edited, disabled, deleted, or server-level auto-approved. Its per-tool approval choices are deliberate user-scoped controls: read-only tools default to no approval, and a user may exempt high-risk tools. Its workspace file tools reject absolute paths, traversal, and symlinks and only handle bounded UTF-8 text; its HTTP tool canonicalizes hostnames, checks DNS-resolved addresses, blocks link-local/metadata targets and does not follow redirects;
- sensitive built-in tool arguments (connector credentials and sensitive HTTP headers/query/JSON fields) are masked in approval views, tool timelines, and persisted history, while execution uses the real arguments;
- API documents and endpoints are trusted input. Imported tool names/descriptions are treated as untrusted by the internal prompt policy, and connector writes are approval-bound with read-back verification limits;
- connector base URLs canonicalize hostnames and check DNS-resolved addresses against link-local/known metadata ranges, block redirects, and intentionally allow local/private-network API targets;
- demo mode is not production authentication;
- do not expose the loopback service to the internet without HTTPS, secure cookies, and an explicit origin configuration;
- the Electron renderer is sandboxed and isolated; do not add arbitrary IPC, disable the sandbox, or enable Node integration in the renderer;
- real GitHub authorization has not been exercised in this environment because no public Client ID was provided; protocol tests use a local fake upstream and the repository ships no Client ID or secret.

## AI workbench plan in one paragraph

The [executable workbench plan](../zh-CN/03-ai-workbench-plan.md) turns the v0.1 foundation into a governed enterprise workbench without starting with autonomous high-risk writes. It recommends a 2-week foundation phase, a 5-week read-only + draft pilot on one middle-platform domain with 10–20 users, and a 7-week controlled-write rollout for 30–50 users before scaling. The core artifacts are task-oriented Action Contracts, deterministic policy decisions (RBAC/data scope/redaction/risk), action-bound approvals, dry-run previews, idempotent commits, verification and compensation tools, audit traces, evaluation gates, and opt-in persistent memory. The plan also makes deployment trade-offs explicit: the community edition remains local JSON/IndexedDB; an enterprise gateway is recommended for centralized SSO, audit, and approvals when write operations go live. The implemented local connector slice covers the API-document-import → read/write tools → preview/approval → verification/audit → limited rollback path; it is not an enterprise policy engine or an idempotent team gateway.

## License

Apache License 2.0. LoomWork is an independent implementation inspired by `qqqsdx/chat-desktop` (AGPL-3.0); no source code, interface copy, skill text, or prompt text from that project is copied. The interaction alignment covers the desktop shell, sidebar, welcome area, composer, and settings area; per a later user request, the six sidebar configuration entries now render as pages in the right content area while approvals and confirmations remain dialogs; attachments, voice, recruitment/resume features, and built-in MCP servers from the reference project are not included.
