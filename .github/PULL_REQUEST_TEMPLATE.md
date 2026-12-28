## Summary

<!-- Briefly describe what this PR changes and why. -->

- Closes #

## Type of Change

- [ ] Bug fix (non-breaking change that fixes an issue)
- [ ] New feature (non-breaking change that adds functionality)
- [ ] Security hardening
- [ ] Documentation / community configuration
- [ ] Refactor / chore / CI

## Verification Checklist

Run the following checks locally (mark N/A if docs-only and explain):

- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm test` (isolated mock IMAP/SMTP tests; no real external mail sent)
- [ ] `npm run build`
- [ ] Docker Compose / Caddyfile validated (if container or proxy files changed)

## Security & Privacy Self-Check

- [ ] No runtime or secret files committed (`.env`, `.env.online`, `secrets/`, `data/`, `*.key`, `*.pem`, `*.db`, `*.sqlite`).
- [ ] No real credentials, authorization codes, OAuth tokens, personal email addresses, real server IPs, or absolute local workstation paths in code, tests, docs, or screenshots.
- [ ] All new or modified API routes preserve `guardReadRequest` / `guardMutatingRequest` (online auth + Same-Origin + double-submit CSRF).
- [ ] Core security invariants remain intact (Fail-Closed online startup, key/data path isolation, SSRF DNS pinning, iframe sandbox/CSP, attachment magic-byte checks, redacted logging).

## Screenshots / Notes (Optional)

<!-- Add sanitized screenshots or additional review context if helpful. -->
