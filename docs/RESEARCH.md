# SemesterLedger — Research

Research gathered 2026-12-16. Every claim below cites the source it came
from; star counts and pricing are as observed on that date and will drift.

## The short version

December 2026's finance launches are dominated by private, offline,
no-bank-connection trackers. Student-budgeting analyses from the same period
describe the same unmet need from the other side: student income is lumpy,
shared-housing splits are constant friction, and students currently stitch
together a budgeting app (YNAB, Goodbudget) with a separate splitter
(Splitwise). No flagship self-hosted, student-first suite combines
envelope/zero-based budgets, roommate splits and reimbursables, mobile-money
wallets, and semester-cycle safe-to-spend in one no-bank-connection package.
That combination is SemesterLedger.

## Signal 1: private, offline, no-bank-connection is the winning pitch

Product Hunt's December 2026 finance launches are dominated by trackers
whose headline feature is what they do *not* do — no bank connection, no
sign-up, data on-device:

| Product | Launched | Pitch |
| --- | --- | --- |
| [Pocket Clear](https://www.producthunt.com/products/pocket-clear-2) | 2026-12-08 | On-device capture, explicitly no bank connection |
| [OpenJot](https://www.producthunt.com/products/openjot) | 2026-12-07 | Open-source, local SQLite, payday budgeting, IOUs |
| Expense Tracker: Budget App | 2026-12-08 | Offline, no sign-up |
| [Manna](https://www.producthunt.com/products/manna-3) | 2026-12-08 | Local-first budgets, goals, and bills |
| [MoneyArchive](https://www.producthunt.com/products/moneyarchive) | 2026-12-07 | Personal finance archive |
| StreamyNote | 2026-12-08 | Subscriptions and assets tracking |

Read together, these launches say users — especially young users with little
money and less trust — prefer recording money themselves over handing bank
credentials to an aggregator. OpenJot is the closest cousin (open-source,
local SQLite, IOUs), which validates the technical shape: a local database
and manual records are a feature, not a limitation.

SemesterLedger takes that validated shape and adds the two things none of
these launches center: a **semester-cycle model of income** and **roommate
group splits with settle-up simplification**, plus mobile-money wallets
(bKash/Nagad-style) that matter enormously to students in Bangladesh and
similar markets and are invisible to US-centric trackers.

## Signal 2: student money is lumpy, shared, and underserved

Student budgeting analyses published in December 2026 converge on the same
diagnosis:

- **Income is lumpy, not monthly.** Semester lump sums (scholarships, family
  transfers, loan disbursements) plus irregular part-time or tutoring income
  do not fit paycheck-shaped budgeting.
- **Shared housing splits are a constant friction.** Rent shares, utilities,
  groceries, and wifi are split every week, and tracking who owes whom is a
  recurring social problem, not an accounting nicety.
- **Students stitch tools together.** The standard recommended stack is a
  budgeting app plus a splitter: YNAB (free student year, then **$109/yr** —
  a hard sell on a student budget), Goodbudget for envelopes, and Splitwise
  for roommates. Budget and splitter are needed *together*, because a shared
  grocery run is simultaneously a budget event and a debt event.

Sources:

- [Bluenose Analytics — Best expense tracker app for college students](https://www.bluenoseanalytics.com/blog/best-expense-tracker-app-for-college-students/)
- [BudgetLabs — Best budgeting app for college students](https://www.budgetlabs.io/blog/best-budgeting-app-for-college-students)
- [GoodListicle — Budgeting apps for college students](https://goodlisticle.com/blog/budgeting-apps-for-college-students)

The pricing point matters: when the flagship zero-based budgeting tool costs
$109/yr after a free student year, a free, self-hosted, zero-based +
envelope tool with splits built in is not a compromise — it is the only
version of that workflow many students can keep after graduation.

## Signal 3: the open-source landscape has no student-first flagship

GitHub competitors checked 2026-12-16 via `gh search`:

| Project | Stars (2026-12-16) | What it is | What it lacks for students |
| --- | ---: | --- | --- |
| wealthfolio/wealthfolio | ~10,000 | Local-first finance and investments | Investment-centric; no roommate splits, no semester cycle |
| getmoneynote/moneynote | 1,367 | Personal money notebook | General-purpose; no student cycle or group settle-up focus |
| flow-mn/flow | 535 | Flutter expense tracker | Mobile app; not a self-hosted multi-user platform |
| hisabi-app/hisabi | 461 | SMS-parser based tracker | Depends on bank SMS formats; not a budgeting suite |
| cachebag/payme | 389 | Payment/IOU tracking | IOUs only; no budgets, wallets, or analytics |

The pattern: large local-first finance exists (Wealthfolio), and small
single-purpose trackers exist (IOUs, SMS parsing, mobile expense lists).
The gap is the *combination* aimed at students:

> **No flagship self-hosted student-first suite combines envelope/zero-based
> budgets + roommate splits/reimbursables + mobile-money wallets +
> semester-cycle safe-to-spend in one no-bank-connection package.**

Each ingredient is individually validated by the signals above. Nobody has
put them in one box a student can run on a cheap VPS or a laptop.

## Positioning context: the student software stack

In the wider student stack, Anki (flashcards), Forest (focus), and Notion
(notes) dominate their slots. Finance is the unserved daily-software slot:
students open a study app every day and a budgeting app never, because the
budgeting apps were not built for semester-shaped money. SemesterLedger is
positioned to sit next to the study tools — same daily-open habit, same
student-first design, same respect for a small budget (free, self-hosted).

## Why now

1. **The privacy pitch just won a launch cycle.** December 2026's Product
   Hunt finance cohort proved "no bank connection, your data stays yours"
   is a headline, not fine print.
2. **Zero-dependency Node + SQLite is finally boring.** Node >= 22 ships a
   stable-enough standard library (including SQLite access patterns and a
   test runner) to build a real platform with no `node_modules` — which
   makes self-hosting a one-command act and supply-chain risk near zero.
3. **Mobile money is where student money lives.** In Bangladesh and much of
   South Asia, bKash/Nagad-style wallets are the primary account. Tools
   that model only "checking/savings" miss the actual ledger.
4. **The $109/yr cliff.** Every cohort of students ages out of YNAB's free
   student year into a price they cannot justify. A free, owned alternative
   catches them at exactly that moment.

## Target users

- **Primary:** university/college students living in hostels, dorms, or
  shared flats, funded by semester lump sums plus small irregular income,
  holding money across cash + bank + mobile money, splitting shared costs
  with roommates.
- **Secondary:** recent graduates keeping the same system; small student
  clubs and societies tracking shared funds; families running one instance
  for a student away from home.
- **Explicitly not:** investors (use Wealthfolio), businesses needing
  double-entry accounting, or anyone who wants automatic bank sync — that
  is a deliberate non-goal.

## Risks and honest limits

- **Manual entry is friction.** No bank connection means the ledger is only
  as current as the user's last entry. Mitigations: CSV import with dedupe,
  auto-categorize rules, quick-add PWA. The friction is real and is the
  price of the privacy model users are asking for.
- **No real bKash/Nagad/bank integration.** Mobile-money wallets are manual
  records. Any future integration would need official APIs and user
  consent; scraping or credential-based sync is out of scope permanently.
- **Single-instance SQLite.** One process, one database file. Perfect for a
  student or a flat; not a horizontally scaled SaaS. See
  [ARCHITECTURE.md](ARCHITECTURE.md) for the scaling ceiling.
- **Not financial advice.** Safe-to-spend and forecasts are arithmetic on
  the user's own records, not recommendations.
- **Retention risk.** Budgeting tools die when entry stops. The semester
  planner and safe-to-spend number exist to give a daily reason to open the
  app; whether that is enough is an empirical question.
- **Trust risk.** Self-hosting shifts backup responsibility to the user.
  One-file backup/export is the mitigation; documentation must say so
  plainly (and does, in [DEPLOYMENT.md](DEPLOYMENT.md)).
