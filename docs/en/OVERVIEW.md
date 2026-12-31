# LoomWork v0.1 — English Overview

> This overview summarizes the project for English readers. The authoritative, detailed product specification, engineering standards, architecture decisions, and AI workbench plan are currently maintained in Simplified Chinese under `docs/zh-CN` and `docs/adr`. English translations are welcome.

## What LoomWork is

LoomWork is a local-first, open-source AI workbench that runs as an Electron + React + TypeScript desktop app. Open the app directly — there is no sign-in — then configure an OpenAI-compatible model endpoint, connect MCP servers, import existing HTTP APIs as API connectors, enable reusable skills, and work with an agent that asks for permission before running tools.

v0.1 deliberately focuses on a trustworthy local foundation rather than breadth:

- no cloud database, mandatory backend account system, telemetry, or hosted model credits;
- one shared local workspace, with no login page, accounts, sessions, cookies, or per-user profiles;
- automatic migration of the most recently used legacy profile on the first start after upgrading from an earlier per-account build;
- real tool execution over stdio, Streamable HTTP, and SSE MCP servers, with approval gates;
- an API connector v1 vertical slice: OpenAPI/Swagger import, encrypted credentials, read tools, and writes gated by previews, explicit approval, state re-checks, read-back verification, audit, and limited-time rollback, plus AI-assisted conversion of uploaded API notes, repository source, or pasted text into an OpenAPI 3.x or Swagger 2.0 draft with an explicit review/use step, and an expandable nested-input table view;
- a fixed local **LoomWork Built-in MCP** with per-tool approval settings for workspace file CRUD, bounded HTTP requests, and API connector/skill management tools (read-only tools default to no approval; writes, deletions, and network requests default to approval); and a four-step API connector onboarding guide that opens automatically only once;
- an honest knowledge-base entry marked **in development**;
- complete Simplified Chinese and English UI;
- a **Display & general** page opened from the sidebar's **Settings** row (below a divider under Knowledge), with light/dark themes (dark default), CN/EN language selection, and a general font size of 12/14/16/20/24 px or a custom 10–32 px value, stored in IndexedDB.
- a desktop shell whose interaction follows the reference project: dark theme, top bar, 280px conversation sidebar, a welcome page that explains the available capabilities with three suggested prompts that fill the composer, and settings opened as pages in the right content area from the sidebar footer.
- a broader Chinese design for a **generic multi-platform connector factory with zero-modification sidecar onboarding**: domain-agnostic core, protocol adapters, connector instances, pre-authorized connections, pluggable domain capability packs, business rollback plans, and approval gates. The first local connector slice is implemented; protocol adapters, policy packs, the enterprise gateway, and the rest remain design: [API middle-platform automation](../zh-CN/05-api-middle-platform-automation-plan.md).

## Architecture at a glance

```text
Electron main process
   ├─ starts the embedded Express service on 127.0.0.1:<random port>
   └─ BrowserWindow (contextIsolation + sandbox, minimal contextBridge)
         │ same-origin /api, NDJSON chat events
         ▼
React SPA (Vite, TypeScript; Vite dev server in development)
   ▼
Embedded local Node service (Express, loopback only)
   ├─ Direct local workspace (no sign-in or sessions)
   ├─ OpenAI-compatible providers + streaming SSE client
   ├─ MCP manager (official @modelcontextprotocol/sdk)
   ├─ Built-in in-process MCP: workspace files, HTTP requests, connector and skill management
   ├─ API connector gateway: OpenAPI import, encrypted credentials, read/write tools, verification and rollback audit
   ├─ Agent runtime: skills, tool calls, approvals, cancellation
   └─ Shared local JSON store under <dataDir>/workspace/
   ▼
Model APIs · user-configured MCP servers · built-in MCP tools · API connectors
```

The initial v0.1 delivery was a browser workbench plus a local service. It has been extended with an Electron desktop shell while keeping the same service, API, and SPA. The browser mode remains available (`npm run dev:web`, `npm start`). Tool execution, storage, and the agent loop stay independently testable, and the Electron smoke test checks the desktop shell separately.

## Desktop shell

- Production desktop startup builds the web and Electron bundles (`npm run desktop:build`), then Electron starts the embedded service on a free loopback port and loads the built renderer. Development (`npm run dev`) loads the Vite dev server and proxies `/api` to the separately running API.
- Desktop data defaults to Electron's `userData` directory unless `WORKLOOM_DATA_DIR` is set; the web/single-service mode still defaults to `~/.workloom`.
- `BrowserWindow` uses `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The preload exposes only frozen runtime metadata (`window.loomworkDesktop`), with no arbitrary IPC or filesystem bridge. Renderer permission requests are denied by default; only sanitized clipboard writes from the trusted app origin are allowed.
- External links open in the system browser; cross-origin navigation is blocked; a single-instance lock and a removed application menu are used. The local service is stopped and MCP clients are closed on quit.
- Model, MCP, skills, API connectors, knowledge, and Display & general settings are pages rendered in the right content area instead of modal dialogs. The sidebar remains visible and marks the active entry with `aria-current="page"`; each page has a header with the sidebar toggle, a back arrow, and the current title, a scrollable body, and pinned footer actions. **Back to chat**, **New conversation**, or selecting a conversation returns to chat. On mobile, choosing a page closes the navigation drawer and the page header keeps the sidebar toggle. Add/edit forms and the connector guide stay inside their settings page; tool approvals, delete confirmations, and rollback confirmations remain dialogs. The model page edits the active OpenAI-compatible configuration (presets, base URL, write-only API key, model list, default model, connection test); the multi-provider API and storage format are retained.
- A distinct **Settings** row with an icon and label sits below Knowledge in the sidebar, separated by a divider. It opens the **Display & general** page; the top-bar language switcher has been removed, so language changes happen on this page. Changes to theme, language, or font size apply immediately. Typography is expressed in `rem` against a configurable root font size, and the sidebar width adapts between `20rem` and 380px so larger text remains usable.
- Interaction alignment is intentionally scoped: attachments, voice, recruitment/resume features, and the reference project's built-in MCP servers are not copied. LoomWork ships its own fixed local built-in MCP (see below). The MCP prompt feature remains an internal server-side policy.
- electron-builder packaging is configured for unsigned Windows (assisted per-user NSIS installer plus zip, x64) and macOS (dmg plus zip, x64 and arm64) builds via `npm run dist:win` and `npm run dist:mac`. Windows packages must be built on Windows and macOS packages on macOS; the macOS targets are separate x64 and arm64 builds, not a Universal binary. `electron-builder.json` packs the renderer, Electron bundles, production dependencies, and `LICENSE` into an asar; output goes to the git-ignored `release/` directory. Code signing/notarization, auto-update, Linux packaging, and system tray are not part of this delivery. The installed app opens directly into the local workspace under Electron's user data directory; `WORKLOOM_DATA_DIR` and other environment overrides are supplied outside the package through environment variables or a working-directory `.env`, never baked into the installer.

## Local workspace and trust model

- There is **no sign-in, account, cookie, or session**. Login, GitHub Device Flow, local preview profiles, the user store, and all `/api/auth/*` routes have been removed. The app opens directly into the chat view.
- All providers, MCP servers, skills, API connectors, conversations, and approval settings live in one `<dataDir>/workspace/` directory and are shared by every local window or browser tab that uses the same data directory.
- On the first start after upgrading from an earlier build, the most recently used legacy profile under `<dataDir>/users/<storageKey>/` is copied into `workspace/` with an atomic rename. Other legacy profiles and the old `users.json`, `sessions.json`, and `auth-config.json` files are left untouched as a backup and are no longer active configuration.
- The service binds to loopback by default. Binding to a non-loopback host requires the explicit `WORKLOOM_ALLOW_REMOTE=true` opt-in. Host allowlisting and Origin/`Sec-Fetch-Site` checks remain, but there is no authorization boundary: anyone who can open the app or reach the HTTP service can operate all configured models, tools, connectors, and the built-in file workspace.
- Approvals are single-use, in-memory, and tied to one active run. They are no longer keyed by user because there is only one local operator.

## Persistence

Server-side durable data is one shared local JSON workspace with atomic temp-file + rename writes:

```text
<dataDir>/
├── meta.json
├── workspace/
│   ├── providers.json
│   ├── mcp-servers.json          # external servers; built-in tool approval overrides
│   ├── skills.json
│   ├── connectors.json          # encrypted credentials and imported capabilities
│   ├── connector-changes.json   # write audit, verification and rollback data
│   ├── connector-secrets.key    # generated when the env override is unset
│   ├── workspace/               # sandbox for built-in MCP file tools
│   └── chat/
│       ├── conversations.json
│       └── messages/<conversationId>.json
└── users/, users.json           # legacy pre-workspace data, retained after migration
```

Browser IndexedDB (`workloom-preferences`) stores only UI preferences: locale, theme, general font size, deep-thinking toggle, reasoning effort, and whether the API connector onboarding guide has been shown. LoomWork does not use `localStorage` or `sessionStorage` for business data or preferences. The same data layout is used by desktop and browser modes.

Provider API keys and MCP env/headers are **plaintext local files**, protected by the operating-system account and directory permissions. They are masked in API responses and redacted from diagnostics. This is a documented v0.1 design choice; optional OS keychain integration is on the roadmap. API connector credentials are the exception: they are encrypted with AES-256-GCM and never returned. The key is generated in the local workspace unless `LOOMWORK_CONNECTOR_SECRET_KEY` supplies a stable 32-byte base64/hex value.

## Agent and MCP behavior

1. A chat request saves the user message and creates a conversation if needed.
2. The system prompt combines base instructions, metadata for enabled skills, and an internal tool-use policy whenever tools are exposed (MCP, built-in MCP, or API connectors).
3. The model can call `load_skill` (when skills are enabled), built-in MCP tools, tools discovered from connected MCP servers, and enabled API connector capabilities.
4. External MCP tools require explicit user approval unless the user opted in to auto-approve for that server. Built-in MCP approval is configured per tool: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default; saved overrides are applied to new runs. API connector operations are all enabled by default and each has its own approval switch: GET skips approval by default while all other methods require it. Approvals are single-use, memory-only, and scoped to one run. A denial is returned to the model as a tool result.
5. A run can use up to 80 model requests. Tool calls execute sequentially. Tool results are kept up to 120,000 characters for model replay and storage, and timeline previews up to 20,000 characters; results above those caps are truncated with an explicit total-character count and a hint to narrow, paginate, or filter the request. When the model stops with `finish_reason` `length` and no tool calls, the agent automatically continues from where it stopped and merges the pieces into the same reply; automatic continuations count toward the 80-request limit. Reaching the limit no longer discards the run: partial content and tool steps are saved with `limitReached: true`, and the UI asks the user to send “Continue”.
6. Stopping a run aborts the upstream request, saves any partial assistant output marked `aborted: true`, and fills missing tool results so future context replay stays valid. If nothing was generated, no empty assistant message is saved.

### MCP transports and secrets

- `stdio`: launched with the SDK's safe default environment plus explicit config; the local service's own environment is not inherited.
- `streamable-http` and `sse`: official SDK client transports with optional request headers.
- All configured env/header values are returned as a fixed mask. Editing while keeping the mask preserves the stored secret.
- Connection errors and tool errors are redacted against configured secret values and truncated.

### The internal MCP prompt policy

The reference project exposed editable “MCP prompts” — system prompt sections for tool use. LoomWork intentionally narrows this requirement: the tool-use policy is an internal server-side module (`src/server/chat/prompt-policy.ts`). It is injected only into model requests that expose MCP, built-in MCP, or API connector tools, and it is never exposed through UI, API responses, chat stream events, or persisted conversations. Runtime enforcement (approval, timeouts, iteration limits, truncation) does not rely on the prompt text. The build scan (`npm run verify:dist`) fails if the policy marker or text appears in client assets.

## API connectors (v1)

- A connector is created from an OpenAPI 3.x or Swagger 2.0 document (JSON or YAML) plus a base URL and authentication choice: none, Bearer, or a custom header. Operations become capabilities with generated tool names; every operation starts enabled.
- Each operation has **Available** and **Requires approval** switches in the connector card. Approval defaults to off for GET and on for every other HTTP method (including HEAD and read-only operations that use another method). Turning approval off for a write removes its confirmation dialog, but the agent still prepares a before/after preview, re-checks state immediately before commit, reads back for verification, and audits the change. Approval requirements are local UI/API settings and are not accepted by the built-in MCP connector tools. A one-time migration upgrades existing version-1 connector files: writes disabled by the old default become available, explicit read disables and non-default approval values are preserved, and approval defaults are derived from the HTTP method.
- Each connector appears in its own accessible tab. Selecting a tab shows only that connector's card and change audit, so writes for other connectors are not mixed in. If a connector is deleted, its audit remains under an archived **Deleted** tab with rollback disabled.
- The connector form offers **Generate with AI**. Users upload text-based files, choose a repository folder, or paste content, optionally add instructions, and see the active provider/model. Up to 40 sources (80,000 characters each, 160,000 total) are sent to the configured OpenAI-compatible model with no tools. Source blocks use random per-request markers and are declared untrusted data; the model may return an OpenAPI 3.x (3.0.3 preferred by the prompt) or Swagger 2.0 JSON object, and the result must pass the existing importer. Fenced replies with any language tag, surrounding commentary, balanced JSON objects, unfenced YAML, `//` or block comments, and trailing commas are tolerated. Replies stopped by the output length limit are continued automatically from the exact point (up to three continuations); if a non-truncated reply still lacks a usable document, one format-correction retry reuses the original sources. The review modal shows document details, warnings, raw JSON, and the nested input table; **Use this document** fills the form, **Back to edit sources** returns to the inputs, and **Discard** leaves the form unchanged. Source files and drafts are not persisted and no connector is saved automatically. PDF/Word/images and dependency/build folders are skipped.
- **Table view** is available in the form (the server parses the draft read-only) and on each saved connector card (from stored capabilities). Operation rows show method, path, purpose, read/write access, and input count; expanding a row shows flattened request parameters and JSON body fields with nesting, location, primitive/object/array types, formats/enums, required flags, and descriptions. Responses are not shown. Display is capped at 300 fields per operation and seven levels, with explicit truncation notices.
- The API connectors page opens with a four-step guide the first time the list is empty and this browser profile has not seen it; LoomWork stores the seen flag in IndexedDB and does not auto-open it again. The guide can be reopened from the Guide button. It covers the API document, connecting/testing, chat usage, and verification/rollback with a production-data caution.
- The importer resolves local `$ref`s, flattens top-level JSON object body fields into tool arguments, supports primitive path/query/header inputs, and skips unsupported operations with warnings. Multipart/file uploads, OAuth flows, GraphQL/SOAP/gRPC, cookie/formData parameters, non-JSON bodies, composed `oneOf`/`anyOf` bodies, and GET/HEAD with bodies are outside v1.
- Credentials are encrypted at rest and never returned. Base URLs must be http(s), cannot embed credentials, and redirects are disabled. Hostnames are canonicalized (including trailing-dot FQDNs) and every DNS-resolved address is checked; link-local and known cloud-metadata targets are blocked while local/private-network targets remain intentionally allowed.
- A read tool executes directly when its approval switch is off; when approval is on, it asks first and runs after approval. For a write, LoomWork takes a snapshot through a linked read-only operation and builds a before/after preview; with approval on it waits for approval, and with approval off it proceeds automatically. The commit step re-validates arguments, the capability shape, the connector endpoint/auth/credential fingerprint, and the current resource state before writing.
- After writing, LoomWork reads the resource back and classifies verification as verified, partial, unavailable, or failed. Fields absent from the read-back stay unverified. The audit entry records actor, source, fields, verification, and rollback context; credentials and private rollback arguments are not exposed by the API.
- Rollback is offered only when verification succeeded, every changed field has a comparable previous value, the connector and both capabilities still match their write-time fingerprint, and the 24-hour window has not expired. It re-checks the current values, writes the inverse arguments through the same update capability, and verifies restoration. A failed write with no verification is recorded as unconfirmed rather than as a confirmed success.
- The first live integration used the local myBlog backend: read, approved update, read-back verification, rollback, and cleanup all passed. The myBlog version tested fails its own `POST /api/blog/create` because `posts.postsId` lacks a default/auto-increment; the live test inserts and removes its own uniquely named temporary draft without changing myBlog code, schema, or existing articles.

## Built-in MCP

The MCP servers page always shows a fixed **LoomWork Built-in MCP** entry. It is in-process, its definition is not stored as an external server, and it cannot be edited, disabled, reconnected, deleted, or server-level auto-approved. Only shared built-in tool approval overrides are stored in `mcp-servers.json`. `GET /api/mcp` returns user-managed external servers in `servers` and this fixed entry in `builtin`. Each builtin tool carries a `requiresApproval` value. `PATCH /api/mcp/builtin/tools/:toolName` updates one tool's choice for the local workspace and rejects unknown tools or invalid bodies.

- **Files**: `files_list`, `files_read`, `files_write`, and `files_delete` operate only inside `<dataDir>/workspace/workspace/`. The UI shows this path. Absolute paths, traversal, and symlinks are rejected; reads/writes are UTF-8 text and bounded; reads support character offsets. Writes create missing parent folders and protect existing files unless `overwrite=true`; non-empty folder deletion requires `recursive=true`.
- **HTTP**: `http_request` supports GET/POST/PUT/PATCH/DELETE/HEAD, headers, raw or JSON object bodies, and bounded timeouts. It only accepts http(s) URLs without embedded credentials, canonicalizes trailing-dot hostnames, checks every DNS-resolved address against link-local/known metadata ranges, and does not follow redirects (3xx responses include `Location`). Responses are bounded and large bodies are truncated with metadata. Sensitive headers, query values, and JSON fields are masked in approval views and history.
- **API connectors**: `connectors_list`, `connectors_changes`, `connectors_create`, `connectors_update`, `connectors_set_enabled`, and `connectors_set_capability_enabled`. Create/update accept inline `specText` or workspace-relative `specPath`; credentials can be supplied and are redacted from approval/history. Deletion, connection testing, and connector rollback remain UI-only.
- **Skills**: `skills_list`, `skills_get`, `skills_create`, `skills_update`, `skills_set_enabled`, and `skills_delete`.
- Read-only tools (`files_list`, `files_read`, `connectors_list`, `connectors_changes`, `skills_list`, `skills_get`) skip approval by default. Writes, deletions, HTTP requests, enable/disable operations, and other changes require approval by default. Each of the 17 tools has an explicit switch on the MCP servers page; choices are saved in the shared local workspace and are applied by the existing Agent approval gate. Built-in tool names/descriptions and results are untrusted content in the internal policy. The provider is implemented under `src/server/builtin-mcp/` and the built-in entry is injected by `McpManager` without touching external-server storage.

## Skills

Skills are reusable Markdown instructions with a stable lowercase ID, title, description, and an enabled flag. A fresh local workspace's skill list starts empty: the application does not seed built-in templates. Legacy built-in records already present in local JSON are ignored and are not offered to the model. The model sees a catalog in the system prompt and calls `load_skill` on demand; the loaded instruction body appears in the tool timeline. Skills can be created, edited, enabled/disabled, deleted, imported from Markdown with frontmatter, and exported again.

## Knowledge base (intentionally not implemented)

The navigation entry and `GET /api/knowledge` endpoint exist and return a planned/unavailable status. No ingestion, search, or memory tool is exposed. The planned phases and memory design are described in the AI workbench plan: JSON metadata plus IndexedDB (or server-side object storage in an enterprise deployment), local retrieval with citations, inspectable and deletable memories, and explicit user consent before remembering anything.

## Internationalization

- Dictionaries: `src/client/locales/zh-CN.ts` and `en-US.ts`, with a compile-time shape check and a Vitest test for key and placeholder parity.
- Every static UI label, empty state, button, warning, error message, ARIA label, and notification is localized.
- Server errors return stable codes; the client maps codes to localized text.
- Language can be switched in **Display & general**, opened from the **Settings** row below Knowledge; the top-bar switcher has been removed. Switching is immediate, updates `<html lang>`, and persists in IndexedDB.
- Date/time and number formatting use `Intl`.

## API summary

All routes are direct local routes with no sign-in or session check. Mutations are rejected when `Origin` is cross-site or `Sec-Fetch-Site: cross-site`, and Host headers must be in the allowlist.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health and version |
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
| POST | `/api/connectors/inspect` | Parse `specText` read-only and return operations, nested inputs, and types without saving |
| POST | `/api/connectors/generate` | Convert uploaded/pasted text sources into an OpenAPI 3.x or Swagger 2.0 draft with the active model; validates and returns a preview and `specText`, saving neither sources nor a connector |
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
- Automated coverage includes the direct local workspace (removed auth endpoints return 404, providers and skills are shared across clients without cookies, no session or auth files are created, loopback-only binding unless explicitly overridden, atomic migration of the most recently used legacy profile), atomic persistence, SSE parsing, a stalled model stream timing out with `MODEL_TIMEOUT`, a stalled local API request timing out with `REQUEST_TIMEOUT`, real stdio/Streamable HTTP/SSE MCP servers, approvals/denials/auto-approve, cancellation, model errors, connector import, capability defaults/migration and approval-bound writes, approval-gated GET calls, approval-free writes, verification/rollback and rollback blockers, AI connector-document inspection/generation (nested preview, active model, no tools, untrusted-source prompt, Swagger 2.0 output with a jsonc fence/comments/trailing commas, automatic continuation, one format-correction retry, invalid/empty replies, missing model, source-size limits, no automatic save, custom client timeout), built-in MCP file/HTTP/connector/skill tools with shared per-tool approval defaults, saved overrides, reload persistence, read-only auto-execution, mutating approval and redaction, i18n parity, font-size preference normalization, and absence of forbidden browser storage. The default suite is 18 test files and 88 tests (87 pass, 1 optional live-myBlog test skipped).
- `npm run test:ui`: headless Chrome smoke using a dedicated profile and generated data; the app opens without a login page or account controls. It covers the model settings page (test, save, masked saved API key, change/cancel), the welcome capabilities and suggested prompts, the MCP settings page with the fixed built-in MCP card (no server-level enable/edit/delete controls; 17 tool approval switches with read-only/high-risk defaults, a persisted toggle and restore) and a real stdio tool/approval, the automatic API connector guide (skip, reload, confirm no automatic reopening, reopen and step through all four steps), **Generate with AI** (two text files plus an ignored image, pasted content, instructions, active-model display, nested review table/types/indentation, raw JSON, back-to-edit, explicit **Use this document**, nothing applied before confirmation), the form **Table view**, discard via form cancel, API connector import/test, capability defaults (all available, GET no approval, other methods approval) with both switches toggled off and back on, the saved connector **Table view** (types, descriptions, missing-description dash, nested fields), two connectors with tab-isolated cards and audits, the skills settings page (empty for a fresh workspace), the knowledge page, the sidebar Settings row and its Knowledge divider, removal of the header language switcher, styled select controls, the appearance page (light/dark theme, CN/EN language, font presets and custom sizes, invalid custom input), appearance persistence across reload, a real approval, language switching from Settings, a fresh browser context without cookies that sees the same shared local data, and a mobile viewport. All six sidebar entries are asserted to render as `role=region` pages inside the right content area without a modal backdrop or dialog, with the active entry marked in the sidebar; direct page-to-page switching and a mobile settings page (drawer closes, header keeps the sidebar toggle) are also checked. A later connector pass covers a before/after approval preview, verified commit, tab-scoped audit entries, and rollback from the UI. Screenshots are written to `docs/assets`: the English set used by `README.md` plus a matching Chinese-language set (`*-zh.png`, including `chat-zh.png`) used by `README.zh-CN.md`. The Electron smoke also switches the real desktop shell to Chinese and writes `desktop-chat-zh.png`.
- `npm run test:myblog`: optional live integration against a local myBlog backend, gated by `LOOMWORK_MYBLOG_LIVE=1`. It signs an in-memory token from that backend's local secret, imports its API document, reads a temporary article, updates its title through approval and verification, rolls back, and removes the temporary row.
- `npm run test:electron`: Playwright launches the real Electron app and verifies the embedded loopback service, the preload bridge, and the chat shell opened directly into the local workspace without sign-in controls. It requires prior `desktop:build` and a display (use Xvfb on headless Linux).

Security boundaries that users and operators must understand:

- model provider keys and MCP configuration are plaintext at rest; API connector credentials are encrypted with a local workspace key or an optional environment key and are not returned;
- MCP servers are trusted local software/endpoints and are not sandboxed beyond environment filtering, timeouts, redaction, and approvals;
- the built-in MCP cannot be edited, disabled, deleted, or server-level auto-approved. Its per-tool approval choices are shared local controls: read-only tools default to no approval, and a user may exempt high-risk tools. Its workspace file tools reject absolute paths, traversal, and symlinks and only handle bounded UTF-8 text; its HTTP tool canonicalizes hostnames, checks DNS-resolved addresses, blocks link-local/metadata targets and does not follow redirects;
- sensitive built-in tool arguments (connector credentials and sensitive HTTP headers/query/JSON fields) are masked in approval views, tool timelines, and persisted history, while execution uses the real arguments;
- API documents and endpoints are trusted input. Imported tool names/descriptions are treated as untrusted by the internal prompt policy, and connector writes are approval-bound with read-back verification limits. **Generate with AI** sends only the selected sources to the configured model provider, uses nonce markers and untrusted-data instructions, has no tools, and does not persist sources or drafts; accepted output still passes the importer and needs a manual connector save;
- connector base URLs canonicalize hostnames and check DNS-resolved addresses against link-local/known metadata ranges, block redirects, and intentionally allow local/private-network API targets;
- there is no sign-in or authorization layer. Anyone who can open the app or reach the HTTP service has full access to the shared local workspace; keep it on loopback and do not expose it to the internet. Binding beyond loopback requires the explicit `WORKLOOM_ALLOW_REMOTE=true` opt-in and a separate trusted network boundary;
- the Electron renderer is sandboxed and isolated; do not add arbitrary IPC, disable the sandbox, or enable Node integration in the renderer;

## AI workbench plan in one paragraph

The [executable workbench plan](../zh-CN/03-ai-workbench-plan.md) turns the v0.1 foundation into a governed enterprise workbench without starting with autonomous high-risk writes. It recommends a 2-week foundation phase, a 5-week read-only + draft pilot on one middle-platform domain with 10–20 users, and a 7-week controlled-write rollout for 30–50 users before scaling. The core artifacts are task-oriented Action Contracts, deterministic policy decisions (RBAC/data scope/redaction/risk), action-bound approvals, dry-run previews, idempotent commits, verification and compensation tools, audit traces, evaluation gates, and opt-in persistent memory. The plan also makes deployment trade-offs explicit: the community edition remains local JSON/IndexedDB; an enterprise gateway is recommended for centralized SSO, audit, and approvals when write operations go live. The implemented local connector slice covers the API-document-import → read/write tools → preview/approval → verification/audit → limited rollback path; it is not an enterprise policy engine or an idempotent team gateway.

## License

Apache License 2.0. LoomWork is an independent implementation inspired by `qqqsdx/chat-desktop` (AGPL-3.0); no source code, interface copy, skill text, or prompt text from that project is copied. The interaction alignment covers the desktop shell, sidebar, welcome area, composer, and settings area; per a later user request, the six sidebar configuration entries now render as pages in the right content area while approvals and confirmations remain dialogs; attachments, voice, recruitment/resume features, and built-in MCP servers from the reference project are not included.
