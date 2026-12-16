# SemesterLedger — FAQ

## Does it connect to my bank, bKash, or Nagad account?

No — deliberately. There is no bank or mobile-money integration, no
credential entry, no scraping. Wallets for bKash/Nagad/bank are manual
records you maintain, helped by CSV import. That means there are no
financial credentials in the system to leak, and the app works the same
for cash, which no aggregator can see anyway.

## Is it financial advice?

No. Safe-to-spend, pace, forecasts, and semester allowances are arithmetic
on records you entered. They tell you what your own numbers imply, not what
you should do with your money.

## What does it cost?

Nothing. MIT-licensed and self-hosted. If you run it on a VPS, you pay for
the VPS; on your own laptop or a home server, it is free end to end. There
is no paid tier and no feature held back.

## Why zero dependencies?

So that installing is `node src/cli.js serve` and nothing else — no
`node_modules`, no supply-chain surprises, no version rot. Node >= 22's
standard library covers HTTP, SQLite, crypto, and testing. It also means
the whole codebase is auditable in an afternoon.

## Can my whole flat use one instance?

Yes. Each person registers their own account with a private ledger, and
roommate groups connect accounts (or named guests without accounts) for
shared expenses, balances, and settle-up. The first registered user is the
admin.

## How many users can one instance handle?

It is a single process backed by one SQLite file — comfortable for a
student, a flat, or a small club (tens of users). It is not a horizontally
scaled multi-tenant service, and it does not pretend to be. See
[ARCHITECTURE.md](ARCHITECTURE.md) for the scaling discussion.

## Where is my data? How do I back it up?

In one SQLite file (default `./data/semester-ledger.db`, configurable with
`DB_PATH`). Back up by copying that file, or use **Data → Backup** in the
app. Export everything as CSV any time. Restore by putting the file back
and restarting. If you self-host, backups are your responsibility — the
one-file design makes them trivial.

## What currencies are supported?

Any currency code you set on a wallet. Amounts are stored as integer minor
units (poisha/cents), so arithmetic is exact. Multi-currency conversion
between wallets is manual (record the transfer amounts you actually got);
automatic exchange rates are on the roadmap, not in v1.

## Envelope or zero-based — which should I use?

Envelope if you think in spending caps ("Food gets 6,000 this month").
Zero-based if you think in assignments ("every taka of this semester's
lump sum has a job"). SemesterLedger supports both, per category, and the
semester planner pairs naturally with zero-based: allocate the lump sum
across the whole cycle until unassigned reaches zero.

## What is "pace" and why does it matter?

Pace compares how much of a budget you have spent with how much of the
period has passed. 70% of the Food envelope gone with 40% of the month
elapsed means you will run dry around day 20 — pace tells you on day 12,
while there is still time to adjust.

## How does settle-up simplification work?

Group expenses create a web of small debts. Instead of everyone paying
everyone, the app nets each member's position and matches largest debtors
with largest creditors, producing a small set of payments that zeroes
everyone. You still pay each other however you like — cash, bKash, bank —
and record it; the app never moves money.

## Can I import my existing spreadsheet or statements?

Yes. CSV import supports a generic template, a bKash-style template, and a
bank-statement template, with duplicate detection so re-importing is safe.
Samples are in [`../examples/`](../examples/). Auto-categorize rules run
during import.

## Does it work offline?

The PWA app shell is cached for instant loading and home-screen install,
but the ledger lives on your server — recording transactions needs a
connection to your instance. On a home network or a cheap VPS that is
rarely a problem; a fully offline sync engine is out of scope for v1.

## I forgot my password. Now what?

There is no email reset (no email infrastructure by design). The instance
admin can reset your password, or — if you are the admin and self-hosting —
you have the database file and full control. Keep your password somewhere
safe.

## Is the demo account safe to leave running?

No. `demo@semesterledger.local` / `demo1234` is public knowledge and
exists only in demo seed data. Use the demo to look around, then run
`serve` for real use and register your own account.

## How do I report a bug or request a feature?

Open an issue on GitHub. For security problems, follow
[../SECURITY.md](../SECURITY.md) instead of filing a public issue.
