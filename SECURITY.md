# Security Policy

Security is a core design goal of **Maildock**. Because Maildock handles mailbox credentials and personal correspondence, we treat security vulnerabilities with high priority and appreciate responsible disclosure.

---

## Supported Versions

| Version | Supported | Notes |
| --- | --- | --- |
| `2.2.x` | :white_check_mark: Yes | Active security fixes and updates |
| `2.0.x` – `2.1.x` | :warning: Upgrade recommended | Upgrade to `2.2.x` (automatic idempotent SQLite migration) |
| `1.0.x` | :warning: Upgrade recommended | Migrate to `2.2.x` (automatic idempotent SQLite migration) |
| `< 1.0` | :x: No | Unsupported |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub Issues or Pull Requests.**

Instead, report vulnerabilities privately through **GitHub Security Advisories**:

- **Private disclosure link**: [Report a vulnerability on GitHub](https://github.com/POPO-AI-Devil/maildock/security/advisories/new)

### What to Include
To help us reproduce and fix the issue quickly, please include:
- Affected Maildock version (or commit SHA) and deployment mode (`local` vs `online`, domain vs bare IP, Docker vs Node.js).
- Clear step-by-step reproduction instructions or a minimal proof of concept.
- Potential impact (e.g., authentication bypass, XSS in reader iframe, SSRF, credential leakage, path traversal, ReDoS).
- **Sanitized** logs only—please strip any real credentials, tokens, personal email addresses, or private server IPs.

### Disclosure Process
- We aim to acknowledge new private reports within **3 business days** and provide a remediation plan once confirmed.
- Please allow reasonable time for a fix and release before public disclosure.

---

## Built-In Defense-in-Depth Security Model

Maildock enforces multiple independent security layers in code (for detailed sequence diagrams and route guards, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)):

1. **Fail-Closed Tri-State Startup & Request Gates** (`src/instrumentation.ts`, `src/proxy.ts`, `src/lib/security/runtime-config.ts`, `src/lib/demo-mode.ts`)
   - In `MAILDOCK_MODE=online`, missing `https://` `MAILDOCK_PUBLIC_ORIGIN`, missing username, weak/invalid password or `scrypt` hash, or broken key/data isolation causes startup to exit (`exit 1`) and requests to fail closed (`503`). The server never silently degrades to unauthenticated access.
   - In `MAILDOCK_DEMO=1` read-only sandbox mode, all outbound network/mail/OAuth/notification/mutation endpoints are strictly blocked with `403`.

2. **Strict Local vs. Online Network Boundary** (`src/lib/security/local-request.ts`, `src/lib/security/online-request.ts`)
   - **Local mode**: Binds to `127.0.0.1:3000` and rejects non-loopback `Host` headers, external `X-Forwarded-Host`, RFC 7239 `Forwarded`, and external `X-Forwarded-For` headers to prevent DNS rebinding and accidental LAN/WAN exposure.
   - **Online mode**: Enforces strict `Host` matching against `MAILDOCK_PUBLIC_ORIGIN` (rejecting `@` userinfo bypasses), requires `X-Forwarded-Proto: https` under trusted reverse proxy mode, and extracts the rightmost `X-Forwarded-For` hop.

3. **Credential Encryption & Physical Key/Data Isolation** (`src/lib/security/crypto.ts`, `src/lib/security/config-isolation.ts`)
   - Mailbox secrets, OAuth2 tokens, and 6-provider notification channel credentials (`notification_channels`) are encrypted at rest with `AES-256-GCM` bound to per-record AAD.
   - Startup resolves canonical paths with `realpathSync` to enforce that `MAILDOCK_KEY_FILE` (`master.key`), `session.key`, and `auth-override.enc` (`0600`) are never stored inside `MAILDOCK_DATA_DIR`.

4. **Single-User Auth, Sessions, TOTP 2FA & Audit Trail** (`src/lib/security/auth.ts`, `password.ts`, `rate-limit.ts`, `totp.ts`, `audit.ts`)
   - Salted `scrypt` password hashing (`N=16384, r=8, p=1, keylen=64`).
   - Dual-bucket sliding-window rate limiting per IP and per username (5 failures / 15 minutes → `429`).
   - Sessions stored in SQLite as `HMAC-SHA256` hashes with 7-day absolute / 24-hour idle expiry, `HttpOnly; SameSite=Lax; Secure; Path=/` cookies, instant logout revocation, active session management, offline RFC 6238 TOTP 2FA with 8 one-time recovery codes, and a 50-entry audit log.

5. **Same-Origin & Double-Submit HMAC CSRF** (`src/lib/security/http-guard.ts`)
   - All mutating endpoints verify `Sec-Fetch-Site`, `Origin`/`Referer`, and constant-time double-submit HMAC CSRF tokens (`maildock_csrf_nonce` + `X-Maildock-CSRF`). Online non-public routes enforce authentication (`401`) before CSRF validation (`403`).

6. **Bidirectional HTML Sanitization, Anti-Tracking & Attachment Validation** (`email-sanitizer.ts`, `compose-sanitizer.ts`, `attachments.ts`)
   - Incoming HTML: Server-side `sanitize-html` removes `<script>`, `<style>`, `<iframe>`, `<svg>`, `<object>`, event handlers, and CSS `url()`/`expression()`/`@import`; bodies render in an isolated `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox">` route with strict CSP (`script-src 'none'; connect-src 'none'; object-src 'none'`). Remote images are blocked by default with per-message opt-in (while still blocking private/metadata SSRF URLs).
   - Outgoing compose HTML: `compose-sanitizer.ts` enforces a strict tag/attribute allowlist and validates inline `cid:` raster images by magic bytes (`≤ 5MB` each, max `10`).
   - Attachments enforce size limits (`≤ 10MB`/file, `≤ 25MB`/message, max `10`), extension allowlists, high-risk blocklists, double-extension blocking, file-header magic-byte verification, and `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`.

7. **Dual-Track DNS-Pinned SSRF Guards, Zero-PII SSE, ReDoS Guards & Container Hardening** (`ssrf.ts`, `notifications/ssrf-guard.ts`, `realtime/event-bus.ts`, `Dockerfile`, `docker-compose*.yml`)
   - **Track A (Mail & URLs — `src/lib/security/ssrf.ts`)**: IMAP/SMTP hosts and external URLs (`List-Unsubscribe`, `MAILDOCK_FINANCE_TRACKER_URL`) block loopback, RFC1918 private ranges, CGNAT, cloud metadata (`169.254.169.254`), obfuscated IPs, and non-mail sensitive ports, with `dns.lookup` IP pinning prior to connecting. Optional `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS` permits exact hostnames/IPs for private LAN mail servers or Proton Mail Bridge **for IMAP/SMTP only** (rejecting wildcards, CIDRs, and metadata endpoints).
   - **Track B (Notification Webhooks — `src/lib/notifications/ssrf-guard.ts`)**: Strictly isolated HTTPS-only DNS-pinned SSRF guard for all 6 notification providers; it **never** consults `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS`.
   - **Zero-PII Realtime & Zero-ReDoS**: `GET /api/events` SSE broadcasts IDs/deltas only (never subjects, snippets, bodies, or addresses) with a 20-client cap; structured search uses an O(n) non-backtracking lexer (`search-query.ts`); local mail filter rules run static ReDoS checks before saving/evaluating regex patterns.
   - Production Docker containers run as non-root `node` with `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, and `no-new-privileges:true`, published as multi-arch GHCR images with SBOM and Build Provenance attestations.

---

## Operator Security Checklist

- **Never expose port `3000` publicly** in online mode; keep it behind TLS-terminating Caddy (or your hardened reverse proxy) on an internal Docker network.
- **Initialize online secrets safely**: Run `npm run init:online` to write a `0600` `.env.online` with a salted `scrypt` password hash (or generate `MAILDOCK_AUTH_PASSWORD_HASH` via `npm run hash-password` with at least 12 characters), and enable TOTP 2FA in System Settings → Security Center.
- **Back up both volumes safely**: Keep `maildock_online_data` and `maildock_online_keys` backed up and access-controlled separately.
- **Custom reverse proxies**: If replacing Caddy with Nginx, Cloudflare, or another proxy, strip/overwrite external `X-Real-IP` headers and append the true client IP to `X-Forwarded-For`.
