# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.0.x   | Yes       |
| < 1.0   | No        |

## Reporting a vulnerability

Please do **not** open a public issue for security problems.

Report privately through GitHub Security Advisories on this repository
(**Security → Report a vulnerability**), or contact the maintainer
(rafixbo) directly. Include:

- a description of the issue and its impact,
- steps to reproduce (a minimal proof of concept is ideal),
- the version and deployment mode (direct Node, Docker, Compose),
- any suggested fix, if you have one.

You can expect an acknowledgement within a few days. Fixes for confirmed
issues are released as patch versions, with credit in the changelog unless
you prefer to stay anonymous.

## Security model

SemesterLedger is designed to hold as little sensitive material as
possible:

- **No financial credentials exist in the system.** There is no bank,
  bKash, or Nagad integration; wallets are manual records. Nothing you
  type into SemesterLedger can move real money.
- **Passwords** are hashed with scrypt and per-user salts. Session tokens
  are random, stored only as hashes, and sent in `HttpOnly`,
  `SameSite=Lax` cookies (`Secure` over HTTPS).
- **All SQL is parameterized**, and every query is scoped to the
  signed-in user. Other users' resources return `404`, not `403`.
- **Zero runtime dependencies** means no third-party code in the request
  path and no supply-chain surface beyond Node itself.
- **Configuration is `PORT` and `DB_PATH`** — there are no API keys or
  secrets to leak. CI runs `scripts/check.mjs`, which fails on
  secret-like patterns in the codebase.

## Operator responsibilities

Self-hosting means the deployment security is yours:

- **Serve over HTTPS** (reverse proxy) for anything beyond localhost.
  See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- **Never expose demo mode.** The demo login
  (`demo@semesterledger.local` / `demo1234`) is public and exists only in
  demo seed data.
- **Protect the database file.** It contains every user's ledger. Restrict
  filesystem permissions, encrypt backups, and treat backup files as
  sensitive.
- **Keep Node updated.** The app's security inherits Node's; run a
  supported Node >= 22 release.
- The first registered account is the admin — register it yourself
  immediately after deploying, before sharing the URL.
