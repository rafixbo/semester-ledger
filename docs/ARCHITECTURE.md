# SemesterLedger — Architecture

SemesterLedger is a single Node.js (>= 22) process with **zero runtime
dependencies**. Everything — HTTP server, routing, sessions, SQLite access,
CSV parsing, the PWA frontend — is built on the Node standard library and
hand-written code in this repository. There is no build step.

## Module layout

```
src/
  cli.js          Command entry point: serve | demo | version | doctor
  core/           Pure domain logic, no I/O
    money.js      Integer minor-unit parsing, formatting, arithmetic
    budgets.js    Envelope / zero-based status, pace, safe-to-spend
    splits.js     Group balances and settle-up simplification
    semester.js   Semester-cycle allowance and burn-down math
    analytics.js  Cashflow, category, heatmap, forecast, net worth
    csv.js        CSV parsing and import-template mapping, dedupe keys
    rules.js      Auto-categorize rule matching
  server/         HTTP layer
    app.js        Server bootstrap, routing, static file serving
    db.js         SQLite open/migrate, prepared-statement helpers
    auth.js       Registration, login, session cookies, password hashing
    routes/       One module per API area (wallets, transactions, ...)
    seed.js       Demo data seeding (demo command only)
public/           PWA frontend (HTML/CSS/JS, service worker, manifest)
test/             node --test suites for core logic and API behavior
scripts/
  check.mjs       Repository lint: syntax, TODO/FIXME, secret patterns
```

The dependency rule is one-way: `server` depends on `core`; `core` depends
on nothing. Domain math (budgets, splits, semester allowances) is pure
functions over plain records, which is what makes it directly unit-testable
without a database or HTTP server.

### Core

- **Money** is always an integer count of minor units (poisha, cents).
  `parseMoney("1250.50") -> 125050`; formatting is display-only. Floats
  never touch an amount.
- **Budgets** compute spent/remaining/pace from transactions in a period.
  Pace compares fraction-of-budget spent against fraction-of-period
  elapsed. Zero-based status reports `unassigned = income - allocated`
  for the period.
- **Safe-to-spend** = (liquid wallet balances − upcoming subscription/bill
  charges before cycle end − remaining committed budget amounts) ÷ days
  left in the cycle, floored at zero.
- **Splits** turn group expenses into per-member net balances, then
  simplify: repeatedly match the largest debtor with the largest creditor
  to produce a near-minimal payment set that zeroes everyone.
- **Semester planner** spreads a lump sum across the cycle: total available
  minus fixed commitments (rent, fees, subscriptions), divided into weekly
  and daily allowances, with an ideal burn-down line to compare against.
- **Analytics** aggregates transactions into cashflow series, category
  totals, a day-of-week × week heatmap, a simple linear forecast from
  recent burn rate, and net worth (sum of wallet balances over time).

### Server

- Plain `node:http` server with a small explicit router. JSON in, JSON out
  under `/api`; everything else serves the PWA from `public/`.
- SQLite via Node's built-in SQLite support; schema migrations run at
  startup and are idempotent. WAL mode for concurrent read/write comfort.
- Balances are **derived**: wallet balance = Σ transactions + Σ transfers.
  There is no stored balance column to drift out of sync.
- All queries are parameterized prepared statements. User scoping is
  enforced in every query (`WHERE user_id = ?`), never by trusting IDs
  from the client.

### Frontend

- A dependency-free PWA: HTML, CSS custom properties for dark/light themes,
  vanilla JS modules, a service worker for app-shell caching, and a web app
  manifest for home-screen install.
- The frontend talks only to the JSON API in [API.md](API.md); there is no
  server-side rendering and no privileged back channel.

## Data model

All tables use integer primary keys, `created_at`/`updated_at` timestamps,
and (where user-owned) a `user_id` foreign key. Amount columns are
`*_minor INTEGER` — minor units, always.

| Table | Purpose | Key columns |
| --- | --- | --- |
| `users` | Accounts | `email` (unique), `password_hash`, `display_name`, `is_admin`, `currency` |
| `sessions` | Login sessions | `user_id`, `token_hash`, `expires_at` |
| `wallets` | Cash/bank/mobile-money accounts | `user_id`, `name`, `kind` (`cash`/`bank`/`mobile_money`/`other`), `currency`, `opening_balance_minor`, `archived` |
| `categories` | Income/expense categories | `user_id`, `name`, `kind` (`income`/`expense`), `color`, `icon` |
| `transactions` | Income and expenses | `user_id`, `wallet_id`, `category_id`, `type`, `amount_minor`, `date`, `note`, `reimbursable`, `reimbursed_at`, `import_key` |
| `transfers` | Wallet-to-wallet moves | `user_id`, `from_wallet_id`, `to_wallet_id`, `amount_minor`, `date`, `note` |
| `budgets` | Envelope / zero-based allocations | `user_id`, `category_id`, `name`, `method` (`envelope`/`zero_based`), `amount_minor`, `period` (`weekly`/`monthly`/`semester`), `starts_on` |
| `goals` | Savings goals | `user_id`, `name`, `target_minor`, `deadline`, `wallet_id` |
| `goal_contributions` | Money moved toward a goal | `goal_id`, `amount_minor`, `date`, `note` |
| `subscriptions` | Recurring bills/subscriptions | `user_id`, `name`, `amount_minor`, `wallet_id`, `category_id`, `cadence` (`weekly`/`monthly`/`yearly`), `next_due_on`, `active` |
| `groups` | Roommate/shared groups | `owner_id`, `name`, `currency` |
| `group_members` | Group membership | `group_id`, `user_id` (nullable for named guests), `display_name` |
| `group_expenses` | Shared expenses | `group_id`, `paid_by_member_id`, `amount_minor`, `date`, `note`, `category_id` |
| `group_expense_shares` | Who owes what per expense | `expense_id`, `member_id`, `share_minor` |
| `settlements` | Recorded settle-up payments | `group_id`, `from_member_id`, `to_member_id`, `amount_minor`, `date` |
| `semester_cycles` | Semester plans | `user_id`, `name`, `starts_on`, `ends_on`, `lump_sum_minor`, `fixed_commitments_minor` |
| `rules` | Auto-categorize rules | `user_id`, `match_text`, `category_id`, `priority` |
| `notifications` | In-app inbox | `user_id`, `kind`, `title`, `body`, `read_at`, `created_at` |

Notes:

- `transactions.import_key` is a hash of (date, amount, wallet, note) used
  for CSV-import duplicate detection; re-importing the same file inserts
  nothing twice.
- Group members may be **named guests** (`user_id` NULL) so a roommate
  without an account can still be part of splits.
- Shares are stored explicitly per expense (not recomputed), so equal
  splits with remainder minor units stay exact: shares always sum to the
  expense amount.

## Auth and sessions

- Passwords are hashed with scrypt (Node `crypto`) with a per-user salt;
  plaintext passwords are never stored or logged.
- Login issues a random session token; only its hash is stored in
  `sessions`. The cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` when
  served over HTTPS.
- Sessions expire; logout deletes the session row. Changing a password
  invalidates other sessions.
- The first registered user on an instance becomes admin. Admin endpoints
  (`/api/admin/*`) require `is_admin`.
- The demo account (`demo@semesterledger.local`) is created **only** by the
  `demo` command's seed, never by `serve`.

## Security posture

- No bank or mobile-money credentials exist in the system — there is
  nothing of that kind to steal. Records are manual or CSV-imported.
- Parameterized SQL everywhere; no string-built queries.
- Output encoding in the frontend; API responses are JSON with
  `Content-Type: application/json`.
- Request bodies are size-capped; CSV imports are parsed as data, never
  executed, and previewed before commit.
- Secrets: the app needs none. Configuration is `PORT` and `DB_PATH` only.
  `scripts/check.mjs` fails CI on secret-like patterns in the codebase.
- Run it behind HTTPS (reverse proxy) for anything beyond localhost — see
  [DEPLOYMENT.md](DEPLOYMENT.md). See [../SECURITY.md](../SECURITY.md) for
  vulnerability reporting.

## Scaling limits (honest)

- **Single instance, single writer.** SQLite in WAL mode comfortably serves
  a student, a flat, or a small club (tens of users, hundreds of thousands
  of transactions). It is not designed for horizontal scaling or thousands
  of concurrent writers.
- **Derived balances** mean balance queries aggregate transactions; indexes
  on `(user_id, wallet_id, date)` keep this fast at personal scale.
- **No background workers.** Notifications are computed on read/write, not
  pushed. There is no email or push infrastructure to operate.
- If an instance outgrows this, the export/backup path (CSV + database
  file) is the migration story — the data is never locked in.
