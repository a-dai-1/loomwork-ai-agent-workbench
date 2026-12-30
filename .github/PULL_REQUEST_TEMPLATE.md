## Summary

Describe what this pull request changes and why. Link related issues and requirement areas when applicable.

## Type of change

- [ ] Bug fix
- [ ] Feature
- [ ] Documentation
- [ ] Test/CI improvement
- [ ] Refactor without behavior change
- [ ] Security hardening

## Security and data checklist

- [ ] No secrets, tokens, cookies, personal data, or local data files are included.
- [ ] All user data access is resolved from the authenticated server session; cross-user denial is tested where relevant.
- [ ] API keys and MCP env/header values remain write-only and are redacted from errors/logs.
- [ ] MCP tool approval semantics are preserved; auto-approve remains explicit opt-in.
- [ ] Internal MCP prompt policy is not exposed in UI, API responses, stream events, or stored messages.
- [ ] Durable data remains local JSON/IndexedDB; no localStorage/sessionStorage usage was added.
- [ ] Local data format changes are backward compatible or documented with a migration.

## Internationalization checklist

- [ ] User-facing copy was added to both `zh-CN` and `en-US` dictionaries with matching placeholders.
- [ ] Error states use stable codes and are localized by the client.
- [ ] `aria-label`, titles, dialogs, and empty states are localized.

## Verification

Commands run and results:

```text
npm run check
npm run test:ui   # when UI changed and Chrome/Chromium is available
```

Screenshots (if UI changed):

## Notes for reviewers

Call out the riskiest part of this change, anything intentionally out of scope, and follow-up work.
