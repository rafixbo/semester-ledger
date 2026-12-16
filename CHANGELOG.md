# Changelog

All notable changes to SemesterLedger are documented here. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-16

### Added

- **Wallets** for cash, bank, and mobile money (bKash/Nagad-style manual
  records), with derived balances and archiving.
- **Transactions and transfers** with categories, notes, reimbursable
  flags, and full filtering (wallet, category, type, date range, search).
- **Envelope and zero-based budgets** with per-budget pace indicators and
  a zero-based unassigned amount.
- **Safe-to-spend** daily figure computed from balances, upcoming bills,
  budget commitments, and days left in the cycle.
- **Semester-cycle planner** for lump-sum income: fixed commitments,
  weekly/daily allowances, and burn-down against the ideal line.
- **Savings goals** with deadlines, contributions, and required-per-week
  tracking.
- **Subscriptions and bills** with cadences, due dates, and monthly/yearly
  recurring totals.
- **Roommate groups** with equal/custom splits, named guest members,
  per-member balances, reimbursables, and settle-up simplification.
- **Analytics**: cashflow, category breakdown, spending heatmap, balance
  forecast, and net worth.
- **CSV import** with generic, bKash-style, and bank-statement templates
  plus duplicate detection; CSV export and full database backup.
- **Auto-categorize rules** applied on entry and import.
- **Notifications** inbox for bill dues, budget pace, goal milestones, and
  settle-up reminders.
- **Multi-user accounts** with scrypt password hashing, session cookies,
  and an admin view (instance stats, user management).
- **PWA frontend** with dark/light themes and home-screen install.
- **CLI**: `node src/cli.js serve|demo|version|doctor`, default port 4321,
  seeded demo account in demo mode only.
- **Zero runtime dependencies** on Node >= 22; single SQLite database;
  integer minor units for all money.
- **Docker image and Compose file** (non-root, `/data` volume, health
  check), CI across Node 22/24, and a tag-driven release workflow
  (source zip, SHA256SUMS, GHCR image, GitHub release).
- Documentation set: research, architecture, user guide, API reference,
  deployment guide, and FAQ, plus sample import CSVs in `examples/`.
