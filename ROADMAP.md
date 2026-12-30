# LoomWork Roadmap

This roadmap describes direction, not commitments. Items move when acceptance criteria and security reviews are satisfied.

## v0.1.0 — Local-first Agent foundation (released 2026-12-29)

- GitHub Device Flow identity and per-user local workspaces
- OpenAI-compatible model providers, streaming chat, tool calls, reasoning effort
- MCP stdio / Streamable HTTP / SSE, approvals, auto-approve opt-in, secret masking
- Internal MCP tool policy (not exposed)
- Skills CRUD, localized templates, Markdown import/export, on-demand loading
- Knowledge base entry marked in development
- Bilingual zh-CN / en-US UI, local JSON + IndexedDB persistence
- Open-source governance, CI, automated tests, browser smoke test, docs

See [CHANGELOG.md](./CHANGELOG.md) for details.

## v0.1.x — Electron desktop shell and API connector v1 (in development, Unreleased)

- Electron 45 desktop shell that starts the same local service on a loopback port; browser mode retained.
- Dark, reference-aligned interaction: top bar, conversation sidebar, welcome suggestions, composer toolbar, and settings pages rendered in the right content area.
- Real Electron smoke test, desktop build scripts, and updated documentation.
- Browser-level GitHub Device Flow login smoke test against a local fake upstream.
- First-run GitHub sign-in setup on the login page: when no Client ID is configured, the form validates the public Client ID, saves it atomically to `<dataDir>/auth-config.json`, and enables Device Flow immediately; a non-empty `GITHUB_CLIENT_ID` environment value takes precedence.
- Electron-level GitHub Device Flow login smoke test covering the system-browser verification link, single-window behavior, automatic sign-in, and reload persistence.
- Appearance & general settings: a distinct sidebar **Settings** row below the Knowledge divider, light/dark themes, CN/EN language selection, and general font size presets plus custom sizes, persisted locally; the header language switcher is removed.
- Right-side settings pages: Models, MCP servers, Skills, API connectors, Knowledge, and Display & general open from the sidebar into the right content area instead of modal dialogs. The sidebar stays visible and highlights the active entry; each page has a header with the sidebar toggle and back navigation plus pinned footer actions. Back to chat, New conversation, or selecting a conversation returns to chat; on mobile the navigation drawer closes when a page is chosen. Approvals, delete confirmations, and rollback confirmations remain dialogs.
- Timeout hardening: model requests and streams stop after 60 seconds without data and emit a localized `MODEL_TIMEOUT` error; ordinary client API requests time out after 60 seconds with `REQUEST_TIMEOUT`; GitHub sign-in reports an unreachable-upstream network hint instead of a generic loading failure. Streaming answers and approval waits remain unaffected by the ordinary API timeout.
- Chrome / Google sign-in as a second identity provider alongside GitHub Device Flow: Google OAuth 2.0 Authorization Code + PKCE with a loopback callback, one-time state, server-side token exchange, original-page polling, immutable Google `sub` data scoping, and system Chrome launch for authorization. Real Google sign-in requires the operator to create a Google Cloud Desktop OAuth client and set `GOOGLE_CLIENT_ID` (plus `GOOGLE_CLIENT_SECRET` if their client requires it); no Google credentials are shipped.
- Skills start empty: built-in templates and first-use seeding are removed; legacy built-in records are ignored and only user-created or imported skills are available.
- Real GitHub authorization remains to be exercised with a deployment's public Client ID.
- API connector v1: generic OpenAPI 3.x / Swagger 2.0 (JSON/YAML) import, encrypted local credentials, test connections, read tools, opt-in write tools, approval previews, pre-write state checks, read-back verification, audit, and limited-time rollback. Verified against a local myBlog backend with a real article update, verification, rollback, and cleanup. Connectors appear in per-connector tabs; each tab shows only that connector's card and change audit, and deleted connectors retain an archived audit tab with rollback disabled.
- API connector onboarding: a four-step guide that opens automatically only once per browser profile, with the seen flag persisted in IndexedDB and the guide reopenable from the connector settings page, plus refreshed zh-CN/en-US copy for setup, tabs, write approval, verification, rollback, and production-data cautions.
- Built-in local MCP: a fixed, non-editable in-process server with per-tool approval settings for per-user workspace file CRUD, bounded HTTP requests, API connector management, and skill management. Read-only tools default to no approval; writes, deletions, network requests, and other changes require approval by default. Sensitive arguments are redacted from approval views and persisted history.

See [CHANGELOG.md](./CHANGELOG.md) and [ADR-0005](./docs/adr/0005-electron-desktop-shell.md).

## v0.2 — Persistent memory

- Knowledge base capture: text and Markdown import, local storage layout (`JSON` metadata + IndexedDB/blob pages).
- Retrieval with visible citations and source management.
- Explicit "remember this" flow: show what will be stored, inspect, edit, delete, and expire memories.
- A read-only knowledge retrieval tool, disabled until a user opts in and adds sources.
- Evaluation set for retrieval quality and a privacy review before enabling memory tools.

## v0.3 — Distribution and ecosystem

- Code signing and notarization for the Windows/macOS packages (unsigned NSIS/zip and dmg/zip builds are available now), Linux installers, auto-update, and system tray for the Electron shell.
- Safer OS keychain integration for provider keys, as an optional enhancement to local JSON.
- MCP resources and prompt-discovery interoperability, OAuth for remote MCP servers, and clearer tool capability annotations.
- SSE MCP end-to-end coverage and broader cross-browser visual regression tests.

## v1.0 — Governed AI workbench (pilot-driven)

Based on [the AI workbench plan](./docs/zh-CN/03-ai-workbench-plan.md):

- Enterprise SSO (OIDC/SAML) and delegated, least-privilege credentials.
- API connector platform beyond the shipped v1 slice: protocol adapters, multiple shared connector instances, policy packs/RBAC, idempotency, configurable verification mappings, team gateway, and enterprise onboarding. Product operations are a reference domain pack, not a hard-coded scope. See [the API middle-platform automation proposal](./docs/zh-CN/05-api-middle-platform-automation-plan.md).
- Task-oriented enterprise connectors with Action Contracts, dry-run previews, idempotent commits, verification, and compensation.
- Policy engine, action-bound approvals, four-eyes approvals for high-risk operations, quotas, and a kill switch.
- Audit timeline, trace IDs, evaluation pipelines, and red-team regression gates.
- Shared organizational knowledge plus opt-in personal memory.
- Explicit deployment choice: local-assisted pilot versus enterprise gateway for centralized audit and approval.

## How to influence the roadmap

Open a feature proposal that names the user problem, the requirement area, the security boundary, and the acceptance evidence you can help produce. High-impact proposals with a concrete pilot partner and test data are prioritized.
