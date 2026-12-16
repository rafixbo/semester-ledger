// Shared-expense splitting (roommates, group trips, study-group snacks).
// All amounts are integer minor units.

/**
 * Net balance per member from a list of shared expenses.
 * Each expense: { paidBy, amountMinor, shares: [{ member, amountMinor }] }.
 * Returns a plain object member -> netMinor, where a positive value
 * means the member is owed money and negative means they owe.
 * Balances always sum to zero when shares sum to each expense total.
 */
export function computeBalances(expenses) {
  if (!Array.isArray(expenses)) throw new TypeError('expenses must be an array');
  const balances = {};
  const add = (member, delta) => {
    balances[member] = (balances[member] || 0) + delta;
  };
  for (const expense of expenses) {
    if (!expense || expense.paidBy == null) {
      throw new TypeError('each expense needs a paidBy member');
    }
    if (!Number.isInteger(expense.amountMinor)) {
      throw new TypeError('each expense needs an integer amountMinor');
    }
    add(expense.paidBy, expense.amountMinor);
    for (const share of expense.shares || []) {
      if (!share || share.member == null || !Number.isInteger(share.amountMinor)) {
        throw new TypeError('each share needs a member and integer amountMinor');
      }
      add(share.member, -share.amountMinor);
    }
  }
  return balances;
}

/**
 * Minimal greedy debt simplification: repeatedly match the largest
 * debtor with the largest creditor. Returns [{ from, to, amountMinor }]
 * transfers (amountMinor always positive) that settle every balance
 * to exactly zero. Accepts a plain object or a Map.
 */
export function simplifyDebts(balancesObj) {
  const entries = balancesObj instanceof Map
    ? [...balancesObj.entries()]
    : Object.entries(balancesObj || {});
  const debtors = []; // { member, amount } amount > 0 owed by member
  const creditors = []; // { member, amount } amount > 0 owed to member
  for (const [member, net] of entries) {
    if (!Number.isInteger(net)) throw new TypeError('balances must be integer minor units');
    if (net < 0) debtors.push({ member, amount: -net });
    else if (net > 0) creditors.push({ member, amount: net });
  }
  const byAmountDesc = (a, b) => b.amount - a.amount || String(a.member).localeCompare(String(b.member));
  debtors.sort(byAmountDesc);
  creditors.sort(byAmountDesc);

  const transfers = [];
  let d = 0;
  let c = 0;
  while (d < debtors.length && c < creditors.length) {
    const amountMinor = Math.min(debtors[d].amount, creditors[c].amount);
    if (amountMinor > 0) {
      transfers.push({ from: debtors[d].member, to: creditors[c].member, amountMinor });
    }
    debtors[d].amount -= amountMinor;
    creditors[c].amount -= amountMinor;
    if (debtors[d].amount === 0) d += 1;
    if (creditors[c].amount === 0) c += 1;
  }
  return transfers;
}

/**
 * True when shares are a valid split of amountMinor: a non-empty list
 * of non-negative integer shares summing exactly to the total.
 * Shares may be { member, amountMinor } objects or plain numbers.
 */
export function validateShares(amountMinor, shares) {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) return false;
  if (!Array.isArray(shares) || shares.length === 0) return false;
  let sum = 0;
  for (const share of shares) {
    const value = typeof share === 'number' ? share : share?.amountMinor;
    if (!Number.isInteger(value) || value < 0) return false;
    sum += value;
  }
  return sum === amountMinor;
}
