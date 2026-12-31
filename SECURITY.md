# Security Policy

## Supported versions

Security fixes are applied to the latest release on the `main` branch. The current supported line is **0.1.x**.

## Reporting a vulnerability

Please report security issues **privately** to the project maintainers through GitHub's private vulnerability reporting / Security Advisory channel once the repository is hosted, or by contacting a maintainer directly. Do not open a public issue containing exploit steps, secrets, or personal data.

Useful reports include:

- the affected version and commit;
- a minimal reproduction or proof of concept;
- the security boundary you believe is crossed (for example: cross-site request acceptance, API key disclosure, MCP approval bypass, prompt-policy leak, or path traversal);
- any suggested mitigation.

Maintainers aim to acknowledge a report within three business days, agree on a disclosure timeline, and credit reporters who wish to be named. Please allow a reasonable remediation window before public disclosure.

## Scope

LoomWork is a **single-user local application with no sign-in or authorization layer**. Running it inside your operating-system account is the trust boundary. Opening the app, or reaching its loopback HTTP service, grants full access to the shared local workspace by design.

In scope:

- Origin/Host/`Sec-Fetch-Site` handling and DNS-rebinding protections in the local service;
- accidental exposure of the service beyond loopback without the explicit remote opt-in;
- disclosure of model API keys, MCP env/header values, connector credentials, or internal approval data through APIs, logs, stream events, or stored messages;
- bypassing MCP tool approval or auto-approve settings, including manipulating the shared built-in tool approval overrides;
- bypassing built-in MCP approval enforcement, editing/disabling/removing the fixed built-in MCP entry, or causing its file tools to read/write outside the local workspace sandbox (absolute paths, traversal, symlinks);
- built-in `http_request` access to link-local/cloud-metadata hosts or credential disclosure through persisted tool arguments;
- exposing the internal MCP policy or system prompts through client assets, API responses, stream events, or conversation storage;
- arbitrary file read/write through conversation IDs or connector configuration;
- injection or confusion that leads to unintended local command execution beyond the user-configured MCP server itself;
- Electron shell issues: enabling Node integration or disabling the sandbox, weakening the preload bridge to expose arbitrary IPC/filesystem/command capability, bypassing external-link, permission-request, or cross-origin navigation handlers, or escaping the local service's Host/Origin checks through the desktop window.

Out of scope / known design constraints:

- **No sign-in or account isolation.** Login, accounts, sessions, cookies, GitHub Device Flow, and per-user profiles were removed by product decision. Anyone who can use the operating-system account, open the app window, or reach the local service can use every configured model, tool, connector, and the built-in file workspace. This is the intended model, not an authentication bypass.
- **Remote exposure.** The service binds to loopback by default. Binding to a non-loopback address requires `WORKLOOM_ALLOW_REMOTE=true`; deployments that opt in are responsible for an external trusted network boundary, transport security, and access control. LoomWork provides none of those.
- **Local plaintext secrets.** Provider API keys and MCP env/headers are stored in local JSON by design. An attacker with read access to the user's OS account or data directory can read them. Protect the operating-system account and data directory.
- **Legacy account data.** Directories from earlier builds (`users/`, `users.json`, `sessions.json`, `auth-config.json`) are retained after migration as a backup. They are no longer read as active configuration, but may contain old account identifiers, session hashes, or public OAuth configuration. Remove them manually if you do not need the backup.
- **MCP server trust.** Connecting a stdio server or trusted HTTP endpoint intentionally grants that server the code execution or network access you configured. LoomWork does not sandbox arbitrary MCP servers beyond environment filtering, timeouts, secret masking, and approval gates.
- **Built-in MCP scope.** The fixed built-in MCP is deliberate local functionality, not a sandbox for arbitrary user code. Its file tools are confined to `<dataDir>/workspace/workspace/` and reject symlinks and non-UTF-8 files. Its HTTP tool intentionally allows local/private-network targets but canonicalizes hostnames, checks every DNS-resolved address, blocks link-local/known cloud-metadata addresses and does not follow redirects. The built-in entry cannot be edited/disabled/deleted or server-level auto-approved. Its per-tool approval settings are shared locally by design; read-only tools skip approval by default and users can also exempt a high-risk tool, so those overrides are part of the effective security policy.
- **Denial of service by a local user.** The service is a single-user local process; a local user can consume their own resources, memory, or MCP connections.
- **Model provider behavior.** Outputs, data handling, and availability of third-party model APIs and MCP servers are outside LoomWork's control. This includes the API-document source text you choose to analyze with **Generate with AI**. Review your provider's data policy before sending sensitive data.
- **The knowledge base.** v0.1 intentionally has no ingestion or retrieval. There is no knowledge-base attack surface yet; reports about this placeholder are not security issues.

## Security model (summary)

- Bind to loopback by default. Host, Origin, and `Sec-Fetch-Site` checks protect against DNS rebinding and cross-site mutations. Non-loopback binding requires the explicit `WORKLOOM_ALLOW_REMOTE=true` opt-in. Do not expose the service directly to the internet.
- There is no server-side sign-in, session cookie, or per-user data resolution. Every request operates on the same `<dataDir>/workspace/`; client-provided file paths are never trusted. Conversation IDs are UUID-validated and joined beneath the workspace root.
- External MCP tools require approval unless the user explicitly enables auto-approve for that server. Approvals are single-use and tied to an in-memory run.
- Built-in MCP approvals are stored per tool for the shared workspace: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. Users can override each tool in MCP settings; the API validates the tool name. API connector operations are all enabled by default and have a per-operation approval switch: GET skips approval by default while all other methods require it. Approval requirements are local UI/API settings only and are not accepted by built-in MCP tools, so the model cannot disable them. Writes with approval enabled wait for explicit approval; writes with approval disabled are still previewed, re-checked before commit, read back for verification, and audited. Built-in MCP file tools resolve paths beneath the local workspace sandbox and reject absolute paths, traversal, and symlinks; `http_request` restricts schemes/embedded credentials, canonicalizes trailing-dot hostnames, checks all DNS-resolved addresses against link-local/known cloud-metadata ranges (including IPv4-mapped IPv6), disables redirect following, and bounds request/response sizes. Connector requests apply the same DNS-aware metadata guard; local and private-network targets remain intentionally allowed.
- Connector credentials and sensitive built-in HTTP arguments (headers, query values, JSON fields) are masked in approval views, tool timelines, and persisted conversation history. Execution uses the original model-provided values and never writes the raw credential arguments into chat history.
- Stdio MCP servers receive only the SDK's safe default environment plus explicit config; secrets are masked in API responses and redacted from diagnostics.
- Internal MCP tool policy is server-side only. The client distribution is scanned to ensure it does not contain the policy marker or text.
- AI API document generation sends only the sources the user selected to the currently configured model provider. Source blocks use per-request random markers and are declared untrusted data; the generator has no tools, is instructed to ignore embedded instructions and omit credential-bearing headers, and its OpenAPI 3.x or Swagger 2.0 output must pass the existing importer before it can be used. Automatic continuation and the single format-correction retry reuse the same untrusted source prompt, tool-free request settings, and aborted request signal. LoomWork does not persist source files or the draft in the workspace; only a document explicitly accepted in the review modal is placed into the connector form. Files under dependency/build folders and binary formats such as PDF/Word/images are skipped by the client, and the server enforces file-count, per-source, and total character limits.
- The Electron main process starts the same local service bound to a random loopback port. The window uses `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`; the preload exposes only frozen runtime metadata, external links are opened by the system browser, and cross-origin navigation is blocked. Renderer permission requests and permission checks are denied by default; only `clipboard-sanitized-write` from the trusted application origin is allowed. The desktop shell does not bypass CSRF/Host checks.
- The desktop app can be run from source or as unsigned Windows (NSIS/zip) and macOS (dmg/zip) packages built with `npm run dist:win` / `npm run dist:mac`. No code-signed or notarized release, Linux package, or auto-update channel exists yet. Verify the source and checksums of any unsigned artifact you download and build or launch releases only from trusted sources.
- Release packages contain no provider API keys, connector credentials, signing certificates, or publishing tokens. Configuration is created in the local workspace at runtime; environment overrides such as `WORKLOOM_DATA_DIR` are supplied outside the package. Never place real credentials in the repository, installer, or a shared build.

## Hardening checklist for operators

- Keep `WORKLOOM_HOST=127.0.0.1`. Set `WORKLOOM_ALLOW_REMOTE=true` only if you fully understand that the app has no sign-in and you have a separate trusted access boundary.
- Protect the operating-system account and the data directory; use full-disk encryption and strict file permissions. The app's JSON files include plaintext provider API keys and MCP secrets.
- Keep the local workspace and its backups private. Delete legacy `users/`, `users.json`, `sessions.json`, and `auth-config.json` from earlier builds only after confirming the migrated workspace is sufficient.
- Run only trusted builds obtained from the official repository; review the Electron preload and main-process code before distributing a custom build. Do not set `LOOMWORK_DEV_SERVER_URL` or `LOOMWORK_OPEN_DEVTOOLS` in production.
- Review connected MCP servers and auto-approve settings regularly. Prefer read-only tools and least-privilege tokens.
- Back up the data directory securely. Do not include it in source control or bug reports.

Thank you for helping keep LoomWork and its users safe.
