# SemesterLedger — API Reference

All endpoints are JSON over HTTP under `/api`. The PWA uses exactly this
API; anything the UI can do, you can script.

## Conventions

- **Auth:** session cookie (`HttpOnly`, `SameSite=Lax`) issued by
  `POST /api/auth/login` or `register`. Send it with every request except
  `GET /api/health` and the auth endpoints themselves.
- **Money:** all amounts are **integer minor units** (poisha/cents).
  `125050` means 1,250.50. Field names end in `_minor` where ambiguity is
  possible. Never send floats for money.
- **Dates:** `YYYY-MM-DD`. Timestamps: ISO 8601 UTC.
- **Errors:** non-2xx responses return
  `{ "error": { "code": "validation_error", "message": "..." } }`.
  Common codes: `unauthorized` (401), `forbidden` (403), `not_found`
  (404), `validation_error` (400), `conflict` (409).
- **Ownership:** every resource is scoped to the signed-in user. Asking for
  another user's resource returns `404`, not `403` — existence is not
  leaked.
- **Pagination:** list endpoints accept `?limit=` (default 100, max 500)
  and `?offset=`, and return `{ "items": [...], "total": N }` where noted.

## Health

### `GET /api/health`

No auth. Used by the Docker health check.

```json
{ "status": "ok", "version": "1.0.0", "uptime_seconds": 3600 }
```

## Auth

### `POST /api/auth/register`

```json
// request
{ "email": "rafi@example.com", "password": "a-strong-password", "display_name": "Rafi" }

// 201 response (session cookie set)
{ "user": { "id": 1, "email": "rafi@example.com", "display_name": "Rafi", "is_admin": true, "currency": "BDT" } }
```

The first user on an instance becomes admin. Duplicate email → `409`.

### `POST /api/auth/login`

```json
// request
{ "email": "rafi@example.com", "password": "a-strong-password" }

// 200 response (session cookie set)
{ "user": { "id": 1, "email": "rafi@example.com", "display_name": "Rafi", "is_admin": true, "currency": "BDT" } }
```

Wrong credentials → `401` with a generic message.

### `POST /api/auth/logout`

Deletes the session and clears the cookie. `200 { "ok": true }`.

### `GET /api/auth/me`

```json
{ "user": { "id": 1, "email": "rafi@example.com", "display_name": "Rafi", "is_admin": true, "currency": "BDT" } }
```

## Wallets

Wallet kinds: `cash`, `bank`, `mobile_money`, `other`. Balances are
derived from transactions and transfers.

### `GET /api/wallets`

```json
{
  "items": [
    { "id": 1, "name": "bKash", "kind": "mobile_money", "currency": "BDT",
      "opening_balance_minor": 500000, "balance_minor": 342150, "archived": false }
  ]
}
```

### `POST /api/wallets`

```json
// request
{ "name": "Nagad", "kind": "mobile_money", "currency": "BDT", "opening_balance_minor": 200000 }

// 201 response: the created wallet, same shape as above
```

### `GET /api/wallets/:id` · `PUT /api/wallets/:id` · `DELETE /api/wallets/:id`

`PUT` accepts any subset of `name`, `kind`, `currency`, `archived`.
`DELETE` removes the wallet and its transactions; prefer archiving.

## Categories

### `GET /api/categories`

```json
{ "items": [ { "id": 3, "name": "Food", "kind": "expense", "color": "#e11d48", "icon": "utensils" } ] }
```

### `POST /api/categories`

```json
{ "name": "Photocopy", "kind": "expense", "color": "#2563eb", "icon": "copy" }
```

### `PUT /api/categories/:id` · `DELETE /api/categories/:id`

Deleting a category leaves its transactions uncategorized (`category_id: null`).

## Transactions

### `GET /api/transactions`

Filters (all optional, combinable): `wallet_id`, `category_id`,
`type` (`income`|`expense`), `from`, `to` (dates), `q` (note search),
`reimbursable` (`true`|`false`), plus `limit`/`offset`.

```json
{
  "items": [
    { "id": 42, "wallet_id": 1, "category_id": 3, "type": "expense",
      "amount_minor": 120000, "date": "2026-09-02", "note": "Weekly groceries",
      "reimbursable": false, "reimbursed_at": null }
  ],
  "total": 1,
  "totals": { "income_minor": 0, "expense_minor": 120000 }
}
```

### `POST /api/transactions`

```json
// request — category_id may be omitted; auto-categorize rules then apply
{ "wallet_id": 1, "category_id": 3, "type": "expense", "amount_minor": 120000,
  "date": "2026-09-02", "note": "Weekly groceries", "reimbursable": false }

// 201 response: the created transaction
```

### `PUT /api/transactions/:id` · `DELETE /api/transactions/:id`

`PUT` accepts any subset of the create fields, including
`reimbursed_at` to close a reimbursable.

## Transfers

### `GET /api/transfers`

```json
{ "items": [ { "id": 7, "from_wallet_id": 2, "to_wallet_id": 1,
               "amount_minor": 300000, "date": "2026-09-20", "note": "Cash in" } ] }
```

### `POST /api/transfers`

```json
{ "from_wallet_id": 2, "to_wallet_id": 1, "amount_minor": 300000,
  "date": "2026-09-20", "note": "Cash in" }
```

Transfers move balances; they never count as income or spending.
`DELETE /api/transfers/:id` removes one.

## Budgets

Methods: `envelope`, `zero_based`. Periods: `weekly`, `monthly`, `semester`.

### `GET /api/budgets`

```json
{ "items": [ { "id": 5, "name": "Food", "category_id": 3, "method": "envelope",
               "amount_minor": 600000, "period": "monthly", "starts_on": "2026-09-01" } ] }
```

### `POST /api/budgets`

```json
{ "name": "Food", "category_id": 3, "method": "envelope",
  "amount_minor": 600000, "period": "monthly", "starts_on": "2026-09-01" }
```

### `PUT /api/budgets/:id` · `DELETE /api/budgets/:id`

### `GET /api/budgets/status`

Computed status for the current period of every budget, plus the
zero-based unassigned amount and safe-to-spend:

```json
{
  "budgets": [
    { "id": 5, "name": "Food", "method": "envelope", "period": "monthly",
      "amount_minor": 600000, "spent_minor": 420000, "remaining_minor": 180000,
      "period_start": "2026-09-01", "period_end": "2026-09-30",
      "elapsed_fraction": 0.4, "spent_fraction": 0.7, "pace": "over" }
  ],
  "zero_based": { "income_minor": 3400000, "allocated_minor": 3100000, "unassigned_minor": 300000 },
  "safe_to_spend_minor": 18500
}
```

`pace` is one of `under`, `on_track`, `over`.

## Goals

### `GET /api/goals`

```json
{ "items": [ { "id": 2, "name": "New laptop", "target_minor": 6500000,
               "saved_minor": 2100000, "deadline": "2027-01-15", "wallet_id": 2,
               "required_per_week_minor": 275000 } ] }
```

### `POST /api/goals`

```json
{ "name": "New laptop", "target_minor": 6500000, "deadline": "2027-01-15", "wallet_id": 2 }
```

### `PUT /api/goals/:id` · `DELETE /api/goals/:id`

### `POST /api/goals/:id/contribute`

```json
// request
{ "amount_minor": 500000, "date": "2026-09-21", "note": "Tutoring income" }

// 200 response: the goal with updated saved_minor
```

## Subscriptions

Cadences: `weekly`, `monthly`, `yearly`.

### `GET /api/subscriptions`

```json
{
  "items": [ { "id": 4, "name": "Music streaming", "amount_minor": 29900,
               "wallet_id": 1, "category_id": 9, "cadence": "monthly",
               "next_due_on": "2026-10-05", "active": true } ],
  "monthly_total_minor": 124900,
  "yearly_total_minor": 1498800
}
```

### `POST /api/subscriptions`

```json
{ "name": "Music streaming", "amount_minor": 29900, "wallet_id": 1,
  "category_id": 9, "cadence": "monthly", "next_due_on": "2026-10-05" }
```

### `PUT /api/subscriptions/:id` · `DELETE /api/subscriptions/:id`

Set `active: false` to retire a cancelled subscription without losing history.

## Groups, splits, settle-up

Members may be registered users or named guests (`user_id: null`).

### `GET /api/groups` · `POST /api/groups`

```json
// POST request
{ "name": "Flat 4B", "currency": "BDT" }

// response item
{ "id": 1, "name": "Flat 4B", "currency": "BDT", "owner_id": 1, "member_count": 3 }
```

### `GET /api/groups/:id/members` · `POST /api/groups/:id/members`

```json
// POST request — either user_id (registered) or display_name (guest)
{ "display_name": "Roommate A" }

// response item
{ "id": 11, "group_id": 1, "user_id": null, "display_name": "Roommate A" }
```

### `GET /api/groups/:id/expenses` · `POST /api/groups/:id/expenses`

```json
// POST request — omit shares for an equal split among all members;
// provide shares for a custom split (must sum to amount_minor exactly)
{ "paid_by_member_id": 10, "amount_minor": 360000, "date": "2026-09-10",
  "note": "Shared groceries", "category_id": 3,
  "shares": [ { "member_id": 10, "share_minor": 120000 },
              { "member_id": 11, "share_minor": 120000 },
              { "member_id": 12, "share_minor": 120000 } ] }

// response: the expense with its shares
```

### `GET /api/groups/:id/balances`

Net position per member. Positive: the group owes them. Negative: they owe.

```json
{ "balances": [ { "member_id": 10, "display_name": "Rafi", "balance_minor": 240000 },
                { "member_id": 11, "display_name": "Roommate A", "balance_minor": -120000 },
                { "member_id": 12, "display_name": "Roommate B", "balance_minor": -120000 } ] }
```

### `POST /api/groups/:id/settle`

With no body, returns the simplified settle-up plan (fewest practical
payments). With a payment body, records that settlement:

```json
// POST {} → plan
{ "plan": [ { "from_member_id": 11, "to_member_id": 10, "amount_minor": 120000 },
            { "from_member_id": 12, "to_member_id": 10, "amount_minor": 120000 } ] }

// POST a recorded payment
{ "from_member_id": 11, "to_member_id": 10, "amount_minor": 120000, "date": "2026-09-15" }
// → 201 { "settlement": { ... }, "balances": [ ...updated... ] }
```

## Analytics

### `GET /api/analytics/overview`

Query: `from`, `to` (default: current month), `granularity`
(`week`|`month`).

```json
{
  "cashflow": [ { "period": "2026-09", "income_minor": 3400000, "expense_minor": 2150000 } ],
  "by_category": [ { "category_id": 3, "name": "Food", "expense_minor": 820000 } ],
  "heatmap": [ { "date": "2026-09-02", "expense_minor": 120000 } ],
  "net_worth_minor": 4850150,
  "net_worth_series": [ { "date": "2026-09-01", "net_worth_minor": 5200000 } ],
  "forecast": { "daily_burn_minor": 71666, "projected_end_balance_minor": 910000,
                "projected_end_date": "2026-09-30" }
}
```

### `GET /api/analytics/semester`

The active semester cycle: allowance math and burn-down vs. ideal.

```json
{
  "cycle": { "id": 1, "name": "Fall 2026", "starts_on": "2026-09-01",
             "ends_on": "2026-12-20", "lump_sum_minor": 6000000,
             "fixed_commitments_minor": 2400000 },
  "days_total": 111, "days_elapsed": 20, "days_left": 91,
  "daily_allowance_minor": 32432, "weekly_allowance_minor": 227027,
  "safe_to_spend_minor": 18500,
  "burn_down": [ { "date": "2026-09-01", "actual_minor": 6000000, "ideal_minor": 6000000 } ]
}
```

`POST /api/analytics/semester` creates/replaces the active cycle with the
`cycle` fields above. Returns `404` from `GET` when no cycle exists.

## Import, export, backup

### `POST /api/import`

Templates: `generic`, `bkash`, `bank`. Send the CSV as the request body
with query parameters, or as JSON with a `csv` string field:

```json
{ "template": "bkash", "wallet_id": 1, "csv": "Date,Transaction Type,...\n..." }
```

```json
// response — duplicates are skipped, never double-inserted
{ "imported": 8, "skipped_duplicates": 2, "skipped_invalid": 0,
  "errors": [] }
```

See [`../examples/sample-transactions.csv`](../examples/sample-transactions.csv)
(generic) and [`../examples/sample-bkash.csv`](../examples/sample-bkash.csv)
(bKash-style) for exact column layouts. Generic columns:
`date,type,amount,wallet,category,note` where `amount` is a decimal in
major units and `type` is `income` or `expense`. bKash-style columns:
`Date,Transaction Type,Amount (BDT),Counterparty,Transaction ID,Reference`;
`Received Money`/`Cash In` map to income, everything else to expense.

### `GET /api/export`

Downloads all of the user's transactions as CSV (generic template format),
`Content-Type: text/csv`.

### `GET /api/backup`

Downloads a full SQLite database backup of the instance (admin only),
`Content-Type: application/octet-stream`. Restore by replacing the
database file and restarting — see [DEPLOYMENT.md](DEPLOYMENT.md).

## Rules

### `GET /api/rules` · `POST /api/rules` · `DELETE /api/rules/:id`

```json
// POST request — note containing match_text (case-insensitive) gets category_id
{ "match_text": "rickshaw", "category_id": 4, "priority": 10 }

// response item
{ "id": 6, "match_text": "rickshaw", "category_id": 4, "priority": 10 }
```

Rules apply to new transactions without a category and to CSV imports,
highest priority first.

## Notifications

### `GET /api/notifications`

```json
{ "items": [ { "id": 9, "kind": "bill_due", "title": "Music streaming due in 2 days",
               "body": "299.00 BDT from bKash on 2026-10-05",
               "read_at": null, "created_at": "2026-10-03T08:00:00Z" } ],
  "unread": 1 }
```

Kinds: `bill_due`, `budget_pace`, `goal_milestone`, `settle_reminder`.

### `POST /api/notifications/:id/read` · `POST /api/notifications/read-all`

Mark one or all notifications read. `200 { "ok": true }`.

## Admin

Admin only (`is_admin`); other users get `403`.

### `GET /api/admin/stats`

Counts only — never other users' ledger contents.

```json
{ "users": 4, "transactions": 1832, "wallets": 11, "groups": 2,
  "database_bytes": 1048576, "version": "1.0.0", "uptime_seconds": 86400 }
```

### `GET /api/admin/users`

```json
{ "items": [ { "id": 1, "email": "rafi@example.com", "display_name": "Rafi",
               "is_admin": true, "disabled": false, "created_at": "2026-09-01T00:00:00Z" } ] }
```

### `PUT /api/admin/users/:id`

```json
{ "disabled": true }
```

Disabling a user blocks login and invalidates their sessions.
