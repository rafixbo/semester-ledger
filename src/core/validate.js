// Input validation for API payloads. Each validator returns
// { ok, errors } with human-readable messages; it never throws on
// bad user input.

const TX_TYPES = ['income', 'expense', 'transfer'];
const WALLET_KINDS = ['cash', 'bank', 'mobile', 'card', 'other'];
const BUDGET_PERIODS = ['weekly', 'monthly', 'semester', 'yearly'];

/** True for a real calendar date in ISO form (YYYY-MM-DD, optionally with a time part). */
export function isIsoDate(str) {
  if (typeof str !== 'string') return false;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
  if (!m) return false;
  const [, y, mo, d] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y)
    && date.getUTCMonth() === Number(mo) - 1
    && date.getUTCDate() === Number(d);
}

function result(errors) {
  return { ok: errors.length === 0, errors };
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

/**
 * Transaction: type income/expense/transfer, positive integer
 * amountMinor, ISO date, and a category for income/expense
 * (transfers move between wallets and need none).
 */
export function validateTransaction(input) {
  const errors = [];
  const tx = input && typeof input === 'object' ? input : {};
  if (!TX_TYPES.includes(tx.type)) {
    errors.push(`type must be one of: ${TX_TYPES.join(', ')}`);
  }
  if (!Number.isInteger(tx.amountMinor) || tx.amountMinor <= 0) {
    errors.push('amountMinor must be a positive integer');
  }
  if (!isIsoDate(tx.date)) {
    errors.push('date must be a valid ISO date (YYYY-MM-DD)');
  }
  if ((tx.type === 'income' || tx.type === 'expense') && !isNonEmptyString(tx.category)) {
    errors.push('category is required for income and expense transactions');
  }
  if (tx.description != null && typeof tx.description !== 'string') {
    errors.push('description must be a string');
  }
  if (tx.walletId != null && !isNonEmptyString(String(tx.walletId))) {
    errors.push('walletId must not be empty');
  }
  return result(errors);
}

/** Wallet: a name is required; kind/currency/opening balance checked when present. */
export function validateWallet(input) {
  const errors = [];
  const wallet = input && typeof input === 'object' ? input : {};
  if (!isNonEmptyString(wallet.name)) errors.push('name is required');
  const kind = wallet.kind ?? wallet.type;
  if (kind != null && !WALLET_KINDS.includes(String(kind).toLowerCase())) {
    errors.push(`kind must be one of: ${WALLET_KINDS.join(', ')}`);
  }
  if (wallet.currency != null && !/^[A-Za-z]{3}$/.test(String(wallet.currency))) {
    errors.push('currency must be a 3-letter code');
  }
  if (wallet.openingBalanceMinor != null && !Number.isInteger(wallet.openingBalanceMinor)) {
    errors.push('openingBalanceMinor must be an integer');
  }
  if (wallet.balanceMinor != null && !Number.isInteger(wallet.balanceMinor)) {
    errors.push('balanceMinor must be an integer');
  }
  return result(errors);
}

/** Budget: category (or name), positive integer limit, sane period/dates. */
export function validateBudget(input) {
  const errors = [];
  const budget = input && typeof input === 'object' ? input : {};
  if (!isNonEmptyString(budget.category) && !isNonEmptyString(budget.name)) {
    errors.push('category is required');
  }
  const limit = budget.limitMinor ?? budget.amountMinor;
  if (!Number.isInteger(limit) || limit <= 0) {
    errors.push('limitMinor must be a positive integer');
  }
  if (budget.period != null && !BUDGET_PERIODS.includes(String(budget.period).toLowerCase())) {
    errors.push(`period must be one of: ${BUDGET_PERIODS.join(', ')}`);
  }
  const start = budget.periodStart ?? budget.startDate;
  const end = budget.periodEnd ?? budget.endDate;
  if (start != null && !isIsoDate(start)) errors.push('periodStart must be a valid ISO date');
  if (end != null && !isIsoDate(end)) errors.push('periodEnd must be a valid ISO date');
  if (isIsoDate(start) && isIsoDate(end) && end < start) {
    errors.push('periodEnd must not be before periodStart');
  }
  if (budget.rolloverCapMinor != null
    && (!Number.isInteger(budget.rolloverCapMinor) || budget.rolloverCapMinor < 0)) {
    errors.push('rolloverCapMinor must be a non-negative integer');
  }
  return result(errors);
}

/** Goal: name, positive integer target, non-negative saved amount, ISO deadline. */
export function validateGoal(input) {
  const errors = [];
  const goal = input && typeof input === 'object' ? input : {};
  if (!isNonEmptyString(goal.name)) errors.push('name is required');
  if (!Number.isInteger(goal.targetMinor) || goal.targetMinor <= 0) {
    errors.push('targetMinor must be a positive integer');
  }
  if (goal.savedMinor != null && (!Number.isInteger(goal.savedMinor) || goal.savedMinor < 0)) {
    errors.push('savedMinor must be a non-negative integer');
  }
  if (goal.monthlyMinor != null && (!Number.isInteger(goal.monthlyMinor) || goal.monthlyMinor < 0)) {
    errors.push('monthlyMinor must be a non-negative integer');
  }
  if (goal.deadline != null && !isIsoDate(goal.deadline)) {
    errors.push('deadline must be a valid ISO date (YYYY-MM-DD)');
  }
  return result(errors);
}
