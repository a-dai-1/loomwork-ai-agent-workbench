# Contributing to LoomWork

Thanks for considering a contribution. LoomWork is local-first software: correctness, user isolation, and predictable security boundaries matter more than adding surface area quickly.

## Before you start

- Read the [product specification](./docs/zh-CN/01-product-spec.md) and [engineering standards](./docs/zh-CN/02-engineering-standards.md). They are currently in Simplified Chinese; concise English summaries are welcome.
- For a bug, open an issue with reproducible steps and environment details. Do **not** include API keys, tokens, cookies, personal data, or unredacted user files.
- For a security vulnerability, follow [SECURITY.md](./SECURITY.md) instead of opening a public issue.
- For a larger feature, open a proposal first that names the requirement IDs it affects and the security boundary it changes.

## Development setup

Requirements: Node.js 22.12+, npm 10+, and a desktop session for Electron (use Xvfb on headless Linux). A modern browser is only needed for browser mode and the browser smoke test. Git is recommended for normal contribution workflow.

```bash
npm ci
npm run dev:demo        # Electron development window with two local preview profiles
```

The browser workbench remains available: `npm run dev:web:demo` (Vite + API at http://localhost:5173) or `npm run build && npm run start:demo` (single service at http://127.0.0.1:8787). To run the built desktop app: `npm run desktop:build && npm run desktop:start:demo`.

To build distributable packages, run `npm run dist:win` on Windows (x64 NSIS installer + zip) or `npm run dist:mac` on macOS (x64 and arm64 dmg + zip; the macOS build must run on macOS). Outputs go to the git-ignored `release/` directory and are unsigned by default. Configure signing/notarization only through environment variables in the release environment, and do not commit certificates, credentials, `.env`, or installer output. See [packaging in the README](./README.md#6-package-windows-and-macos-builds) for artifacts, optional download mirrors, and runtime configuration of installed builds.

If the Electron binary installed under `node_modules` cannot run from your workspace, set `LOOMWORK_ELECTRON_PATH` in `.env` (or the environment) to a trusted Electron 45 executable. The desktop launcher and all Electron smoke tests read the same override. On Windows, keep that runtime under an ASCII-only path when the checkout path contains non-ASCII characters. Port `8787` is shared by the development API and browser single-service mode, so stop an older LoomWork server before starting another one.

To test GitHub sign-in locally, run `npm run dev` (desktop) or `npm run dev:web` (browser) with `GITHUB_CLIENT_ID` unset/empty and use the login-page setup form; the public Client ID is saved to `<dataDir>/auth-config.json` and applied immediately. Alternatively, copy `.env.example` to `.env` and set `GITHUB_CLIENT_ID` to an OAuth App with Device Flow enabled; a non-empty environment value takes precedence. Do not commit `.env`, a real `auth-config.json`, or any client secret. The repository ships no Client ID or client secret.

## Quality gates

Run before opening a pull request:

```bash
npm run check
```

This runs:

1. `typecheck` for the client and server/electron/test projects;
2. ESLint;
3. Prettier format check;
4. Vitest unit and integration tests;
5. production web/server builds and the Electron main/preload build;
6. `verify:dist`, which confirms the internal MCP policy is absent from client assets, present in the local server and Electron bundles, and that the Electron entry/preload files exist.

For UI changes, after a build, also run `npm run test:ui` when Chrome/Chromium is available (set `CHROME_PATH` if needed) and inspect the screenshots in `docs/assets`. Changes to the login page must also run `npm run test:github-ui` and `npm run test:google-ui`, which drive both providers against local fake upstreams. For desktop-shell changes, run `npm run test:electron` in a graphical environment (after `npm run desktop:build`; use Xvfb on headless Linux); changes to desktop login or external-link handling must also run `npm run test:electron:github` and `npm run test:electron:google`. All smoke tests use isolated data directories and local upstreams and must not contact real external services.

Packaging changes must also build the matching `dist:win` or `dist:mac` artifacts on the target OS and launch the packaged application. Code signing and notarization are validated only in the release environment.

## What a good change looks like

- **Stay inside the architecture.** Client code talks only to `/api`; server routes validate input, call services, and return stable error codes. Shared pure types live in `src/shared`.
- **Never trust client-supplied identity.** All user resources are scoped by the server-authenticated user. Return `404` for another user's resource rather than confirming that it exists.
- **Secrets are write-only.** Never return API keys or MCP env/header values. Redact configured secrets from errors. Do not log request bodies, cookies, or credentials.
- **Local data stays local.** Durable server data is per-user JSON with atomic writes. UI preferences belong in IndexedDB. Do not add `localStorage`/`sessionStorage` usage or a cloud database.
- **Keep the desktop shell thin and safe.** The Electron main process only assembles and starts the embedded service and window. Keep `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`. The preload exposes static runtime metadata only; new desktop capabilities need a minimal, allowlisted IPC design with a threat note and tests. Renderer code still talks only to the same-origin `/api`. External links open in the system browser; do not load remote content in the window.
- **Keep the internal policy internal.** Do not add UI or API routes for MCP prompt configuration. No system prompt or policy text may enter responses, stream events, or stored messages. Runtime controls (approval, timeouts, limits, truncation) must enforce the policy.
- **Update both languages.** Add keys to both `src/client/locales/zh-CN.ts` and `en-US.ts`; keep placeholders identical. Do not hard-code user-facing copy in components. Settings open as pages in the right content area from the sidebar footer; tool approvals, delete confirmations, and rollback confirmations remain dialogs. Keep new UI in that interaction model unless the product specification changes.
- **Add tests at the right level.** Pure logic needs unit tests. New API/auth/MCP behavior needs integration tests with local fake upstreams; MCP tool behavior should use a real SDK server fixture. Tests must not access the internet.
- **Keep the UI accessible.** Use semantic labels, visible focus, `aria-label` for icon buttons, and respect reduced-motion preferences.
- **Do not copy AGPL code.** The reference project is acknowledged for inspiration; LoomWork is an original implementation under Apache-2.0. Only contribute code you have the right to license under Apache-2.0.
- **Respect the aligned interaction scope.** The desktop shell, top bar, sidebar, welcome area, composer, and settings area follow the reference. Attachments, voice, recruitment/resume features, and built-in MCP servers are deliberately out of scope; do not add them without a product decision.

## Commit and pull request conventions

- Use Conventional Commits, for example `feat(skills): add skill import preview`, `fix(mcp): redact header values from errors`, or `docs: clarify approval binding`.
- Keep pull requests focused. If a change spans a refactor and a behavior change, split it when practical.
- A pull request should explain motivation, scope, user-visible changes, security implications, and verification commands/results. Include screenshots for visual changes.
- Do not commit build output, local data directories, `.env`, logs, tokens, or private content.

## Adding a locale or a dependency

- New locales require a complete dictionary, placeholder parity, localized error codes, and an update to the roadmap/spec. Machine translation alone is not sufficient for user-facing security copy.
- New runtime dependencies need a clear reason. Avoid heavy UI frameworks and telemetry-capable SDKs. Prefer standard-library or small, auditable packages. Update `package-lock.json` and run the full quality gate.

## Reviewer checklist

- Requirement and acceptance criteria are satisfied or explicitly tracked as follow-up.
- Error paths return stable codes; no raw stack traces or secrets reach the browser.
- Cross-user and unauthenticated paths are tested.
- Local data format changes are backward compatible or documented with a migration.
- Both languages, README, and changelog are updated when behavior changes.
- No internal policy text appears in client code or responses.

By contributing, you agree that your contributions are licensed under the Apache License 2.0 and that you will follow the [Code of Conduct](./CODE_OF_CONDUCT.md).
