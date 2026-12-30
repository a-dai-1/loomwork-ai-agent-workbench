# Security Policy

## Supported versions

Security fixes are applied to the latest release on the `main` branch. The current supported line is **0.1.x**.

## Reporting a vulnerability

Please report security issues **privately** to the project maintainers through GitHub's private vulnerability reporting / Security Advisory channel once the repository is hosted, or by contacting a maintainer directly. Do not open a public issue containing exploit steps, secrets, or personal data.

Useful reports include:

- the affected version and commit;
- a minimal reproduction or proof of concept;
- the security boundary you believe is crossed (for example: cross-user access, API key disclosure, MCP approval bypass, prompt-policy leak, CSRF);
- any suggested mitigation.

Maintainers aim to acknowledge a report within three business days, agree on a disclosure timeline, and credit reporters who wish to be named. Please allow a reasonable remediation window before public disclosure.

## Scope

In scope:

- authentication, session, Origin/Host/CSRF handling in the local service;
- cross-user data isolation for providers, MCP servers, skills, conversations, runs, and approvals;
- disclosure of model API keys, MCP env/header values, GitHub or Google access tokens, or session tokens through APIs, logs, stream events, or stored messages;
- bypassing MCP tool approval or the per-server auto-approve policy, including cross-user manipulation of built-in tool approval overrides;
- bypassing the built-in MCP approval-policy enforcement, editing/disabling/removing the fixed built-in MCP entry, or causing its workspace file tools to read/write outside the per-user workspace (absolute paths, traversal, symlinks);
- built-in `http_request` access to link-local/cloud-metadata hosts or credential disclosure through persisted tool arguments;
- exposing the internal MCP policy or system prompts through client assets, API responses, stream events, or conversation storage;
- arbitrary file read/write through conversation IDs, storage keys, or connector configuration;
- injection or confusion that leads to unintended local command execution beyond the user-configured MCP server itself.
- Electron shell issues: enabling Node integration or disabling the sandbox, weakening the preload bridge to expose arbitrary IPC/filesystem/command capability, bypassing the external-link, Google-auth-origin, permission-request, or cross-origin navigation handlers, or escaping the local service's Host/Origin/session checks through the desktop window.

Out of scope / known design constraints:

- **Local plaintext secrets.** Provider API keys and MCP env/headers are stored in local JSON by design for v0.1. An attacker with read access to the user's OS account or data directory can read them. Protect the operating-system account and data directory.
- **MCP server trust.** Connecting a stdio server or trusted HTTP endpoint intentionally grants that server the code execution or network access you configured. LoomWork does not sandbox arbitrary MCP servers beyond environment filtering, timeouts, secret masking, and approval gates.
- **Built-in MCP scope.** The fixed built-in MCP is deliberate local functionality, not a sandbox for arbitrary user code. Its file tools are confined to `<dataDir>/users/<storageKey>/workspace/` and reject symlinks and non-UTF-8 files. Its HTTP tool intentionally allows local/private-network targets but canonicalizes hostnames, checks every DNS-resolved address, blocks link-local/known cloud-metadata addresses and does not follow redirects. The built-in entry cannot be edited/disabled/deleted or server-level auto-approved. Its per-tool approval settings are a deliberate, user-scoped control; read-only tools skip approval by default and users can also exempt a high-risk tool, so those overrides are part of the effective security policy.
- **Local preview mode.** `WORKLOOM_AUTH_MODE=demo` is explicitly an insecure evaluation mode with fixed profiles. It must not be exposed to untrusted networks. Deployments using it are out of scope.
- **Denial of service by a local user.** The service is a single-user local process bound to loopback by default; a local user can consume their own resources, memory, or MCP connections.
- **Model provider behavior.** Outputs, data handling, and availability of third-party model APIs and MCP servers are outside LoomWork's control. Review your provider's data policy before sending sensitive data.
- **The knowledge base.** v0.1 intentionally has no ingestion or retrieval. There is no knowledge-base attack surface yet; reports about this placeholder are not security issues.

## Security model (summary)

- Bind to loopback by default. Host, Origin, and `Sec-Fetch-Site` checks protect against DNS rebinding and cross-site mutations. Do not expose the service directly to the internet.
- GitHub Device Flow is used instead of a client secret. The browser never receives the `device_code`; the GitHub access token is kept in memory only for profile lookup. When GitHub is unconfigured, the login page can submit a validated public Client ID to `PUT /api/auth/github/config`. The route exists only in GitHub auth mode, is rejected once a Client ID is configured, and atomically writes `<dataDir>/auth-config.json` (schema version 1). A non-empty `GITHUB_CLIENT_ID` environment variable takes precedence. The file stores no client secret or access token.
- Chrome / Google sign-in uses OAuth 2.0 Authorization Code + PKCE (S256) with a loopback callback (`/api/auth/google/callback`) and single-use, unguessable state. The original LoomWork page polls `/api/auth/google/poll`; the callback page in the system browser never sets a LoomWork session cookie or receives the Google access token. Google access tokens stay in memory only for one userinfo lookup and are never persisted or returned to the browser. `GOOGLE_CLIENT_SECRET` is optional, read only from local environment/`.env`, never put in the authorization URL, API responses, logs, or user data. Users and data are keyed by the immutable Google `sub`.
- Session cookies are HttpOnly and SameSite=Lax. `sessions.json` stores only SHA-256 token hashes. Enable `WORKLOOM_COOKIE_SECURE=true` whenever the app is served over HTTPS.
- All user data is resolved from the session on the server; client-provided user IDs or file paths are never trusted. Conversation IDs are UUID-validated and joined beneath the user root.
- External MCP tools require approval unless the user explicitly enables auto-approve for that server. Approvals are single-use and bound to the run's owning user.
- Built-in MCP approvals are stored per tool for the owning user: read-only tools skip approval by default, while writes, deletions, network requests, and other changes require approval by default. Users can override each tool in MCP settings; the API requires the signed-in owner and validates the tool name. API connector writes always require approval and have no auto-approve setting. Built-in MCP file tools resolve paths beneath the per-user workspace and reject absolute paths, traversal, and symlinks; `http_request` restricts schemes/embedded credentials, canonicalizes trailing-dot hostnames, checks all DNS-resolved addresses against link-local/known cloud-metadata ranges (including IPv4-mapped IPv6), disables redirect following, and bounds request/response sizes. Connector requests apply the same DNS-aware metadata guard; local and private-network targets remain intentionally allowed.
- Connector credentials and sensitive built-in HTTP arguments (headers, query values, JSON fields) are masked in approval views, tool timelines, and persisted conversation history. Execution uses the original model-provided values and never writes the raw credential arguments into chat history.
- Stdio MCP servers receive only the SDK's safe default environment plus explicit config; secrets are masked in API responses and redacted from diagnostics.
- Internal MCP tool policy is server-side only. The client distribution is scanned to ensure it does not contain the policy marker or text.
- The Electron main process starts the same local service bound to a random loopback port. The window uses `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`; the preload exposes only frozen runtime metadata, external links are opened by the system browser, and cross-origin navigation is blocked. Renderer permission requests and permission checks are denied by default; only `clipboard-sanitized-write` from the trusted application origin is allowed. Only an authorization URL for the official `https://accounts.google.com` origin (or an explicitly configured `GOOGLE_AUTH_BASE` origin) with path `/o/oauth2/v2/auth` is handed to the installed Chrome executable; all other window-open URLs go through the normal http(s) external-link handler. Chrome launch passes only the validated URL as a single argument, never through a shell. The desktop shell does not bypass API authentication or CSRF/Host checks.
- The desktop app can be run from source or as unsigned Windows (NSIS/zip) and macOS (dmg/zip) packages built with `npm run dist:win` / `npm run dist:mac`. No code-signed or notarized release, Linux package, or auto-update channel exists yet. Verify the source and checksums of any unsigned artifact you download and build or launch releases only from trusted sources.
- Release packages contain no OAuth client secrets, provider API keys, signing certificates, or publishing tokens. Google credentials and environment overrides are supplied outside the package through process environment variables or a working-directory `.env`; a public GitHub Client ID may be saved from the login page to `<dataDir>/auth-config.json`. Never place real credentials in the repository, installer, or a shared build.

## Hardening checklist for operators

- Keep `WORKLOOM_HOST=127.0.0.1` unless you have a specific reason and a reviewed network boundary.
- Use HTTPS (reverse proxy) and `WORKLOOM_COOKIE_SECURE=true` for team or remote access.
- Never enable demo mode in production.
- Run only trusted builds obtained from the official repository; review the Electron preload and main-process code before distributing a custom build. Do not set `LOOMWORK_DEV_SERVER_URL` or `LOOMWORK_OPEN_DEVTOOLS` in production.
- Use OS-level disk encryption and strict account permissions for the data directory.
- Review connected MCP servers and auto-approve settings regularly. Prefer read-only tools and least-privilege tokens.
- Back up the data directory securely. Do not include it in source control or bug reports.

Thank you for helping keep LoomWork and its users safe.
