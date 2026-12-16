# SemesterLedger — User Guide

Everything SemesterLedger does, and how to do it. If you just want to look
around first, start the demo (`node src/cli.js demo`) and sign in with
`demo@semesterledger.local` / `demo1234`.

## 1. Accounts

- **Register** with an email, display name, and password. The first account
  on a fresh instance becomes the admin.
- **Log in / out** from the top bar. Sessions persist across restarts of
  your browser; logging out invalidates the session immediately.
- Each account has its own wallets, budgets, and ledger. Roommate groups
  are the only place accounts meet.

## 2. Wallets

A wallet is anywhere your money sits: **cash**, a **bank** account, or a
**mobile-money** wallet such as bKash or Nagad.

1. Go to **Wallets → New wallet**.
2. Pick a kind (cash / bank / mobile money / other), name it ("bKash",
   "Hostel cash", "Bank"), set the currency, and enter the current balance
   as the opening balance.
3. The wallet balance from then on is opening balance + all transactions
   and transfers. You never edit a balance directly — you record what
   happened, and the balance follows.

Archive a wallet you no longer use; its history stays in reports.
Mobile-money wallets are **manual records** — SemesterLedger never connects
to bKash, Nagad, or your bank. CSV import (section 11) keeps them current
with little typing.

## 3. Transactions

- **Add income or expense** from the dashboard quick-add or the
  Transactions page: amount, wallet, category, date, note.
- **Categories** come with sensible student defaults (Food, Transport,
  Housing, Books, Exam Fees, Tutoring, Family Support…); add, rename, or
  recolor your own under **Categories**.
- **Filter** the ledger by wallet, category, type, date range, or text
  search. Totals for the current filter are shown at the top.
- **Edit or delete** any transaction; balances, budgets, and analytics
  update immediately because everything is derived from the ledger.
- **Reimbursable:** tick "someone owes me for this" on an expense (a
  roommate's share, a scholarship-repayable fee). It appears in your
  reimbursables list until you mark it reimbursed.

## 4. Transfers

Moving money between your own wallets (bank → bKash cash-in, ATM withdrawal
to cash) is a **transfer**, not income or spending:

1. **Transactions → New transfer**, pick from-wallet, to-wallet, amount.
2. Both balances update; budgets and cashflow correctly ignore it.

## 5. Budgets: envelopes and zero-based

Two methods, same screen — use one or mix them per category.

- **Envelope:** allocate an amount per category per period (weekly,
  monthly, or per semester). The envelope drains as you spend; when it is
  empty, you stop or consciously move money from another envelope.
- **Zero-based:** allocate *all* income for the period across categories
  and goals until **unassigned = 0**. Every taka has a job before the
  period starts.

**Pace** is shown on every budget: if 40% of the month has passed but 70%
of the Food envelope is gone, pace warns you *now*, not at month-end.
Budget status (spent, remaining, pace, projected end-of-period) is on the
Budgets page and summarized on the dashboard.

## 6. Safe-to-spend

The dashboard's headline number. It answers: *"What can I spend today
without endangering the rest of the cycle?"*

It is computed from your liquid wallet balances, minus subscription/bill
charges due before the cycle ends, minus remaining committed budget
amounts, divided by the days left. Spend less than it and tomorrow's
number grows; overspend and it shrinks. It is arithmetic on your own
records — not financial advice.

## 7. Semester-cycle planner

For lump-sum income — the way student money actually arrives.

1. **Semester → New cycle:** name ("Spring 2027"), start and end dates,
   the lump sum (scholarship, family transfer, loan disbursement).
2. Enter **fixed commitments** that must survive the whole cycle: rent,
   exam fees, subscriptions.
3. The planner shows the remaining amount as a **weekly and daily
   allowance**, plus a burn-down chart: your actual balance line against
   the ideal line that reaches zero exactly at finals.
4. Safe-to-spend uses the active cycle, so the daily number always knows
   how many days the money must last.

Add mid-semester income (tutoring, part-time work) as normal income
transactions; the allowance recalculates.

## 8. Savings goals

1. **Goals → New goal:** name, target amount, deadline, and the wallet the
   money sits in.
2. **Contribute** any amount at any time; progress, percentage, and the
   required-per-week figure to hit the deadline update instantly.
3. Goals can be part of a zero-based budget, so saving is allocated before
   spending, not from whatever is left.

## 9. Subscriptions and bills

1. **Subscriptions → New:** name, amount, wallet, category, cadence
   (weekly/monthly/yearly), next due date.
2. The page totals your recurring load per month and per year — small
   subscriptions stop hiding.
3. Upcoming charges feed safe-to-spend and generate notifications before
   they hit. Deactivate a subscription you cancelled; history remains.

## 10. Roommate groups, splits, and settle-up

1. **Groups → New group** ("Flat 4B"). Add members by account email, or as
   **named guests** for roommates who do not use the app.
2. **Add a shared expense:** who paid, amount, note, and the split — equal
   by default, or custom shares (bigger room pays more rent). Shares
   always sum exactly to the expense, down to the last poisha.
3. **Balances** show each member's net position: positive means the group
   owes them, negative means they owe the group.
4. **Settle up:** the app computes the simplified payment set — the fewest
   practical payments that zero everyone out — instead of everyone paying
   everyone. Record a payment when it happens (cash, bKash, bank — your
   choice; the app only records it) and balances update.
5. Your own share of a group expense can be mirrored into your personal
   ledger category so budgets see it too.

## 11. CSV import, export, and backup

- **Import:** **Data → Import**, choose a template — *generic* (the format
  of `examples/sample-transactions.csv`), *bKash-style* (see
  `examples/sample-bkash.csv`), or *bank statement* — pick the target
  wallet, and preview. Duplicates (same date, amount, wallet, note) are
  detected and skipped, so importing the same file twice is safe.
  Auto-categorize rules (section 12) run during import.
- **Export:** download all transactions as CSV any time. Your data is
  yours; there is no lock-in.
- **Backup:** download a full database backup from **Data → Backup**, or
  copy the SQLite file directly. Restore by replacing the database file
  and restarting.

## 12. Auto-categorize rules

**Rules → New rule:** if a transaction note contains *rickshaw* (or
*bus fare*, *canteen*, …), assign category *Transport*. Rules apply to new
entries and CSV imports, in priority order, so most transactions categorize
themselves after a week of use.

## 13. Analytics

- **Cashflow:** income vs. spending over time, by week or month.
- **Category breakdown:** where the money actually goes, ranked.
- **Spending heatmap:** day-of-week × week grid that makes habits visible
  (weekend food spending, anyone?).
- **Forecast:** projected balance at cycle end from your recent burn rate,
  against the ideal semester line.
- **Net worth:** total across wallets over time — the one graph that should
  trend up across semesters.

## 14. Notifications

The in-app inbox collects bill-due reminders, budget pace warnings, goal
milestones, and settle-up nudges. Mark them read individually or all at
once. There is no email or push infrastructure — notifications live in the
app, computed from your ledger.

## 15. Admin (instance owners)

The first registered user is admin. **Admin** shows instance stats (user
count, transaction count, database size) and the user list, and can
disable accounts. Admins cannot see other users' ledgers — stats are
counts, not contents.

## 16. PWA and themes

- **Install:** open the site on your phone and choose "Add to Home Screen".
  SemesterLedger installs as a PWA with an app shell that loads instantly
  on flaky campus Wi-Fi.
- **Theme:** dark and light themes follow your system setting by default
  and can be pinned in Settings.
