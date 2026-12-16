// Budget envelope maths. All amounts are integer minor units.
// Dates may be ISO strings ("2026-12-16") or Date objects; day counts
// are inclusive of both period endpoints.

const DAY_MS = 86_400_000;

function toDay(value, name) {
  const d = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new TypeError(`${name} must be a valid date`);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

/**
 * Status of one budget envelope for a period.
 * pacePercent is how far through the period today is (0-100);
 * onTrack is true when spending is at or behind that pace;
 * projectedMinor extrapolates current spending to the period end;
 * dailyAllowanceMinor is what can still be spent per remaining day
 * (today included) without exceeding the limit.
 */
export function envelopeStatus({ limitMinor, spentMinor, periodStart, periodEnd, today }) {
  const start = toDay(periodStart, 'periodStart');
  const end = toDay(periodEnd, 'periodEnd');
  const now = toDay(today ?? new Date(), 'today');
  if (end < start) throw new RangeError('periodEnd must not be before periodStart');

  const totalDays = Math.round((end - start) / DAY_MS) + 1;
  const elapsedDays = Math.min(Math.max(Math.round((now - start) / DAY_MS) + 1, 0), totalDays);
  const daysLeft = Math.max(Math.round((end - now) / DAY_MS) + 1, 0);

  const remainingMinor = limitMinor - spentMinor;
  const percentUsed = limitMinor > 0
    ? round2((spentMinor / limitMinor) * 100)
    : (spentMinor > 0 ? 100 : 0);
  const pacePercent = round2((elapsedDays / totalDays) * 100);
  const projectedMinor = elapsedDays > 0
    ? Math.round((spentMinor / elapsedDays) * totalDays)
    : spentMinor;
  const onTrack = now < start
    ? spentMinor <= limitMinor
    : projectedMinor <= limitMinor;
  const dailyAllowanceMinor = daysLeft > 0
    ? Math.max(0, Math.floor(remainingMinor / daysLeft))
    : Math.max(0, remainingMinor);

  return {
    remainingMinor,
    percentUsed,
    pacePercent,
    onTrack,
    projectedMinor,
    dailyAllowanceMinor,
  };
}

/**
 * Zero-based budgeting check: every unit of income should be assigned
 * to a category. unassignedMinor is income not yet allocated (negative
 * when over-allocated).
 */
export function zeroBased({ incomeMinor, allocations = [] }) {
  const allocatedMinor = allocations.reduce((sum, a) => sum + (a.amountMinor || 0), 0);
  const unassignedMinor = incomeMinor - allocatedMinor;
  return {
    allocatedMinor,
    unassignedMinor,
    overAllocated: unassignedMinor < 0,
  };
}

/**
 * Safe-to-spend: balance minus upcoming bills and goal reserves,
 * spread over the days left. safeMinor may be negative when bills and
 * reserves exceed the balance; perDayMinor follows it.
 */
export function safeToSpend({ balanceMinor, upcomingBillsMinor = 0, goalReserveMinor = 0, daysLeft }) {
  const safeMinor = balanceMinor - upcomingBillsMinor - goalReserveMinor;
  const perDayMinor = Number.isInteger(daysLeft) && daysLeft > 0
    ? Math.floor(safeMinor / daysLeft)
    : safeMinor;
  return { safeMinor, perDayMinor };
}

/**
 * Next period's limit with rollover. Unspent money carries over, capped
 * at capMinor when given (uncapped otherwise). Overspending carries as
 * debt and reduces the next limit, floored at zero.
 */
export function rollover({ limitMinor, spentMinor, capMinor }) {
  const leftover = limitMinor - spentMinor;
  const carried = leftover > 0 && capMinor != null
    ? Math.min(leftover, Math.max(0, capMinor))
    : leftover;
  return Math.max(0, limitMinor + carried);
}
