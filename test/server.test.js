// Integration tests for the SemesterLedger server (node:test + fetch).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app.js';
import { openDb, seedDemo, DEMO_EMAIL, DEMO_PASSWORD } from '../src/server/db.js';
import { hashPassword, verifyPassword } from '../src/server/auth.js';

let server;
let base;
let tmpDir;
let tokenA;
let tokenB;
let walletCash;
let walletBkash;
let foodCategory;
const today = new Date().toISOString().slice(0, 10);
const month = today.slice(0, 7);

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

function makeTmpDir() {
  // Prefer the OS temp dir; fall back to the working directory when the
  // temp filesystem is full or unwritable (seen on small tmpfs mounts).
  for (const parent of [tmpdir(), process.cwd()]) {
    try {
      const dir = mkdtempSync(join(parent, '.semesterledger-test-'));
      writeFileSync(join(dir, 'probe'), 'ok');
      return dir;
    } catch { /* try next candidate */ }
  }
  throw new Error('no writable temp directory available');
}

before(async () => {
  tmpDir = makeTmpDir();
  server = createApp({ dbPath: join(tmpDir, 'test.db') });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolveClose) => server.close(resolveClose));
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

test('health is public and security headers are set', async () => {
  const { status, data, headers } = await api('/api/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.service, 'SemesterLedger');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-frame-options'), 'DENY');
});

test('password hashing round-trips and rejects wrong passwords', () => {
  const stored = hashPassword('correct horse battery staple');
  assert.ok(stored.startsWith('scrypt$'));
  assert.equal(verifyPassword('correct horse battery staple', stored), true);
  assert.equal(verifyPassword('wrong', stored), false);
  assert.equal(verifyPassword('correct horse battery staple', 'garbage'), false);
});

test('auth is required for protected routes', async () => {
  const { status, data } = await api('/api/wallets');
  assert.equal(status, 401);
  assert.ok(data.error);
  const me = await api('/api/me');
  assert.equal(me.status, 401);
});

test('register: first user is admin, duplicate email conflicts', async () => {
  const first = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'a@example.com', password: 'secret123', name: 'User A' },
  });
  assert.equal(first.status, 201);
  assert.equal(first.data.user.role, 'admin');
  assert.ok(first.data.token);
  assert.match(first.headers.get('set-cookie') || '', /session=/);
  tokenA = first.data.token;

  const dup = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'a@example.com', password: 'secret123' },
  });
  assert.equal(dup.status, 409);

  const weak = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'weak@example.com', password: '123' },
  });
  assert.equal(weak.status, 400);

  const second = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'b@example.com', password: 'secret456', name: 'User B' },
  });
  assert.equal(second.status, 201);
  assert.equal(second.data.user.role, 'user');
  tokenB = second.data.token;
});

test('login and me', async () => {
  const badLogin = await api('/api/auth/login', {
    method: 'POST', body: { email: 'a@example.com', password: 'nope-nope' },
  });
  assert.equal(badLogin.status, 401);

  const login = await api('/api/auth/login', {
    method: 'POST', body: { email: 'a@example.com', password: 'secret123' },
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.email, 'a@example.com');

  const me = await api('/api/me', { token: tokenA });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.name, 'User A');
});

test('default categories are seeded on register', async () => {
  const { status, data } = await api('/api/categories', { token: tokenA });
  assert.equal(status, 200);
  assert.ok(data.categories.length >= 10);
  foodCategory = data.categories.find((c) => c.name === 'Food' && c.type === 'expense');
  assert.ok(foodCategory);
});

test('wallet + transaction CRUD with balance math', async () => {
  const cash = await api('/api/wallets', {
    method: 'POST', token: tokenA,
    body: { name: 'Cash', type: 'cash', openingBalanceMinor: 100000 },
  });
  assert.equal(cash.status, 201);
  assert.equal(cash.data.balanceMinor, 100000);
  walletCash = cash.data.id;

  const bkash = await api('/api/wallets', {
    method: 'POST', token: tokenA,
    body: { name: 'bKash', type: 'bkash', openingBalanceMinor: 0 },
  });
  assert.equal(bkash.status, 201);
  assert.equal(bkash.data.type, 'mobile'); // normalised wallet kind
  walletBkash = bkash.data.id;

  const income = await api('/api/transactions', {
    method: 'POST', token: tokenA,
    body: {
      walletId: walletCash, type: 'income', amountMinor: 50000,
      category: 'Family', description: 'Allowance', date: today,
    },
  });
  assert.equal(income.status, 201);
  assert.equal(income.data.amountMinor, 50000);

  const expense = await api('/api/transactions', {
    method: 'POST', token: tokenA,
    body: {
      walletId: walletCash, type: 'expense', amountMinor: 12500,
      categoryId: foodCategory.id, note: 'Lunch', date: today,
    },
  });
  assert.equal(expense.status, 201);
  assert.equal(expense.data.category, 'Food');

  const wallet = await api(`/api/wallets/${walletCash}`, { token: tokenA });
  assert.equal(wallet.data.balanceMinor, 100000 + 50000 - 12500);

  // Update then delete the expense; balance follows.
  const updated = await api(`/api/transactions/${expense.data.id}`, {
    method: 'PUT', token: tokenA, body: { amountMinor: 15000 },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.amountMinor, 15000);
  const afterUpdate = await api(`/api/wallets/${walletCash}`, { token: tokenA });
  assert.equal(afterUpdate.data.balanceMinor, 135000);

  const removed = await api(`/api/transactions/${expense.data.id}`, {
    method: 'DELETE', token: tokenA,
  });
  assert.equal(removed.status, 200);
  const afterDelete = await api(`/api/wallets/${walletCash}`, { token: tokenA });
  assert.equal(afterDelete.data.balanceMinor, 150000);

  // Validation: non-integer / negative amounts rejected.
  const invalid = await api('/api/transactions', {
    method: 'POST', token: tokenA,
    body: { walletId: walletCash, type: 'expense', amountMinor: -5, date: today },
  });
  assert.equal(invalid.status, 400);
});

test('transfer moves money between wallets', async () => {
  const transfer = await api('/api/transfers', {
    method: 'POST', token: tokenA,
    body: { fromWalletId: walletCash, toWalletId: walletBkash, amountMinor: 20000, date: today, description: 'Top up' },
  });
  assert.equal(transfer.status, 201);
  assert.equal(transfer.data.type, 'transfer');

  const cash = await api(`/api/wallets/${walletCash}`, { token: tokenA });
  const bkash = await api(`/api/wallets/${walletBkash}`, { token: tokenA });
  assert.equal(cash.data.balanceMinor, 130000);
  assert.equal(bkash.data.balanceMinor, 20000);

  const sameWallet = await api('/api/transfers', {
    method: 'POST', token: tokenA,
    body: { fromWalletId: walletCash, toWalletId: walletCash, amountMinor: 100, date: today },
  });
  assert.equal(sameWallet.status, 400);
});

test('transaction filters and pagination', async () => {
  for (let i = 0; i < 3; i++) {
    await api('/api/transactions', {
      method: 'POST', token: tokenA,
      body: {
        walletId: walletCash, type: 'expense', amountMinor: 1000 + i,
        categoryId: foodCategory.id, note: `Snack ${i}`, date: today,
      },
    });
  }
  const filtered = await api('/api/transactions?q=Snack&type=expense&limit=2&page=1', { token: tokenA });
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.total, 3);
  assert.equal(filtered.data.transactions.length, 2);
  assert.equal(filtered.data.pages, 2);

  const byCategory = await api(`/api/transactions?category=${foodCategory.id}`, { token: tokenA });
  assert.ok(byCategory.data.total >= 3);
  const byDate = await api(`/api/transactions?from=${today}&to=${today}`, { token: tokenA });
  assert.ok(byDate.data.total >= 5);
  const none = await api('/api/transactions?from=2000-01-01&to=2000-01-31', { token: tokenA });
  assert.equal(none.data.total, 0);
});

test('ownership isolation: user B cannot read or use user A data', async () => {
  const wallet = await api(`/api/wallets/${walletCash}`, { token: tokenB });
  assert.equal(wallet.status, 404);

  const txs = await api('/api/transactions', { token: tokenB });
  assert.equal(txs.data.total, 0);

  const steal = await api('/api/transactions', {
    method: 'POST', token: tokenB,
    body: { walletId: walletCash, type: 'expense', amountMinor: 100, date: today },
  });
  assert.equal(steal.status, 404);

  const walletsB = await api('/api/wallets', { token: tokenB });
  assert.equal(walletsB.data.wallets.length, 0);
});

test('budget status reflects spending', async () => {
  const budget = await api('/api/budgets', {
    method: 'POST', token: tokenA,
    body: { category: 'Food', name: 'Food budget', limitMinor: 10000, period: 'monthly' },
  });
  assert.equal(budget.status, 201);
  assert.equal(budget.data.limitMinor, 10000);

  const statusRes = await api(`/api/budgets/status?month=${month}`, { token: tokenA });
  assert.equal(statusRes.status, 200);
  const food = statusRes.data.budgets.find((b) => b.categoryName === 'Food');
  assert.ok(food);
  assert.equal(food.spentMinor, 3003); // 1000 + 1001 + 1002 snacks
  assert.equal(food.remainingMinor, 10000 - 3003);
  assert.ok(food.percentUsed > 29 && food.percentUsed < 31);
  assert.equal(food.status, 'ok');
});

test('goal contribute updates progress', async () => {
  const goal = await api('/api/goals', {
    method: 'POST', token: tokenA,
    body: { name: 'Laptop', targetMinor: 100000, savedMinor: 25000 },
  });
  assert.equal(goal.status, 201);
  assert.equal(goal.data.progressPercent, 25);

  const contributed = await api(`/api/goals/${goal.data.id}/contribute`, {
    method: 'POST', token: tokenA, body: { amountMinor: 25000 },
  });
  assert.equal(contributed.status, 200);
  assert.equal(contributed.data.savedMinor, 50000);
  assert.equal(contributed.data.progressPercent, 50);
  assert.equal(contributed.data.remainingMinor, 50000);
});

test('subscriptions compute yearly cost', async () => {
  const sub = await api('/api/subscriptions', {
    method: 'POST', token: tokenA,
    body: { name: 'Data pack', amountMinor: 49900, cycle: 'monthly', nextDue: today },
  });
  assert.equal(sub.status, 201);
  assert.equal(sub.data.yearlyMinor, 49900 * 12);
});

test('rules auto-categorise transactions', async () => {
  const rule = await api('/api/rules', {
    method: 'POST', token: tokenA,
    body: { name: 'Canteen food', pattern: 'canteen', categoryId: foodCategory.id, priority: 10 },
  });
  assert.equal(rule.status, 201);

  const tx = await api('/api/transactions', {
    method: 'POST', token: tokenA,
    body: { walletId: walletCash, type: 'expense', amountMinor: 8000, note: 'Canteen lunch', date: today },
  });
  assert.equal(tx.status, 201);
  assert.equal(tx.data.categoryId, foodCategory.id);
});

test('group split, balances, simplify and settle', async () => {
  const group = await api('/api/groups', {
    method: 'POST', token: tokenA, body: { name: 'Mess mates' },
  });
  assert.equal(group.status, 201);
  const groupId = group.data.id;
  assert.equal(group.data.members.length, 1); // owner auto-added
  const ownerId = group.data.members[0].id;

  const arif = await api(`/api/groups/${groupId}/members`, {
    method: 'POST', token: tokenA, body: { name: 'Arif' },
  });
  const nusrat = await api(`/api/groups/${groupId}/members`, {
    method: 'POST', token: tokenA, body: { name: 'Nusrat' },
  });
  assert.equal(arif.status, 201);
  const arifId = arif.data.id;
  const nusratId = nusrat.data.id;

  // Equal split: owner pays 90000, each owes 30000.
  const expense = await api(`/api/groups/${groupId}/expenses`, {
    method: 'POST', token: tokenA,
    body: { description: 'Bazaar', amountMinor: 90000, paidByMemberId: ownerId, splitType: 'equal', date: today },
  });
  assert.equal(expense.status, 201);
  assert.equal(expense.data.shares.length, 3);
  assert.equal(expense.data.shares.reduce((s, x) => s + x.amountMinor, 0), 90000);

  // Percent split: Arif pays 10000, owner 50% / Arif 30% / Nusrat 20%.
  const percent = await api(`/api/groups/${groupId}/expenses`, {
    method: 'POST', token: tokenA,
    body: {
      description: 'Internet', amountMinor: 10000, paidByMemberId: arifId, splitType: 'percent',
      shares: [
        { memberId: ownerId, percent: 50 },
        { memberId: arifId, percent: 30 },
        { memberId: nusratId, percent: 20 },
      ],
      date: today,
    },
  });
  assert.equal(percent.status, 201);
  assert.equal(percent.data.shares.reduce((s, x) => s + x.amountMinor, 0), 10000);

  // Custom split with wrong total is rejected.
  const badCustom = await api(`/api/groups/${groupId}/expenses`, {
    method: 'POST', token: tokenA,
    body: {
      description: 'Bad', amountMinor: 10000, paidByMemberId: ownerId, splitType: 'custom',
      shares: [{ memberId: ownerId, amountMinor: 5000 }],
      date: today,
    },
  });
  assert.equal(badCustom.status, 400);

  const balancesRes = await api(`/api/groups/${groupId}/balances`, { token: tokenA });
  assert.equal(balancesRes.status, 200);
  const byId = Object.fromEntries(balancesRes.data.balances.map((b) => [b.memberId, b.balanceMinor]));
  // Owner: paid 90000, owes 30000 + 5000 -> +55000
  // Arif: paid 10000, owes 30000 + 3000 -> -23000
  // Nusrat: paid 0, owes 30000 + 2000 -> -32000
  assert.equal(byId[ownerId], 55000);
  assert.equal(byId[arifId], -23000);
  assert.equal(byId[nusratId], -32000);
  assert.equal(Object.values(byId).reduce((s, n) => s + n, 0), 0);
  // Simplified settlements cover the owner's credit exactly.
  const settledTotal = balancesRes.data.settlements.reduce((s, x) => s + x.amountMinor, 0);
  assert.equal(settledTotal, 55000);
  assert.ok(balancesRes.data.settlements.every((s) => s.toMemberId === ownerId));

  // Nusrat settles in full; only Arif remains owing.
  const settle = await api(`/api/groups/${groupId}/settle`, {
    method: 'POST', token: tokenA,
    body: { fromMemberId: nusratId, toMemberId: ownerId, amountMinor: 32000 },
  });
  assert.equal(settle.status, 201);
  const after = Object.fromEntries(
    settle.data.balances.balances.map((b) => [b.memberId, b.balanceMinor]));
  assert.equal(after[nusratId], 0);
  assert.equal(after[ownerId], 23000);
  assert.equal(after[arifId], -23000);

  // Other users cannot see the group.
  const foreign = await api(`/api/groups/${groupId}/balances`, { token: tokenB });
  assert.equal(foreign.status, 404);
});

test('CSV import with dedupe, then export', async () => {
  const csv = [
    'date,description,amount,type,category',
    `${today},Imported lunch,-250.00,expense,Food`,
    `${today},Imported allowance,1000.00,income,Family`,
  ].join('\n');
  const first = await api('/api/import', {
    method: 'POST', token: tokenA, body: { csv, template: 'generic', walletId: walletBkash },
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.imported, 2);
  assert.equal(first.data.duplicates, 0);

  const second = await api('/api/import', {
    method: 'POST', token: tokenA, body: { csv, template: 'generic', walletId: walletBkash },
  });
  assert.equal(second.status, 200);
  assert.equal(second.data.imported, 0);
  assert.equal(second.data.duplicates, 2);

  const bkash = await api(`/api/wallets/${walletBkash}`, { token: tokenA });
  assert.equal(bkash.data.balanceMinor, 20000 - 25000 + 100000);

  const exported = await fetch(`${base}/api/export/transactions.csv`, {
    headers: { authorization: `Bearer ${tokenA}` },
  });
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /text\/csv/);
  const text = await exported.text();
  assert.match(text, /^date,description,amount,type,category,wallet,payee/);
  assert.match(text, /Imported lunch/);
});

test('analytics overview shape', async () => {
  const { status, data } = await api('/api/analytics/overview', { token: tokenA });
  assert.equal(status, 200);
  assert.ok(Number.isInteger(data.totalBalanceMinor));
  assert.equal(data.netWorthMinor, data.totalBalanceMinor);
  assert.ok(Array.isArray(data.wallets) && data.wallets.length === 2);
  assert.ok(Number.isInteger(data.safeToSpend.amountMinor));
  assert.ok(Number.isInteger(data.safeToSpend.perDayMinor));
  assert.ok(Array.isArray(data.monthlyCashflow) && data.monthlyCashflow.length >= 1);
  assert.ok(data.monthlyCashflow.every((m) => Number.isInteger(m.incomeMinor)));
  assert.ok(Array.isArray(data.categoryBreakdown));
  assert.ok(data.categoryBreakdown.some((c) => c.category === 'Food'));
  assert.ok(Array.isArray(data.heatmap));
  assert.ok(Array.isArray(data.forecast) && data.forecast.length >= 1);
  assert.ok(Number.isInteger(data.totals.incomeMinor));
  assert.ok(data.totals.incomeMinor >= 150000);

  const semester = await api('/api/analytics/semester?months=4', { token: tokenA });
  assert.equal(semester.status, 200);
  assert.equal(semester.data.months, 4);
  assert.ok(Number.isInteger(semester.data.projectedIncomeMinor));
  assert.ok(semester.data.plan && Array.isArray(semester.data.plan.months));
});

test('notifications are generated for due subscriptions and goals', async () => {
  const { status, data } = await api('/api/notifications', { token: tokenA });
  assert.equal(status, 200);
  assert.ok(Array.isArray(data.notifications));
  assert.ok(data.notifications.some((n) => n.type === 'subscription'));
  assert.ok(data.notifications.some((n) => n.type === 'goal')); // 50% milestone
});

test('backup export and re-import into another account', async () => {
  const backupRes = await fetch(`${base}/api/export/backup.json`, {
    headers: { authorization: `Bearer ${tokenA}` },
  });
  assert.equal(backupRes.status, 200);
  const backup = await backupRes.json();
  assert.equal(backup.app, 'SemesterLedger');
  assert.ok(backup.wallets.length === 2);
  assert.ok(backup.transactions.length >= 5);
  assert.ok(backup.groups.length === 1);

  const imported = await api('/api/import/backup', {
    method: 'POST', token: tokenB, body: { backup },
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.data.imported.wallets, 2);
  const walletsB = await api('/api/wallets', { token: tokenB });
  assert.equal(walletsB.data.wallets.length, 2);
});

test('admin stats are admin-only', async () => {
  const stats = await api('/api/admin/stats', { token: tokenA });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.users, 2);
  assert.ok(stats.data.transactions > 0);

  const users = await api('/api/admin/users', { token: tokenA });
  assert.equal(users.status, 200);
  assert.equal(users.data.users.length, 2);
  assert.ok(!('password_hash' in users.data.users[0]));

  const forbidden = await api('/api/admin/stats', { token: tokenB });
  assert.equal(forbidden.status, 403);
});

test('logout invalidates the session', async () => {
  const login = await api('/api/auth/login', {
    method: 'POST', body: { email: 'b@example.com', password: 'secret456' },
  });
  const token = login.data.token;
  const out = await api('/api/auth/logout', { method: 'POST', token });
  assert.equal(out.status, 200);
  const me = await api('/api/me', { token });
  assert.equal(me.status, 401);
});

test('unknown API route returns JSON 404', async () => {
  const { status, data } = await api('/api/nope', { token: tokenA });
  assert.equal(status, 404);
  assert.ok(data.error);
});

test('seedDemo creates a rich, idempotent demo dataset', () => {
  const db = openDb(':memory:');
  const demo = seedDemo(db);
  assert.equal(demo.email, DEMO_EMAIL);
  assert.equal(demo.role, 'admin'); // first user in a fresh database

  const count = (sql, ...params) => Number(db.prepare(sql).get(...params).n);
  assert.equal(count('SELECT COUNT(*) AS n FROM wallets WHERE user_id = ?', demo.id), 4);
  const walletNames = db.prepare('SELECT name FROM wallets WHERE user_id = ? ORDER BY rowid')
    .all(demo.id).map((w) => w.name);
  assert.deepEqual(walletNames, ['Cash', 'bKash', 'Nagad', 'Bank']);
  const txCount = count('SELECT COUNT(*) AS n FROM transactions WHERE user_id = ?', demo.id);
  assert.ok(txCount >= 40, `expected >=40 demo transactions, got ${txCount}`);
  const months = count(
    'SELECT COUNT(DISTINCT substr(date,1,7)) AS n FROM transactions WHERE user_id = ?', demo.id);
  assert.ok(months >= 3, `expected transactions across >=3 months, got ${months}`);
  assert.ok(count('SELECT COUNT(*) AS n FROM budgets WHERE user_id = ?', demo.id) >= 3);
  assert.ok(count('SELECT COUNT(*) AS n FROM goals WHERE user_id = ?', demo.id) >= 2);
  assert.ok(count('SELECT COUNT(*) AS n FROM subscriptions WHERE user_id = ?', demo.id) >= 3);
  assert.ok(count('SELECT COUNT(*) AS n FROM rules WHERE user_id = ?', demo.id) >= 2);
  assert.equal(count('SELECT COUNT(*) AS n FROM groups WHERE user_id = ?', demo.id), 1);
  assert.ok(count('SELECT COUNT(*) AS n FROM group_members') >= 4);
  assert.ok(count('SELECT COUNT(*) AS n FROM group_expenses') >= 3);

  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(demo.id);
  assert.equal(verifyPassword(DEMO_PASSWORD, row.password_hash), true);

  const again = seedDemo(db);
  assert.equal(again.id, demo.id);
  assert.equal(count('SELECT COUNT(*) AS n FROM users'), 1);
  db.close();
});

test('static files, SPA fallback and traversal protection', async () => {
  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);

  const spa = await fetch(`${base}/some/client/route`);
  assert.equal(spa.status, 200);
  assert.match(spa.headers.get('content-type'), /text\/html/);

  const traversal = await fetch(`${base}/%2e%2e/src/cli.js`);
  assert.ok([403, 404].includes(traversal.status));
  const body = await traversal.text();
  assert.ok(!body.includes('SemesterLedger command line'));
});

test('oversized body is rejected with 413', async () => {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'big@example.com', password: 'secret123', pad: 'x'.repeat(2 * 1024 * 1024) }),
  });
  assert.equal(res.status, 413);
  const data = await res.json();
  assert.match(data.error, /too large/);
});
