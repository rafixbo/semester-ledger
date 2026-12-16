<p align="center"><img src="docs/assets/banner.svg" alt="SemesterLedger — self-hosted student finance platform" width="100%"></p>

<p align="center">
  <img src="docs/assets/logo.svg" alt="SemesterLedger logo" width="96" height="96">
</p>

<h1 align="center">SemesterLedger</h1>

<p align="center"><strong>The self-hosted student finance platform.</strong><br>
Wallets, envelope budgets, roommate splits, and a safe-to-spend number<br>
that makes a semester lump sum last until finals.</p>

<p align="center">
  <a href="https://github.com/rafixbo/semester-ledger/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/rafixbo/semester-ledger/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/rafixbo/semester-ledger/releases"><img alt="Release" src="https://img.shields.io/github/v/release/rafixbo/semester-ledger?color=0f766e"></a>
  <img alt="Node.js 22+" src="https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white">
  <img alt="Zero runtime dependencies" src="https://img.shields.io/badge/runtime%20deps-0-0f766e">
  <img alt="SQLite" src="https://img.shields.io/badge/storage-SQLite-003b57?logo=sqlite&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/docker-ready-2496ed?logo=docker&logoColor=white">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-f59e0b"></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#screenshots"><strong>Screenshots</strong></a> ·
  <a href="docs/USER-GUIDE.md"><strong>User guide</strong></a> ·
  <a href="docs/API.md"><strong>API</strong></a> ·
  <a href="docs/RESEARCH.md"><strong>Research</strong></a> ·
  <a href="docs/DEPLOYMENT.md"><strong>Deploy</strong></a>
</p>

| 💰 Wallets | 🎯 Budgets | 🤝 Roommate splits | 📅 Semester planner |
|---|---|---|---|
| Cash, bank, bKash/Nagad-style mobile money | Envelope + zero-based, pace tracking | Equal/custom/percent, settle-up simplified | Lump sum → daily safe-to-spend |
| **🏆 Goals** | **🔁 Subscriptions** | **📊 Analytics** | **📥 Import / export** |
| Targets, deadlines, trajectory | Bills, renewals, yearly cost | Cashflow, heatmap, forecast | CSV templates, dedupe, backup |

Student money does not arrive like a salary. It arrives as a semester lump sum
(scholarship, family transfer, loan disbursement), a bit of tutoring or
part-time income, and then it has to survive four or five months of rent,
food, transport, exam fees, and shared bills with roommates. Most budgeting
apps assume a monthly paycheck and a connected bank account. SemesterLedger
assumes the opposite: money lands in lumps, lives in cash, a bank account, and
mobile-money wallets such as bKash or Nagad, and gets split with the people
you live with. You record it yourself, on your own server, and the ledger
tells you the one number that matters: **how much is safe to spend today so
the money lasts until the end of the semester.**

- **Runtime:** Node.js >= 22, standard library only — `node src/cli.js serve`
  and you are running. No `npm install` of runtime dependencies, ever.
- **Storage:** a single SQLite database file. Back it up by copying one file.
- **Money:** integer minor units everywhere (poisha/cents). No floating-point
  money, no rounding drift.
- **Interface:** installable PWA with dark and light themes, plus a JSON API.
- **License:** MIT.

> **Honest limits, up front.** SemesterLedger records money; it does not move
> it. There is **no real bKash, Nagad, or bank integration** — mobile-money
> wallets are manual records you maintain (CSV import helps). It is a
> **single-instance** app backed by one SQLite file, designed for a student,
> a flat, or a small club — not a multi-tenant SaaS. It is a budgeting tool,
> **not financial advice**.

---

## Features

1. **Wallets for how students actually hold money** — cash, bank, and
   mobile-money wallets (bKash, Nagad, or any other) as first-class accounts,
   each with its own balance, currency, and transaction history.
2. **Transactions and transfers** — income and expenses with categories,
   notes, and dates; transfers between wallets that never double-count as
   income or spending.
3. **Envelope budgets** — allocate money to envelopes (Food, Transport,
   Books…) and watch each one drain at its own pace.
4. **Zero-based budgeting** — give every unit of income a job; the unassigned
   amount is always visible until it reaches zero.
5. **Budget pace** — every budget shows whether you are ahead of or behind
   the ideal spend rate for the period, not just how much is left.
6. **Safe-to-spend** — one daily number computed from balances, upcoming
   bills, budget commitments, and days left in the cycle.
7. **Semester-cycle planner** — define a semester (start, end, lump-sum
   income) and get a per-week and per-day allowance that makes the lump sum
   last exactly until finals.
8. **Savings goals** — target amount, deadline, contributions from any
   wallet, and a required-per-week figure to stay on track.
9. **Subscriptions and bills** — recurring charges with due dates, renewal
   reminders, and a monthly/yearly total so small subscriptions stop hiding.
10. **Roommate groups and splits** — shared expenses split equally or by
    custom shares, per-member balances, and who-owes-whom at a glance.
11. **Settle-up simplification** — the minimum set of payments that clears
    every balance in a group, instead of a web of small debts.
12. **Reimbursables** — mark spending someone owes you for (or that a
    scholarship will repay) and track it until it comes back.
13. **Analytics** — cashflow over time, category breakdown, a spending
    heatmap by day, balance forecast, and net-worth tracking.
14. **CSV import with templates** — generic, bKash-style, and bank-statement
    templates, with duplicate detection so re-importing a file is safe.
15. **Export and backup** — full CSV export and a one-click database backup;
    your data is never locked in.
16. **Auto-categorize rules** — "notes containing *rickshaw* → Transport";
    rules apply on entry and import so categorizing is mostly automatic.
17. **Notifications** — bill due dates, budget pace warnings, goal
    milestones, and settle-up reminders in an in-app inbox.
18. **Multi-user with admin** — each student gets their own ledger on a
    shared instance; an admin view shows instance stats and manages users.
19. **PWA with dark/light themes** — install it on your phone home screen;
    it behaves like an app and keeps working on flaky campus Wi-Fi.
20. **Zero-dependency, self-hosted** — one Node process, one SQLite file,
    no third-party accounts, no bank credentials, no tracking.

## Screenshots

Real screenshots from the seeded demo (`node src/cli.js demo`, then open
`http://127.0.0.1:4321/?demo=1`):

| Dashboard | Budgets |
|---|---|
| ![Dashboard](docs/assets/screenshot-dashboard.png) | ![Budgets](docs/assets/screenshot-budgets.png) |
| **Groups & Splits** | **Analytics** |
| ![Groups and splits](docs/assets/screenshot-groups.png) | ![Analytics](docs/assets/screenshot-analytics.png) |

## Architecture

![SemesterLedger architecture](docs/assets/architecture.svg)

## Quick start

Requires Node.js >= 22. Nothing else.

```bash
git clone https://github.com/rafixbo/semester-ledger.git
cd semester-ledger
node src/cli.js serve
```

Open <http://localhost:4321>, register an account, and add your first wallet.
The database is created automatically (default `./data/semester-ledger.db`,
override with `DB_PATH`).

### Try the demo

```bash
node src/cli.js demo
```

This starts the server with a seeded demo account full of realistic student
data — wallets, budgets, a roommate group, goals, subscriptions, and a
semester plan:

- **Email:** `demo@semesterledger.local`
- **Password:** `demo1234`

The demo login exists only in demo seed data. Never expose a demo instance
to the internet with that account enabled.

### Docker

```bash
docker compose up -d
```

or without Compose:

```bash
docker build -t semester-ledger .
docker run -d -p 4321:4321 -v semester-ledger-data:/data semester-ledger
```

The image runs as a non-root user, stores the database on the `/data`
volume, and exposes a health check at `/api/health`. See
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for reverse-proxy and backup
guidance.

## CLI

```bash
node src/cli.js serve     # start the server (default command)
node src/cli.js demo      # start with seeded demo data
node src/cli.js version   # print the version
node src/cli.js doctor    # check Node version, database path, and config
```

Equivalent npm scripts: `npm start`, `npm run demo`, `npm run version`,
`npm test`, `npm run lint`.

## Configuration

| Environment variable | Default                        | Purpose                                  |
| -------------------- | ------------------------------ | ---------------------------------------- |
| `PORT`               | `4321`                         | HTTP port to listen on                   |
| `DB_PATH`            | `./data/semester-ledger.db`    | SQLite database file location            |
| `NODE_ENV`           | *(unset)*                      | Set to `production` when deploying       |

That is the whole configuration surface, on purpose. There are no API keys,
no third-party services, and no telemetry to configure.

## How it works

- **Money is integer minor units.** An amount of 1,250.50 BDT is stored as
  `125050`. All arithmetic is exact integer math; formatting happens only at
  display time.
- **Balances are derived, not stored.** A wallet balance is the sum of its
  transactions and transfers, so the ledger can never disagree with itself.
- **Budgets read the ledger.** Envelope and zero-based status, pace, and
  safe-to-spend are computed from transactions, subscriptions, and the
  semester cycle at request time — there is no stale cached total.
- **Splits are a graph, settled minimally.** Group expenses create pairwise
  obligations; settle-up simplification nets them into the smallest practical
  set of payments.

The full design — modules, data model, auth, and scaling limits — is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The reasoning behind the
product, with December 2026 market evidence, is in
[docs/RESEARCH.md](docs/RESEARCH.md).

## API summary

Everything the PWA does goes through a JSON API under `/api`, authenticated
with a session cookie. Highlights:

| Area          | Endpoints                                                              |
| ------------- | ---------------------------------------------------------------------- |
| Auth          | `POST /api/auth/register`, `login`, `logout`, `GET /api/auth/me`       |
| Wallets       | `GET/POST /api/wallets`, `GET/PUT/DELETE /api/wallets/:id`             |
| Transactions  | `GET/POST /api/transactions` (filters), `PUT/DELETE …/:id`             |
| Transfers     | `GET/POST /api/transfers`                                              |
| Budgets       | `GET/POST /api/budgets`, `GET /api/budgets/status`                     |
| Goals         | `GET/POST /api/goals`, `POST /api/goals/:id/contribute`                |
| Subscriptions | `GET/POST /api/subscriptions`, `PUT/DELETE …/:id`                      |
| Groups        | `/api/groups`, members, expenses, balances, `POST …/settle`            |
| Analytics     | `GET /api/analytics/overview`, `GET /api/analytics/semester`           |
| Data          | `POST /api/import`, `GET /api/export`, `GET /api/backup`               |
| Rules         | `GET/POST /api/rules`, `DELETE /api/rules/:id`                         |
| Notifications | `GET /api/notifications`, `POST /api/notifications/:id/read`           |
| Admin         | `GET /api/admin/stats`, `GET /api/admin/users`                         |
| Health        | `GET /api/health`                                                      |

Full request/response examples: [docs/API.md](docs/API.md).

## Documentation

- [docs/RESEARCH.md](docs/RESEARCH.md) — market signals, competitors, the gap
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data model, security
- [docs/USER-GUIDE.md](docs/USER-GUIDE.md) — every feature, step by step
- [docs/API.md](docs/API.md) — complete API reference
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — local, Docker, proxy, backups
- [docs/FAQ.md](docs/FAQ.md) — common questions and honest limits
- [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) ·
  [CHANGELOG.md](CHANGELOG.md)

Sample import files live in [`examples/`](examples/):
`sample-transactions.csv` (generic template) and `sample-bkash.csv`
(bKash-style template).

## Roadmap

- Recurring transaction templates (weekly allowance, monthly rent) with
  one-tap confirmation.
- Receipt photo attachments stored alongside transactions.
- Multi-currency wallets with manual exchange-rate entries for students
  studying abroad.
- Shared budget envelopes for a flat (household food budget) on top of
  group splits.
- Optional read-only share links for a parent or guardian view.
- Import templates for more mobile-money and bank statement formats,
  contributed by users.

## FAQ (short version)

**Does it connect to my bank or bKash account?** No. Records are manual or
CSV-imported. That is a deliberate privacy and safety choice — see
[docs/FAQ.md](docs/FAQ.md).

**What does it cost?** Nothing. MIT-licensed, self-hosted, no paid tier.

**Can my whole flat use one instance?** Yes — each person gets their own
account and ledger, and roommate groups connect you for splits.

**Is my data safe?** It lives in one SQLite file on your machine or server.
Back it up by copying the file or using the built-in backup endpoint.

## License

[MIT](LICENSE) © 2026 Rafi (rafixbo).
