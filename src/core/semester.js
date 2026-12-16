// Semester lump-sum planning and subscription cycles.
// Amounts are integer minor units; dates are ISO strings.

import { splitEvenly } from './money.js';

const DAY_MS = 86_400_000;
const CYCLE_MONTHS = { monthly: 1, quarterly: 3, yearly: 12 };

function toDay(value, name) {
  const d = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new TypeError(`${name} must be a valid date`);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function isoOf(dayMs) {
  return new Date(dayMs).toISOString().slice(0, 10);
}

function addMonthsClamped(dayMs, months) {
  const d = new Date(dayMs);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.getTime();
}

/**
 * Plan a semester lump sum (for example a scholarship or family
 * transfer paid once). Fixed monthly costs are reserved first; the
 * remaining discretionary money is spread evenly over the calendar
 * months the semester touches. allowanceMinor is the spendable amount
 * per month after fixed costs; dailyMinor/weeklyMinor derive from the
 * same discretionary total over the semester's days.
 */
export function semesterPlan({ lumpMinor, startDate, endDate, fixedMonthlyMinor = 0 }) {
  const start = toDay(startDate, 'startDate');
  const end = toDay(endDate, 'endDate');
  if (end < start) throw new RangeError('endDate must not be before startDate');

  const startD = new Date(start);
  const endD = new Date(end);
  const monthCount = (endD.getUTCFullYear() - startD.getUTCFullYear()) * 12
    + (endD.getUTCMonth() - startD.getUTCMonth()) + 1;

  const discretionaryMinor = Math.max(0, lumpMinor - fixedMonthlyMinor * monthCount);
  const allowances = splitEvenly(discretionaryMinor, monthCount);
  const months = allowances.map((allowanceMinor, i) => {
    const d = new Date(Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth() + i, 1));
    return { month: d.toISOString().slice(0, 7), allowanceMinor };
  });

  const totalDays = Math.round((end - start) / DAY_MS) + 1;
  const dailyMinor = Math.floor(discretionaryMinor / totalDays);
  return { months, dailyMinor, weeklyMinor: dailyMinor * 7 };
}

/**
 * Replan mid-semester: given what is left today, how much can be spent
 * per day/week until the end date (both endpoints inclusive).
 */
export function replan({ remainingMinor, today, endDate }) {
  const now = toDay(today ?? new Date(), 'today');
  const end = toDay(endDate, 'endDate');
  const daysLeft = Math.max(0, Math.round((end - now) / DAY_MS) + 1);
  const dailyMinor = daysLeft > 0 ? Math.floor(remainingMinor / daysLeft) : 0;
  return { daysLeft, dailyMinor, weeklyMinor: dailyMinor * 7 };
}

/** Yearly cost of a subscription at the given billing cycle. */
export function subscriptionYearly({ amountMinor, cycle }) {
  switch (String(cycle).toLowerCase()) {
    case 'weekly': return amountMinor * 52;
    case 'monthly': return amountMinor * 12;
    case 'quarterly': return amountMinor * 4;
    case 'yearly': return amountMinor;
    default: throw new RangeError(`Unknown subscription cycle: ${cycle}`);
  }
}

/**
 * Next due date strictly after `after` (defaults to today), stepping
 * from the anchor date by the cycle. Monthly steps preserve the
 * anchor day where possible (Jan 31 -> Feb 28 -> Mar 31).
 * Returns an ISO date string (YYYY-MM-DD).
 */
export function nextDueDate({ anchorDate, cycle, after }) {
  const anchor = toDay(anchorDate, 'anchorDate');
  const afterDay = toDay(after ?? new Date(), 'after');
  const normalized = String(cycle).toLowerCase();
  if (normalized !== 'weekly' && !(normalized in CYCLE_MONTHS)) {
    throw new RangeError(`Unknown subscription cycle: ${cycle}`);
  }
  if (anchor > afterDay) return isoOf(anchor);

  for (let k = 1; k <= 10000; k += 1) {
    const candidate = normalized === 'weekly'
      ? anchor + k * 7 * DAY_MS
      : addMonthsClamped(anchor, k * CYCLE_MONTHS[normalized]);
    if (candidate > afterDay) return isoOf(candidate);
  }
  throw new RangeError('Could not compute next due date');
}
