# Maildock

**A lightweight, security-hardened, self-hosted single-user multi-account webmail client.**

[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](LICENSE)
[![CI](https://github.com/POPO-AI-Devil/maildock/actions/workflows/ci.yml/badge.svg)](https://github.com/POPO-AI-Devil/maildock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/POPO-AI-Devil/maildock?color=2563EB)](https://github.com/POPO-AI-Devil/maildock/releases)
[![Next.js 16](https://img.shields.io/badge/Next.js-16.5-000000.svg?logo=nextdotjs&logoColor=white)](package.json)
[![SQLite FTS5](https://img.shields.io/badge/SQLite-FTS5_CJK-059669.svg?logo=sqlite&logoColor=white)](src/db/search.ts)
[![Docker Ready](https://img.shields.io/badge/Docker-Local_%26_Online_HTTPS-2563EB.svg?logo=docker&logoColor=white)](docker-compose.online.yml)

**English** | [简体中文](README.zh-CN.md)

<p align="center">
  <img src="docs/screenshots/desktop-light.png" alt="Maildock v2.1.0 Desktop Workspace — Paper Light theme with three-pane Apple HIG layout, bill recognition card, collapsible sidebar, and compact 20GB storage meter" width="100%" />
</p>

<table>
  <tr>
    <td width="73%" valign="top">
      <img src="docs/screenshots/desktop-dark.png" alt="Maildock v2.1.0 Desktop Workspace — Graphite Dark theme with high-contrast WCAG AA surfaces and .ics calendar invitation card" width="100%" />
      <p align="center"><sub><strong>Desktop Dark (Graphite Dark)</strong> — High-contrast dark workspace with .ics invite card &amp; sandboxed reader</sub></p>
    </td>
    <td width="27%" valign="top">
      <img src="docs/screenshots/mobile-ios.png" alt="Maildock v2.1.0 Mobile View — iOS 26 floating capsule frosted-glass bottom bar and single-row list header" width="100%" />
      <p align="center"><sub><strong>Mobile PWA</strong> — Floating capsule glass bottom bar</sub></p>
    </td>
  </tr>
</table>

Maildock unifies **Gmail, NetEase 163/126, QQ Mail, iCloud, Outlook, Tencent Exmail, Alibaba Exmail**, and any standard **IMAP / SMTP** mailbox in a single keyboard-first three-pane workspace—backed by embedded **SQLite + FTS5** (zero external database services required). Run it locally on `127.0.0.1` without a login wall, or self-host it online behind **Caddy 2 HTTPS** with single-user authentication, TOTP 2FA, and fail-closed security guards.

---

## Feature Highlights

| Area | Capabilities |
| --- | --- |
| **Multi-Account & Provider Quirks** | Built-in presets for **Gmail** (`[Gmail]/*` mapping, All Mail dedupe, Gmail archive semantics, optional OAuth2 `XOAUTH2` surfaced directly in the account wizard), **NetEase 163/126** (automatic RFC 2971 `IMAP ID` to avoid `Unsafe Login`, Modified UTF-7 Chinese folder decoding, `GBK`/`GB18030` header & body repair), **QQ Mail**, **iCloud**, **Outlook** (optional OAuth2 `XOAUTH2`), **Tencent/Alibaba Exmail**, and custom IMAP/SMTP servers (including optional `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS` allowlist for LAN/intranet mail servers). 7-color collision-resistant account badges + connection test before saving. |
| **Search, Pagination & Reliable Sync** | Embedded **SQLite WAL + Drizzle ORM + FTS5** full-text search with **CJK bigram + unigram hybrid tokenization**, English prefix search, weighted `bm25` ranking (Subject > Sender > Recipients > Attachments > Body), and FTS5 syntax-injection escaping. Incremental `imapflow` sync with `UIDVALIDITY` reset detection, `Junk` / `Trash` folder sync & sidebar views, true infinite pagination (`IntersectionObserver`), single-connection IMAP reuse for batch operations, SMTP `Message-ID` dedup + `APPEND`, configurable sync window (`30/90/365/All` days), and background auto-sync (`0/1/3/5/10` min). |
| **Safe Reading & Composing** | Server-side `sanitize-html` scrubbing + isolated `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox">` route with strict CSP (`script-src 'none'; connect-src 'none'; object-src 'none'`). Blocks remote images & CSS `url()` trackers by default with per-message opt-in (while continuing to block private/metadata SSRF URLs). Reply & quick-reply lock to the original receiving account to prevent sending from the wrong address, with 1.5s debounced local drafts and magic-byte verified attachments (`≤ 10MB` each, `≤ 25MB` total, max `10`). |
| **Productivity Workflow** | Thread aggregation (`In-Reply-To` / `References`), auto-aggregated contact chip autocomplete, per-account signatures, clipboard image paste with magic-byte checks, scheduled sends, Snooze, custom folders, local mail filter rules (with static ReDoS guard), SSRF-checked `List-Unsubscribe` bar, sandboxed image/PDF preview, inline `cid:` images, `.ics` calendar cards, `.eml` export, non-sensitive JSON backup, and optional invoice/bill parsing with JSON/CSV export or `finance-tracker` push. |
| **Apple HIG, 8 Themes & Mobile PWA** | **8 WCAG ≥ 4.5:1 calibrated themes** (4 light: `Paper Light`, `Rosé Pine Dawn`, `Catppuccin Latte`, `Arc Frost`; 4 dark: `Graphite Dark`, `Catppuccin Mocha`, `Tokyo Night`, `Everforest Dark`) with flicker-free initialization and reader-sandbox theme sync. Single-row Apple Mail topbar/list/reader toolbars, collapsible HIG sidebar, body-portaled solid popovers, bilingual UI (`English` / `简体中文`), 3 density modes, SF Symbols-inspired linear SVG icons, iOS 26 floating capsule glass mobile bar, and a safe PWA shell (caches static UI shell only—never emails or API responses). |
| **Storage Quota & Cache Control** | Compact iCloud-style sidebar storage meter for SQLite (including WAL/SHM) and local attachment cache (default `20GB`, configurable via `MAILDOCK_STORAGE_QUOTA_GB`). Automatically runs LRU eviction on re-fetchable IMAP attachment caches above `90%` (never deletes local sent/draft attachments and blocks symlink traversal), plus one-click manual cache purge. |

---

## Why Maildock? Comparison with Alternatives

Maildock occupies a specific niche: **a single-user, self-hosted multi-account webmail client** that sits on top of the mailboxes you already use. Here is an objective comparison with common alternatives:

| Dimension | **Maildock** | **Roundcube / SnappyMail** *(Traditional PHP Webmail)* | **Thunderbird / Foxmail** *(Desktop Clients)* | **Mailcow / Stalwart / docker-mailserver** *(Self-Hosted MTA)* |
| --- | --- | --- | --- | --- |
| **Core Role** | Single-user multi-account webmail client | Multi-user webmail frontend for IMAP servers | Local native desktop email client | Full mail server (SMTP/IMAP/MTA/antispam) |
| **Multi-Account Unified Inbox & Search** | Built-in unified inbox across 163/Gmail/QQ/iCloud/Outlook/custom IMAP + cross-account SQLite FTS5 (with CJK hybrid tokenization) | Primarily single-account sessions or switching accounts; server-side IMAP `SEARCH` | Strong local multi-account support, but index lives per device | Hosts domains/mailboxes; webmail is bundled separately (e.g., SOGo/Roundcube) |
| **Cross-Device Access** | Self-hosted web + responsive mobile PWA; one centralized index on your server | Web-accessible, typically tied to an existing mail server stack | Requires installing & syncing separately on each computer | Server-side; pair with any IMAP/webmail client |
| **Runtime & Resource Footprint** | Single Node.js container + embedded SQLite (zero PHP / MySQL / Redis) + optional Caddy 2 | Requires PHP-FPM + web server (+ optional DB for Roundcube) | Local desktop app (no server needed) | Multi-container stack or dedicated mail server; requires port 25, rDNS, SPF/DKIM/DMARC |
| **UI, Privacy & Extras** | Apple HIG typography, subtle Liquid Glass surfaces, 8 themes, built-in bill parsing/export, 20GB quota + LRU cache purge, TOTP 2FA & session revocation | Classic utilitarian webmail UI; mature plugin ecosystem | Mature desktop features & extensions; Foxmail is closed-source | Focused on mail delivery, antispam, and domain administration |
| **Best Fit** | One person aggregating multiple existing mailboxes privately with full-text search & HTTPS access anywhere | Multi-user hosting panels or shared ISP/company webmail | Offline-first desktop power users who never need a browser UI | Organizations or enthusiasts running their own mail server and custom domain delivery |

### Honest Boundaries (What Maildock Is Not)
- **Not multi-tenant SaaS**: Maildock is intentionally single-user—there is no public sign-up, team workspace, or multi-tenant isolation.
- **Not a mail server (MTA)**: Maildock does not receive SMTP mail on port 25 or manage DNS deliverability (SPF/DKIM/DMARC). It connects to your existing IMAP/SMTP providers—and pairs well with Mailcow, Stalwart, or docker-mailserver if you already run one.
- **Not a native mobile app**: Mobile access is provided through a responsive web UI and a strict static-shell PWA (never caching emails or API responses offline).

---

## System Architecture

![Maildock System Architecture](docs/architecture.svg)

For the complete API route matrix, SQLite + FTS5 ER diagram, IMAP/SMTP sync and auth sequence diagrams, and defense-in-depth details, see **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Quick Start

### Option 1: Try the Built-In Demo Sandbox (`MAILDOCK_DEMO=1`)

Want to explore the three-pane workbench, FTS5 bilingual search, bill recognition, `.ics` cards, and 8 themes without connecting any real mailbox? Launch Maildock in read-only sandbox mode—it automatically seeds 3 synthetic accounts and 16 bilingual sample messages while blocking all outbound IMAP/SMTP/OAuth/send/sync/account-creation calls (`403`):

```bash
# Local dev sandbox
MAILDOCK_DEMO=1 npm run dev

# Or run the prebuilt GHCR multi-arch image directly (linux/amd64 & linux/arm64)
docker run --rm -p 127.0.0.1:3000:3000 -e MAILDOCK_DEMO=1 ghcr.io/popo-ai-devil/maildock:latest
```

Open `http://127.0.0.1:3000`.

---

### Option 2: Local Development

Requires **Node.js 24+** and a C++ build toolchain (for compiling native `better-sqlite3`).

```bash
cp .env.example .env
npm install
npm run dev
```

Open `http://127.0.0.1:3000`. In `local` mode, requests from non-loopback `Host` headers or external reverse proxies are rejected by design.

---

### Option 3: Docker Compose (Local Single-Machine — Prebuilt GHCR Image)

Runs as a hardened, non-root, read-only container bound strictly to `127.0.0.1:3000` with physically separated data (`maildock_data`) and key (`maildock_keys`) volumes. `docker-compose.yml` pulls the prebuilt multi-arch image **`ghcr.io/popo-ai-devil/maildock:latest`** (`linux/amd64` + `linux/arm64`) by default—zero on-host compilation required:

```bash
docker compose pull
docker compose up -d
# Or build locally from source instead:
# docker compose up -d --build
```

Then visit `http://127.0.0.1:3000`.

---

### Option 4: Docker Compose Online Deployment (Caddy 2 HTTPS + One-Command Init)

Designed for self-hosting on your own VPS (e.g., `/opt/maildock`) with `MAILDOCK_MODE=online`. Supports both **Option A (domain with automatic Let's Encrypt HTTPS)** and **Option B (bare public IP with Caddy `tls internal` self-signed HTTPS)**—credentials are never transmitted over plaintext HTTP.

#### 1. Configure Firewall Ports
- Allow inbound `80/tcp`, `443/tcp`, and `443/udp`.
- **Do not** expose port `3000` publicly. `docker-compose.online.yml` only exposes `maildock:3000` on an internal Docker network to Caddy.

#### 2. One-Command `.env.online` Initialization (Recommended)
Run `npm run init:online` to auto-detect domain vs. bare IP, select the matching Caddyfile, generate a salted `scrypt` password hash (or auto-generate a 24-character high-entropy password if left blank), and write `.env.online` with `0600` permissions:

```bash
# Interactive mode
npm run init:online

# Or non-interactive flags (domain mode)
npm run init:online -- --domain mail.example.com --username admin --email admin@example.com

# Or bare public IP mode (Caddy self-signed tls internal)
npm run init:online -- --domain 203.0.113.10 --username admin
```

> Prefer manual setup without Node.js on the VPS? Run `npm run hash-password` locally to generate a `scrypt:16384:8:1:...` hash, then `cp .env.online.example .env.online` and fill in `CADDYFILE_PATH` (`./deploy/Caddyfile` for domain or `./deploy/Caddyfile.ip` for bare IP), `MAILDOCK_DOMAIN`, `CADDY_ACME_EMAIL`, `MAILDOCK_AUTH_USERNAME`, and `MAILDOCK_AUTH_PASSWORD_HASH`.

#### 3. Pull Prebuilt Image & Start the Online Stack
`docker-compose.online.yml` uses **`ghcr.io/popo-ai-devil/maildock:latest`** by default (multi-arch `linux/amd64` + `linux/arm64`, with SBOM and build provenance attestations):

```bash
docker compose --env-file .env.online -f docker-compose.online.yml pull
docker compose --env-file .env.online -f docker-compose.online.yml up -d
# Or build from source instead:
# docker compose --env-file .env.online -f docker-compose.online.yml up -d --build
```
Open `https://<your-domain-or-ip>`. All routes and APIs (including sandboxed email bodies and attachment downloads) require an authenticated session except `/login`, `/api/health`, `/api/csrf`, and auth endpoints.

#### 4. Upgrades, Backups & Custom Reverse Proxy Notes
- **Upgrade**:
  ```bash
  git pull
  docker compose --env-file .env.online -f docker-compose.online.yml pull
  docker compose --env-file .env.online -f docker-compose.online.yml up -d
  ```
- **Backup**: `maildock_online_data` (SQLite DB + attachments) and `maildock_online_keys` (`master.key`, `session.key`, optional `auth-override.enc`) are stored in separate volumes. Back up **both** volumes; without the key volume, encrypted mailbox credentials cannot be decrypted.
- **Replacing Caddy with Nginx / Cloudflare / Load Balancer**: With `MAILDOCK_TRUST_PROXY=true`, Maildock reads the rightmost `X-Forwarded-For` hop and requires `X-Forwarded-Proto: https`. Ensure your outermost proxy strips or overwrites client-supplied `X-Real-IP` and appends the real client IP to `X-Forwarded-For`.

---

## Optional Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `MAILDOCK_IMAGE` | `ghcr.io/popo-ai-devil/maildock:latest` | Override Docker image tag used by `docker-compose.yml` / `docker-compose.online.yml` (e.g., `ghcr.io/popo-ai-devil/maildock:v2.1.0`). |
| `MAILDOCK_DEMO` | `0` | Set to `1` or `true` to enable read-only sandbox demo mode (auto-seeds 3 bilingual demo accounts & 16 messages; returns `403` for outbound send/sync/test/OAuth/account-creation calls). |
| `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS` | Unset | Comma-separated exact hostnames or IPv4/IPv6 literals (e.g., `mail.corp.internal,10.0.0.25`) explicitly allowed for **IMAP/SMTP connections only** when self-hosting a private LAN/intranet mail server. Strictly rejects wildcards (`*`, `?`), CIDRs (`/`), obfuscated IPs, and cloud metadata endpoints (`169.254.169.254`), and never applies to HTTP webhooks or remote URLs. |
| `MAILDOCK_STORAGE_QUOTA_GB` | `20` | Storage quota cap in GB (positive finite number). Exceeding `90%` triggers automatic LRU eviction of re-fetchable IMAP attachment caches. |
| `MAILDOCK_FINANCE_TRACKER_URL` | Unset | Optional host `finance-tracker` import endpoint (only `http://127.0.0.1:<port>/...` or SSRF-validated public `https://` URLs are allowed). |
| `MAILDOCK_GOOGLE_CLIENT_ID` / `MAILDOCK_GOOGLE_CLIENT_SECRET` | Unset | Optional Gmail OAuth2 (`XOAUTH2`) credentials. Callback URL: `<origin>/api/oauth/gmail/callback`. |
| `MAILDOCK_MICROSOFT_CLIENT_ID` / `MAILDOCK_MICROSOFT_CLIENT_SECRET` | Unset | Optional Outlook OAuth2 (`XOAUTH2`) credentials. Callback URL: `<origin>/api/oauth/outlook/callback`. |

---

## Security Architecture Highlights

Security is a first-class design constraint rather than an afterthought (see [SECURITY.md](SECURITY.md) for the full model and vulnerability reporting):

- **Fail-Closed Startup & Request Guards**: In `online` mode, missing `https://` `MAILDOCK_PUBLIC_ORIGIN`, username, valid password/`scrypt` hash, or key-isolation violations terminate startup (`exit 1`) and reject requests (`503`)—never silently falling back to unauthenticated access.
- **Credential Encryption & Physical Key Isolation**: Mailbox secrets and OAuth2 tokens are encrypted with `AES-256-GCM` bound to per-account AAD. Startup verifies via `realpathSync` that `master.key` / `session.key` (`0600`) are never placed inside `MAILDOCK_DATA_DIR`.
- **Single-User Auth, TOTP 2FA & Audit Logs**: Salted `scrypt` password verification, dual-bucket IP + username `429` rate limiting (5 failures / 15 min), HMAC-SHA256 hashed DB sessions (7-day absolute / 24-hour idle expiry, instant logout revocation), offline RFC 6238 TOTP 2FA with 8 one-time recovery codes, online password override, active session revocation, and 50-entry security audit log.
- **XSS, Tracker & Attachment Defense**: `sanitize-html` + `<iframe sandbox>` + strict CSP (`script-src 'none'`), default remote image blocking, attachment extension allowlist + double-extension blocking + file header magic-byte verification.
- **SSRF, CSRF & Container Hardening**: DNS lookup + IP pinning prior to IMAP/SMTP connections (blocking loopback, RFC1918, `169.254.169.254`, CGNAT, obfuscated IPs, and non-mail sensitive ports), Same-Origin + double-submit HMAC CSRF on all mutating endpoints, static ReDoS checks on filter rules, and non-root `read_only: true` Docker containers with `cap_drop: [ALL]` and `no-new-privileges:true`.

---

## Keyboard Shortcuts

Press `?` anywhere outside an input field to toggle the in-app shortcut cheatsheet:

| Category | Shortcut | Action |
| --- | --- | --- |
| **Navigation** | `j` / `k` | Next / previous message |
| **Navigation** | `/` | Focus global cross-account search |
| **Navigation** | `0` | Switch to Unified Inbox |
| **Navigation** | `1`–`9` | Filter by bound account `#1`–`#9` |
| **Message Actions** | `e` | Archive current message |
| **Message Actions** | `s` | Toggle star (`\Flagged`) |
| **Message Actions** | `u` | Toggle read / unread (`\Seen`) |
| **Message Actions** | `#` | Move to Trash (or permanently delete from Trash/Drafts) |
| **Compose** | `c` | Compose new message |
| **Compose** | `r` | Focus quick-reply box (locked to original receiving account) |
| **Compose** | `⌘ / Ctrl + Enter` | Send message immediately |
| **General** | `,` | Open System Settings |
| **General** | `?` / `Esc` | Toggle shortcuts modal / close modal or blur input |

---

## Known Limitations & Roadmap

### Current Limitations
- **Single-user by design**: Maildock focuses on private single-user self-hosting; multi-tenant registration and cloud sync are intentionally out of scope.
- **Provider authentication**: Gmail and Outlook support both optional OAuth2 (`XOAUTH2`) and app-specific passwords; other providers require enabling IMAP/SMTP and generating a client authorization code.
- **Container smoke tests**: Local Docker verification requires a host Docker daemon; GitHub Actions CI automatically validates both Docker Compose stacks, Caddyfiles, and read-only container security checks.

### Roadmap
- **v2.1.0 (Released)**: Apple HIG + Liquid Glass visual alignment, 8-theme WCAG ≥ 4.5:1 calibration, single-row Apple Mail toolbars & collapsible sidebar, true infinite pagination, `Junk` sync, IMAP batch connection reuse, SMTP Sent dedup, GHCR multi-arch prebuilt images, `npm run init:online`, `MAILDOCK_DEMO=1` sandbox, and official 2x desktop/mobile screenshots.
- **Future Exploration**: Enhanced contact & thread ergonomics, richer keyboard workflows, and community-requested IMAP provider presets (feel free to open a [Feature Request](https://github.com/POPO-AI-Devil/maildock/issues/new/choose)).

---

## Testing & Quality Verification

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

All tests run in isolated temporary directories against local self-signed TLS mock IMAP and `smtp-server` mock SMTP instances—never using real credentials or sending real external emails.

---

## Contributing, Security & License

- **Architecture & API Reference**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Contributing Guide**: [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security Policy & Vulnerability Reporting**: [SECURITY.md](SECURITY.md)
- **License**: Released under the [MIT License](LICENSE).
