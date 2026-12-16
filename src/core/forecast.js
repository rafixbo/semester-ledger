// Cashflow summaries and simple forecasts. Amounts are integer minor
// units; transaction dates are ISO strings ("2026-12-16").

const DAY_MS = 86_400_000;

function monthOf(date) {
  return String(date).slice(0, 7);
}

function toDay(value) {
  const d = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new TypeError(`Invalid date: ${value}`);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function isoOf(dayMs) {
  return new Date(dayMs).toISOString().slice(0, 10);
}

/** Add whole calendar months to a day timestamp, clamping the day of month. */
function addMonths(dayMs, months) {
  const d = new Date(dayMs);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.getTime();
}

/**
 * Income vs expense per calendar month, sorted ascending by month.
 * Transfers are ignored. Months with no activity are omitted.
 */
export function monthlyCashflow(transactions) {
  const byMonth = new Map();
  for (const tx of transactions || []) {
    if (tx.type !== 'income' && tx.type !== 'expense') continue;
    const month = monthOf(tx.date);
    if (!byMonth.has(month)) byMonth.set(month, { month, incomeMinor: 0, expenseMinor: 0, netMinor: 0 });
    const row = byMonth.get(month);
    if (tx.type === 'income') row.incomeMinor += tx.amountMinor;
    else row.expenseMinor += tx.amountMinor;
    row.netMinor = row.incomeMinor - row.expenseMinor;
  }
  return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Expense totals per category, largest first, with each category's
 * percentage share of total spending (two decimal places).
 * Transactions without a type are treated as expenses.
 */
export function categoryBreakdown(transactions) {
  const totals = new Map();
  let grandTotal = 0;
  for (const tx of transactions || []) {
    if (tx.type && tx.type !== 'expense') continue;
    const category = tx.category || 'Other';
    totals.set(category, (totals.get(category) || 0) + tx.amountMinor);
    grandTotal += tx.amountMinor;
  }
  return [...totals.entries()]
    .map(([category, totalMinor]) => ({
      category,
      totalMinor,
      percent: grandTotal > 0 ? Math.round((totalMinor / grandTotal) * 10000) / 100 : 0,
    }))
    .sort((a, b) => b.totalMinor - a.totalMinor || a.category.localeCompare(b.category));
}

/**
 * Daily expense totals for one calendar year (for a spending heatmap).
 * Only days with spending are returned, sorted by date.
 */
export function spendingHeatmap(transactions, year) {
  const prefix = `${year}-`;
  const byDate = new Map();
  for (const tx of transactions || []) {
    if (tx.type && tx.type !== 'expense') continue;
    const date = String(tx.date).slice(0, 10);
    if (!date.startsWith(prefix)) continue;
    byDate.set(date, (byDate.get(date) || 0) + tx.amountMinor);
  }
  return [...byDate.entries()]
    .map(([date, totalMinor]) => ({ date, totalMinor }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Projected balance at a steady monthly net. Returns monthOffset 0
 * (today's balance) through `months`, inclusive.
 */
export function forecastBalance({ balanceMinor, monthlyNetMinor, months }) {
  if (!Number.isInteger(months) || months < 0) {
    throw new RangeError('months must be a non-negative integer');
  }
  return Array.from({ length: months + 1 }, (_, monthOffset) => ({
    monthOffset,
    balanceMinor: balanceMinor + monthlyNetMinor * monthOffset,
  }));
}

/**
 * Savings-goal trajectory: how many months at the current monthly
 * saving rate, how much per month the deadline actually requires,
 * whether the current rate is on track, and the projected finish date.
 * monthsNeeded/projectedDate are null when nothing is being saved.
 */
export function goalTrajectory({ targetMinor, savedMinor = 0, monthlyMinor = 0, deadline, today }) {
  const now = toDay(today ?? new Date());
  const remainingMinor = Math.max(0, targetMinor - savedMinor);

  if (remainingMinor === 0) {
    return {
      monthsNeeded: 0,
      requiredMonthlyMinor: 0,
      onTrack: true,
      projectedDate: isoOf(now),
    };
  }

  const monthsNeeded = monthlyMinor > 0 ? Math.ceil(remainingMinor / monthlyMinor) : null;

  let requiredMonthlyMinor = remainingMinor;
  if (deadline) {
    const due = toDay(deadline);
    if (due > now) {
      // Whole calendar months available, at least one.
      let months = 0;
      while (addMonths(now, months + 1) <= due) months += 1;
      const daysLeft = Math.round((due - now) / DAY_MS);
      const effectiveMonths = Math.max(1, months + (daysLeft > 0 && months === 0 ? 1 : 0));
      requiredMonthlyMinor = Math.ceil(remainingMinor / Math.max(1, effectiveMonths));
    }
  }

  return {
    monthsNeeded,
    requiredMonthlyMinor,
    onTrack: monthlyMinor >= requiredMonthlyMinor && monthlyMinor > 0,
    projectedDate: monthsNeeded == null ? null : isoOf(addMonths(now, monthsNeeded)),
  };
}
