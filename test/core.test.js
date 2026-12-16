import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseMoney, formatMoney, convert, splitEvenly, splitByPercent } from '../src/core/money.js';
import { envelopeStatus, zeroBased, safeToSpend, rollover } from '../src/core/budget.js';
import { computeBalances, simplifyDebts, validateShares } from '../src/core/split.js';
import {
  monthlyCashflow, categoryBreakdown, spendingHeatmap, forecastBalance, goalTrajectory,
} from '../src/core/forecast.js';
import { parseCsv, toCsv, importTransactions, dedupeTransactions } from '../src/core/csv.js';
import { applyRules, defaultCategories } from '../src/core/rules.js';
import { semesterPlan, replan, subscriptionYearly, nextDueDate } from '../src/core/semester.js';
import {
  validateTransaction, validateWallet, validateBudget, validateGoal, isIsoDate,
} from '../src/core/validate.js';

// ---------- money ----------

test('parseMoney parses plain, grouped and decimal amounts', () => {
  assert.equal(parseMoney('1234'), 123400);
  assert.equal(parseMoney('1,234.50'), 123450);
  assert.equal(parseMoney('1234.5'), 123450);
  assert.equal(parseMoney('0.05'), 5);
  assert.equal(parseMoney('-250.75'), -25075);
  assert.equal(parseMoney('  10  '), 1000);
});

test('parseMoney handles currency prefixes and accounting negatives', () => {
  assert.equal(parseMoney('BDT 500'), 50000);
  assert.equal(parseMoney('$9.99'), 999);
  assert.equal(parseMoney('(1,200.00)'), -120000);
});

test('parseMoney rounds beyond two decimals and rejects junk', () => {
  assert.equal(parseMoney('1.005'), 101);
  assert.throws(() => parseMoney('abc'), TypeError);
  assert.throws(() => parseMoney(''), TypeError);
  assert.throws(() => parseMoney('12,34.50'), TypeError);
  assert.throws(() => parseMoney('1.2.3'), TypeError);
});

test('formatMoney formats with grouping, currency and sign', () => {
  assert.equal(formatMoney(123450), 'BDT 1,234.50');
  assert.equal(formatMoney(-500), '-BDT 5.00');
  assert.equal(formatMoney(0), 'BDT 0.00');
  assert.equal(formatMoney(100000000, 'USD'), 'USD 1,000,000.00');
  assert.equal(formatMoney(7), 'BDT 0.07');
});

test('parseMoney and formatMoney round-trip', () => {
  assert.equal(parseMoney(formatMoney(987654)), 987654);
  assert.equal(parseMoney(formatMoney(-12345)), -12345);
});

test('convert rounds to the nearest minor unit', () => {
  assert.equal(convert(10000, 0.0085), 85);
  assert.equal(convert(333, 1.5), 500);
  assert.equal(convert(-333, 1.5), -500);
  assert.throws(() => convert(100, -1), TypeError);
});

test('splitEvenly sums exactly and gives remainder to early parts', () => {
  assert.deepEqual(splitEvenly(100, 3), [34, 33, 33]);
  assert.deepEqual(splitEvenly(1000, 4), [250, 250, 250, 250]);
  assert.deepEqual(splitEvenly(-100, 3), [-34, -33, -33]);
  assert.equal(splitEvenly(99991, 7).reduce((a, b) => a + b, 0), 99991);
  assert.throws(() => splitEvenly(100, 0), RangeError);
});

test('splitByPercent uses largest remainder and sums exactly', () => {
  // Exact shares 3333.3333 / 3333.3333 / 3334.3334: the leftover unit
  // goes to the largest fractional remainder (the third share).
  assert.deepEqual(splitByPercent(10001, [33.33, 33.33, 33.34]), [3333, 3333, 3335]);
  assert.deepEqual(splitByPercent(1000, [50, 30, 20]), [500, 300, 200]);
  assert.deepEqual(splitByPercent(101, [1, 1]), [51, 50]); // normalised weights
  assert.equal(splitByPercent(77777, [10, 20, 30, 40]).reduce((a, b) => a + b, 0), 77777);
  assert.equal(splitByPercent(-10001, [33.33, 33.33, 33.34]).reduce((a, b) => a + b, 0), -10001);
  assert.throws(() => splitByPercent(100, [0, 0]), RangeError);
});

// ---------- budget ----------

test('envelopeStatus reports remaining, pace and projection', () => {
  const s = envelopeStatus({
    limitMinor: 31000, spentMinor: 15500,
    periodStart: '2027-01-01', periodEnd: '2027-01-31', today: '2027-01-16',
  });
  assert.equal(s.remainingMinor, 15500);
  assert.equal(s.percentUsed, 50);
  assert.equal(s.pacePercent, 51.61);
  assert.equal(s.projectedMinor, 30031);
  assert.equal(s.onTrack, true);
  assert.equal(s.dailyAllowanceMinor, 968);
});

test('envelopeStatus flags spending ahead of pace', () => {
  const s = envelopeStatus({
    limitMinor: 31000, spentMinor: 31000,
    periodStart: '2027-01-01', periodEnd: '2027-01-31', today: '2027-01-02',
  });
  assert.equal(s.onTrack, false);
  assert.equal(s.remainingMinor, 0);
  assert.equal(s.dailyAllowanceMinor, 0);
  assert.ok(s.projectedMinor > 31000);
});

test('zeroBased detects unassigned and over-allocated income', () => {
  const ok = zeroBased({
    incomeMinor: 100000,
    allocations: [{ category: 'Food', amountMinor: 40000 }, { category: 'Rent', amountMinor: 60000 }],
  });
  assert.deepEqual(ok, { allocatedMinor: 100000, unassignedMinor: 0, overAllocated: false });
  const over = zeroBased({ incomeMinor: 50000, allocations: [{ category: 'Food', amountMinor: 60000 }] });
  assert.equal(over.unassignedMinor, -10000);
  assert.equal(over.overAllocated, true);
});

test('safeToSpend subtracts bills and reserves, spreads per day', () => {
  assert.deepEqual(
    safeToSpend({ balanceMinor: 100000, upcomingBillsMinor: 30000, goalReserveMinor: 20000, daysLeft: 10 }),
    { safeMinor: 50000, perDayMinor: 5000 },
  );
  const tight = safeToSpend({ balanceMinor: 10000, upcomingBillsMinor: 30000, goalReserveMinor: 0, daysLeft: 5 });
  assert.equal(tight.safeMinor, -20000);
  assert.equal(tight.perDayMinor, -4000);
});

test('rollover carries unspent money capped, and overspend as debt', () => {
  assert.equal(rollover({ limitMinor: 10000, spentMinor: 8000, capMinor: 5000 }), 12000);
  assert.equal(rollover({ limitMinor: 10000, spentMinor: 2000, capMinor: 5000 }), 15000);
  assert.equal(rollover({ limitMinor: 10000, spentMinor: 2000 }), 18000);
  assert.equal(rollover({ limitMinor: 10000, spentMinor: 13000, capMinor: 5000 }), 7000);
  assert.equal(rollover({ limitMinor: 10000, spentMinor: 25000 }), 0);
});

// ---------- split ----------

test('computeBalances nets payer credit against shares', () => {
  const balances = computeBalances([
    {
      paidBy: 'Rafi', amountMinor: 9000,
      shares: [
        { member: 'Rafi', amountMinor: 3000 },
        { member: 'Samu', amountMinor: 3000 },
        { member: 'Jim', amountMinor: 3000 },
      ],
    },
    {
      paidBy: 'Samu', amountMinor: 2000,
      shares: [{ member: 'Rafi', amountMinor: 1000 }, { member: 'Samu', amountMinor: 1000 }],
    },
  ]);
  assert.equal(balances.Rafi, 5000);
  assert.equal(balances.Samu, -2000);
  assert.equal(balances.Jim, -3000);
  assert.equal(Object.values(balances).reduce((a, b) => a + b, 0), 0);
});

test('simplifyDebts settles everyone to exactly zero', () => {
  const balances = { Rafi: 5000, Samu: -2000, Jim: -3000, Prity: 1500, Rimon: -1500 };
  const transfers = simplifyDebts(balances);
  const settled = { ...balances };
  for (const t of transfers) {
    assert.ok(t.amountMinor > 0);
    settled[t.from] += t.amountMinor;
    settled[t.to] -= t.amountMinor;
  }
  assert.deepEqual(settled, { Rafi: 0, Samu: 0, Jim: 0, Prity: 0, Rimon: 0 });
  assert.ok(transfers.length <= 4);
});

test('simplifyDebts handles settled and single-pair balances', () => {
  assert.deepEqual(simplifyDebts({ A: 0, B: 0 }), []);
  assert.deepEqual(simplifyDebts({ A: 700, B: -700 }), [{ from: 'B', to: 'A', amountMinor: 700 }]);
  assert.deepEqual(
    simplifyDebts(new Map([['A', 100], ['B', -100]])),
    [{ from: 'B', to: 'A', amountMinor: 100 }],
  );
});

test('validateShares requires exact, non-negative integer shares', () => {
  assert.equal(validateShares(9000, [{ member: 'A', amountMinor: 4500 }, { member: 'B', amountMinor: 4500 }]), true);
  assert.equal(validateShares(9000, [3000, 3000, 3000]), true);
  assert.equal(validateShares(9000, [3000, 3000]), false);
  assert.equal(validateShares(9000, [10000, -1000]), false);
  assert.equal(validateShares(9000, []), false);
});

// ---------- forecast ----------

const SAMPLE_TX = [
  { date: '2026-11-05', type: 'income', amountMinor: 500000, category: 'Family' },
  { date: '2026-11-06', type: 'expense', amountMinor: 120000, category: 'Rent' },
  { date: '2026-11-06', type: 'expense', amountMinor: 30000, category: 'Food' },
  { date: '2026-12-01', type: 'income', amountMinor: 500000, category: 'Family' },
  { date: '2026-12-02', type: 'expense', amountMinor: 45000, category: 'Food' },
  { date: '2026-12-03', type: 'transfer', amountMinor: 99999, category: 'Other' },
];

test('monthlyCashflow groups, sorts and ignores transfers', () => {
  assert.deepEqual(monthlyCashflow(SAMPLE_TX), [
    { month: '2026-11', incomeMinor: 500000, expenseMinor: 150000, netMinor: 350000 },
    { month: '2026-12', incomeMinor: 500000, expenseMinor: 45000, netMinor: 455000 },
  ]);
  assert.deepEqual(monthlyCashflow([]), []);
});

test('categoryBreakdown ranks expense categories with percents', () => {
  const rows = categoryBreakdown(SAMPLE_TX);
  assert.equal(rows[0].category, 'Rent');
  assert.equal(rows[0].totalMinor, 120000);
  assert.equal(rows[1].category, 'Food');
  assert.equal(rows[1].totalMinor, 75000);
  assert.ok(Math.abs(rows.reduce((a, r) => a + r.percent, 0) - 100) < 0.1);
});

test('spendingHeatmap returns only expense days in the year', () => {
  assert.deepEqual(spendingHeatmap(SAMPLE_TX, 2026), [
    { date: '2026-11-06', totalMinor: 150000 },
    { date: '2026-12-02', totalMinor: 45000 },
  ]);
  assert.deepEqual(spendingHeatmap(SAMPLE_TX, 2025), []);
});

test('forecastBalance projects from today through N months', () => {
  assert.deepEqual(forecastBalance({ balanceMinor: 100000, monthlyNetMinor: -10000, months: 3 }), [
    { monthOffset: 0, balanceMinor: 100000 },
    { monthOffset: 1, balanceMinor: 90000 },
    { monthOffset: 2, balanceMinor: 80000 },
    { monthOffset: 3, balanceMinor: 70000 },
  ]);
});

test('goalTrajectory computes months needed and required rate', () => {
  const g = goalTrajectory({
    targetMinor: 120000, savedMinor: 20000, monthlyMinor: 10000,
    deadline: '2027-07-01', today: '2027-01-01',
  });
  assert.equal(g.monthsNeeded, 10);
  assert.equal(g.requiredMonthlyMinor, 16667);
  assert.equal(g.onTrack, false);
  assert.equal(g.projectedDate, '2027-11-01');
});

test('goalTrajectory handles funded goals and zero saving', () => {
  const done = goalTrajectory({ targetMinor: 50000, savedMinor: 50000, monthlyMinor: 0, today: '2027-01-01' });
  assert.equal(done.monthsNeeded, 0);
  assert.equal(done.onTrack, true);
  const stuck = goalTrajectory({ targetMinor: 50000, savedMinor: 0, monthlyMinor: 0, today: '2027-01-01' });
  assert.equal(stuck.monthsNeeded, null);
  assert.equal(stuck.projectedDate, null);
  assert.equal(stuck.onTrack, false);
});

// ---------- csv ----------

test('parseCsv handles quoted commas, newlines and escaped quotes', () => {
  const rows = parseCsv('date,description,amount\n2026-12-01,"Lunch, with friends",-250.00\n2026-12-02,"Say ""hi""\nthen pay",-10.00\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].description, 'Lunch, with friends');
  assert.equal(rows[1].description, 'Say "hi"\nthen pay');
  assert.equal(rows[1].amount, '-10.00');
});

test('toCsv quotes fields that need it and round-trips', () => {
  const csv = toCsv(
    [{ date: '2026-12-01', description: 'Tea, cake "special"', amount: '-120.00' }],
    ['date', 'description', 'amount'],
  );
  assert.ok(csv.includes('"Tea, cake ""special"""'));
  assert.deepEqual(parseCsv(csv), [
    { date: '2026-12-01', description: 'Tea, cake "special"', amount: '-120.00' },
  ]);
});

test('importTransactions generic template signs amounts', () => {
  const rows = importTransactions(
    'date,description,amount,category\n2026-12-01,Family money,5000.00,Family\n2026-12-02,Bus fare,-60.00,Transport\n',
    { template: 'generic' },
  );
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => [r.type, r.amountMinor, r.category]),
    [['income', 500000, 'Family'], ['expense', 6000, 'Transport']],
  );
  assert.match(rows[0].hash, /^[0-9a-f]{64}$/);
});

test('importTransactions bkash template maps types and categories', () => {
  const rows = importTransactions(
    'Date,Transaction Type,Amount,Reference\n16/12/2026,Cash In,2000.00,Family\n16/12/2026,Mobile Recharge,100.00,01700000000\n17/12/2026,Send Money,500.00,Samu\n',
    { template: 'bkash' },
  );
  assert.equal(rows.length, 3);
  assert.equal(rows[0].date, '2026-12-16');
  assert.equal(rows[0].type, 'income');
  assert.equal(rows[1].type, 'expense');
  assert.equal(rows[1].category, 'Mobile Recharge');
  assert.equal(rows[2].amountMinor, 50000);
});

test('importTransactions bank template reads debit and credit', () => {
  const rows = importTransactions(
    'Date,Description,Debit,Credit\n2026-12-01,Scholarship,,15000.00\n2026-12-02,"Rent, December","8,000.00",\n2026-12-03,Empty,,\n',
    { template: 'bank' },
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].type, 'income');
  assert.equal(rows[0].amountMinor, 1500000);
  assert.equal(rows[1].type, 'expense');
  assert.equal(rows[1].amountMinor, 800000);
  assert.throws(() => importTransactions('a,b\n1,2', { template: 'nope' }), RangeError);
});

test('dedupeTransactions separates fresh rows from duplicates', () => {
  const text = 'date,description,amount,category\n2026-12-01,Tea,-50.00,Food\n2026-12-01,Tea,-50.00,Food\n2026-12-02,Bus,-60.00,Transport\n';
  const rows = importTransactions(text, { template: 'generic' });
  const first = dedupeTransactions([], rows);
  assert.equal(first.fresh.length, 2); // in-batch duplicate removed
  assert.equal(first.duplicates.length, 1);
  const second = dedupeTransactions(first.fresh.map((r) => r.hash), rows);
  assert.equal(second.fresh.length, 0);
  assert.equal(second.duplicates.length, 3);
});

// ---------- rules ----------

test('applyRules matches case-insensitive substrings, first rule wins', () => {
  const rules = [
    { keyword: 'pathao', category: 'Transport' },
    { keyword: 'foodpanda', category: 'Food' },
    { keyword: 'panda', category: 'Shopping' },
  ];
  assert.equal(applyRules({ description: 'PATHAO ride to campus' }, rules), 'Transport');
  assert.equal(applyRules({ description: 'FoodPanda order' }, rules), 'Food');
  assert.equal(applyRules({ description: 'Unknown merchant' }, rules), null);
  assert.equal(applyRules('grameenphone recharge', [{ keyword: 'recharge', category: 'Mobile Recharge' }]), 'Mobile Recharge');
});

test('defaultCategories covers student expense and income kinds', () => {
  const cats = defaultCategories();
  const names = cats.map((c) => c.name);
  for (const expected of ['Food', 'Transport', 'Tuition', 'Coaching', 'Books', 'Mobile Recharge',
    'Rent', 'Utilities', 'Entertainment', 'Health', 'Shopping', 'Income', 'Scholarship',
    'Family', 'Part-time Job']) {
    assert.ok(names.includes(expected), `missing category ${expected}`);
  }
  for (const c of cats) {
    assert.ok(c.icon && /^#[0-9A-F]{6}$/i.test(c.color));
    assert.ok(['expense', 'income'].includes(c.kind));
  }
});

// ---------- semester ----------

test('semesterPlan reserves fixed costs and spreads the rest', () => {
  const plan = semesterPlan({
    lumpMinor: 6000000, startDate: '2027-01-01', endDate: '2027-06-30', fixedMonthlyMinor: 500000,
  });
  assert.equal(plan.months.length, 6);
  assert.equal(plan.months[0].month, '2027-01');
  assert.equal(plan.months[5].month, '2027-06');
  assert.ok(plan.months.every((m) => m.allowanceMinor === 500000));
  assert.equal(plan.dailyMinor, 16574);
  assert.equal(plan.weeklyMinor, plan.dailyMinor * 7);
});

test('semesterPlan allowances sum to the discretionary total', () => {
  const plan = semesterPlan({ lumpMinor: 100001, startDate: '2027-01-15', endDate: '2027-03-10' });
  assert.equal(plan.months.length, 3);
  assert.equal(plan.months.reduce((a, m) => a + m.allowanceMinor, 0), 100001);
  const broke = semesterPlan({
    lumpMinor: 100000, startDate: '2027-01-01', endDate: '2027-03-31', fixedMonthlyMinor: 50000,
  });
  assert.equal(broke.dailyMinor, 0);
});

test('replan spreads remaining money over days left', () => {
  assert.deepEqual(
    replan({ remainingMinor: 100000, today: '2027-01-01', endDate: '2027-01-10' }),
    { daysLeft: 10, dailyMinor: 10000, weeklyMinor: 70000 },
  );
  assert.deepEqual(
    replan({ remainingMinor: 5000, today: '2027-02-01', endDate: '2027-01-10' }),
    { daysLeft: 0, dailyMinor: 0, weeklyMinor: 0 },
  );
});

test('subscriptionYearly annualises every cycle', () => {
  assert.equal(subscriptionYearly({ amountMinor: 10000, cycle: 'weekly' }), 520000);
  assert.equal(subscriptionYearly({ amountMinor: 10000, cycle: 'monthly' }), 120000);
  assert.equal(subscriptionYearly({ amountMinor: 10000, cycle: 'quarterly' }), 40000);
  assert.equal(subscriptionYearly({ amountMinor: 10000, cycle: 'yearly' }), 10000);
  assert.throws(() => subscriptionYearly({ amountMinor: 100, cycle: 'daily' }), RangeError);
});

test('nextDueDate steps cycles and preserves anchor day', () => {
  assert.equal(nextDueDate({ anchorDate: '2026-01-31', cycle: 'monthly', after: '2026-02-01' }), '2026-02-28');
  assert.equal(nextDueDate({ anchorDate: '2026-01-31', cycle: 'monthly', after: '2026-02-28' }), '2026-03-31');
  assert.equal(nextDueDate({ anchorDate: '2026-12-14', cycle: 'weekly', after: '2026-12-16' }), '2026-12-21');
  assert.equal(nextDueDate({ anchorDate: '2026-01-15', cycle: 'quarterly', after: '2026-12-16' }), '2027-01-15');
  assert.equal(nextDueDate({ anchorDate: '2024-02-29', cycle: 'yearly', after: '2025-01-01' }), '2025-02-28');
  assert.equal(nextDueDate({ anchorDate: '2027-01-01', cycle: 'monthly', after: '2026-12-16' }), '2027-01-01');
});

// ---------- validate ----------

test('isIsoDate accepts real dates and rejects impossible ones', () => {
  assert.equal(isIsoDate('2026-12-16'), true);
  assert.equal(isIsoDate('2024-02-29'), true);
  assert.equal(isIsoDate('2026-02-29'), false);
  assert.equal(isIsoDate('16/12/2026'), false);
  assert.equal(isIsoDate('2026-13-01'), false);
  assert.equal(isIsoDate(20261216), false);
});

test('validateTransaction enforces type, amount, date and category', () => {
  assert.equal(validateTransaction({
    type: 'expense', amountMinor: 5000, date: '2026-12-16', category: 'Food',
  }).ok, true);
  assert.equal(validateTransaction({
    type: 'transfer', amountMinor: 5000, date: '2026-12-16',
  }).ok, true);
  const bad = validateTransaction({ type: 'gift', amountMinor: -5, date: 'nope' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 3);
  const noCategory = validateTransaction({ type: 'income', amountMinor: 100, date: '2026-12-16' });
  assert.equal(noCategory.ok, false);
  assert.ok(noCategory.errors.some((e) => e.includes('category')));
});

test('validateWallet, validateBudget and validateGoal', () => {
  assert.equal(validateWallet({ name: 'bKash', kind: 'mobile', currency: 'BDT' }).ok, true);
  assert.equal(validateWallet({ kind: 'vault' }).ok, false);
  assert.equal(validateWallet({ name: 'Cash', currency: 'TAKA' }).ok, false);

  assert.equal(validateBudget({ category: 'Food', limitMinor: 300000, period: 'monthly' }).ok, true);
  assert.equal(validateBudget({ category: 'Food', limitMinor: 0 }).ok, false);
  assert.equal(validateBudget({
    category: 'Food', limitMinor: 100, periodStart: '2027-02-01', periodEnd: '2027-01-01',
  }).ok, false);

  assert.equal(validateGoal({ name: 'Laptop', targetMinor: 6000000, savedMinor: 100000, deadline: '2027-06-01' }).ok, true);
  assert.equal(validateGoal({ targetMinor: -1 }).ok, false);
  assert.equal(validateGoal({ name: 'Trip', targetMinor: 1000, deadline: 'soon' }).ok, false);
});
