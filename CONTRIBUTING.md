# Contributing to Maildock

Thank you for considering a contribution to **Maildock**! This guide covers local setup, branching, testing, and the security/privacy rules every pull request must uphold.

---

## Ways to Contribute

- **Report bugs** using the [Bug Report template](https://github.com/POPO-AI-Devil/maildock/issues/new?template=bug_report.yml).
- **Propose enhancements** using the [Feature Request template](https://github.com/POPO-AI-Devil/maildock/issues/new?template=feature_request.yml) (please keep Maildock's single-user, self-hosted, embedded-SQLite philosophy in mind).
- **Improve documentation or translations** (`README.md`, `README.zh-CN.md`, `docs/ARCHITECTURE.md`).
- **Submit code fixes or features** via pull requests.
- **Report security issues privately** via [GitHub Security Advisories](https://github.com/POPO-AI-Devil/maildock/security/advisories/new) — see [SECURITY.md](SECURITY.md).

---

## Local Development Setup

### Prerequisites
- **Node.js 24+** (`npm` included)
- A C++ build toolchain (required to compile native `better-sqlite3` bindings)
- Optional: **Docker** & **Docker Compose** (if modifying `Dockerfile`, `docker-compose*.yml`, or `deploy/Caddyfile*`)

### Bootstrap
```bash
git clone https://github.com/POPO-AI-Devil/maildock.git
cd maildock
cp .env.example .env
npm install
npm run dev
# Or launch the read-only demo sandbox without binding real mailboxes:
# MAILDOCK_DEMO=1 npm run dev
```

Open `http://127.0.0.1:3000`. Note that local mode strictly rejects non-loopback `Host` headers and external proxy headers by design.

---

## Branching & Commit Conventions

1. Create a focused branch from the latest `main`:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feat/your-short-topic
   ```
   Suggested prefixes: `feat/`, `fix/`, `docs/`, `security/`, `chore/`.
2. Use concise, descriptive [Conventional Commits](https://www.conventionalcommits.org/) messages (e.g. `feat(sync): ...`, `fix(security): ...`, `docs(readme): ...`).
3. Keep pull requests focused on a single concern so they are easy to review and verify.

---

## Required Verification Commands

Before opening a pull request, run the full local verification suite and confirm all checks pass:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

If you modify Docker or Caddy files, also validate them:
```bash
docker compose config --quiet
docker compose -f docker-compose.online.yml --env-file .env.online.example config --quiet
```

> **Test isolation rule**: All Vitest tests must run in isolated temporary directories against local self-signed TLS mock IMAP and `smtp-server` mock SMTP services. Never write tests that connect to real mail providers or send real external emails.

---

## Security & Privacy Rules for Contributors

Maildock handles mailbox credentials and private correspondence. Every PR must strictly observe these rules (CI automatically checks repository hygiene):

1. **Never commit runtime files or secrets**:
   - No `.env` or `.env.online` (only `.env.example` and `.env.online.example` belong in git).
   - No `secrets/`, `data/`, `*.key`, `*.pem`, `*.db`, or `*.sqlite` files.
2. **Never commit personal or environment-specific data**:
   - No personal email addresses, real server IP addresses, real passwords, auth codes, or OAuth tokens.
   - No absolute local workstation paths (e.g., personal home directories).
   - Use RFC 2606 / RFC 5737 placeholders (`mail.example.com`, `admin@example.com`, `203.0.113.10`) in docs, examples, and tests.
3. **Preserve core security invariants**:
   - Every new API route must pass through `guardReadRequest` or `guardMutatingRequest` (never bypass online authentication or double-submit CSRF).
   - Never relax `MAILDOCK_MODE=online` Fail-Closed checks, key/data path isolation (`realpathSync`), SSRF DNS pinning, email HTML iframe sandboxing / CSP, or attachment magic-byte validation.
   - Never log raw passwords, authorization codes, OAuth tokens, session tokens, or decrypted secrets—always use `src/lib/logger.ts`.

---

## Submitting a Pull Request

1. Push your branch and open a PR against `main`.
2. Fill out `.github/PULL_REQUEST_TEMPLATE.md` completely, including the testing and security/privacy checklists.
3. Ensure all GitHub Actions CI jobs (`verify` and `docker`) are green.
