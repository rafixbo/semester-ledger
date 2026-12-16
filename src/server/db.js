// SQLite storage for SemesterLedger (node:sqlite, zero dependencies).
// Money is always integer minor units (paisa/cents).
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashPassword } from './auth.js';
import * as rulesCore from '../core/rules.js';

export const DEMO_EMAIL = 'demo@semesterledger.local';
// Documented demo credential only; never use for a real account.
export const DEMO_PASSWORD = 'demo1234';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wallets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'cash',
  currency TEXT NOT NULL DEFAULT 'BDT',
  opening_balance_minor INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#D9345E',
  icon TEXT NOT NULL DEFAULT 'wallet',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('income','expense')),
  color TEXT NOT NULL DEFAULT '#64748b',
  icon TEXT NOT NULL DEFAULT 'tag',
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name, type)
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  to_wallet_id TEXT REFERENCES wallets(id) ON DELETE SET NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('income','expense','transfer')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'BDT',
  note TEXT NOT NULL DEFAULT '',
  payee TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT '',
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  period TEXT NOT NULL DEFAULT 'monthly',
  month TEXT NOT NULL DEFAULT '',
  rollover INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_minor INTEGER NOT NULL CHECK (target_minor > 0),
  saved_minor INTEGER NOT NULL DEFAULT 0,
  deadline TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#16a34a',
  icon TEXT NOT NULL DEFAULT 'target',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'BDT',
  cycle TEXT NOT NULL DEFAULT 'monthly',
  next_due TEXT NOT NULL DEFAULT '',
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  wallet_id TEXT REFERENCES wallets(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'BDT',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_expenses (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  paid_by_member_id TEXT NOT NULL REFERENCES group_members(id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  date TEXT NOT NULL,
  split_type TEXT NOT NULL DEFAULT 'equal',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS expense_shares (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES group_expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES group_members(id) ON DELETE CASCADE,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  percent REAL,
  UNIQUE (expense_id, member_id)
);
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  match_field TEXT NOT NULL DEFAULT 'note',
  match_type TEXT NOT NULL DEFAULT 'contains',
  pattern TEXT NOT NULL DEFAULT '',
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  category_name TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT NOT NULL DEFAULT '',
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_wallet ON transactions(wallet_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, created_at);
`;

export function openDb(path = ':memory:') {
  if (path && path !== ':memory:') mkdirSync(dirname(path) || '.', { recursive: true });
  const db = new DatabaseSync(path || ':memory:');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function nowIso() { return new Date().toISOString(); }
export function todayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const FALLBACK_CATEGORIES = [
  ['Allowance', 'income', '#16a34a', 'hand-coins'],
  ['Tuition Income', 'income', '#0891b2', 'book'],
  ['Part-time Job', 'income', '#7c3aed', 'briefcase'],
  ['Other Income', 'income', '#65a30d', 'plus'],
  ['Food', 'expense', '#ea580c', 'utensils'],
  ['Transport', 'expense', '#0284c7', 'bus'],
  ['Books & Supplies', 'expense', '#9333ea', 'book-open'],
  ['Tuition Fees', 'expense', '#dc2626', 'graduation-cap'],
  ['Rent / Hall', 'expense', '#b45309', 'home'],
  ['Mobile & Internet', 'expense', '#0d9488', 'wifi'],
  ['Entertainment', 'expense', '#db2777', 'film'],
  ['Health', 'expense', '#059669', 'heart-pulse'],
  ['Shopping', 'expense', '#4f46e5', 'shopping-bag'],
  ['Other', 'expense', '#64748b', 'tag'],
];

export function defaultCategoryList() {
  try {
    const raw = typeof rulesCore.defaultCategories === 'function'
      ? rulesCore.defaultCategories() : null;
    if (Array.isArray(raw) && raw.length) {
      const list = raw.map((c) => {
        if (typeof c === 'string') return { name: c, type: 'expense', color: '#64748b', icon: 'tag' };
        return {
          name: c.name || c.label || 'Other',
          type: (c.kind || c.type) === 'income' ? 'income' : 'expense',
          color: c.color || '#64748b',
          icon: c.icon || 'tag',
        };
      }).filter((c) => c.name);
      // Guarantee the demo/seed names exist even if core list differs.
      for (const [name, type, color, icon] of FALLBACK_CATEGORIES) {
        if (!list.some((c) => c.name === name && c.type === type)) list.push({ name, type, color, icon });
      }
      return list;
    }
  } catch { /* fall through to built-in list */ }
  return FALLBACK_CATEGORIES.map(([name, type, color, icon]) => ({ name, type, color, icon }));
}

export function seedDefaultCategories(db, userId) {
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO categories (id, user_id, name, type, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const runAll = () => {
    for (const c of defaultCategoryList()) {
      stmt.run(randomUUID(), userId, c.name, c.type, c.color, c.icon, nowIso());
    }
  };
  if (db.isTransaction) { runAll(); return; }
  db.exec('BEGIN');
  try { runAll(); db.exec('COMMIT'); } catch (err) { db.exec('ROLLBACK'); throw err; }
}

export function audit(db, userId, action, entity = '', entityId = '', detail = '') {
  try {
    db.prepare(
      'INSERT INTO audit_log (id, user_id, action, entity, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(randomUUID(), userId || null, action, entity, String(entityId || ''),
      typeof detail === 'string' ? detail : JSON.stringify(detail), nowIso());
  } catch { /* audit must never break a mutation */ }
}

// Idempotent demo seed. Returns the demo user row (without password hash).
function seedDemoInternal(db) {
  const existing = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE email = ?').get(DEMO_EMAIL);
  if (existing) return existing;

  const userCount = Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n);
  const userId = randomUUID();
  const role = userCount === 0 ? 'admin' : 'user';
  db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, DEMO_EMAIL, 'Demo Student', hashPassword(DEMO_PASSWORD), role, nowIso());
  seedDefaultCategories(db, userId);

  const cat = (name) => db.prepare(
    'SELECT id FROM categories WHERE user_id = ? AND name = ? ORDER BY type LIMIT 1',
  ).get(userId, name)?.id || null;

  const wallets = {};
  const walletStmt = db.prepare(`INSERT INTO wallets
    (id, user_id, name, type, currency, opening_balance_minor, color, icon, archived, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'BDT', ?, ?, ?, 0, ?, ?)`);
  for (const [name, type, opening, color, icon] of [
    ['Cash', 'cash', 150000, '#16a34a', 'banknote'],
    ['bKash', 'mobile', 320000, '#D9345E', 'smartphone'],
    ['Nagad', 'mobile', 385000, '#ea580c', 'smartphone'],
    ['Bank', 'bank', 2500000, '#0284c7', 'landmark'],
  ]) {
    wallets[name] = randomUUID();
    walletStmt.run(wallets[name], userId, name, type, opening, color, icon, nowIso(), nowIso());
  }

  // ~42 transactions spread over the last three months.
  const txStmt = db.prepare(`INSERT INTO transactions
    (id, user_id, wallet_id, to_wallet_id, category_id, type, amount_minor, currency, note, payee, date, tags, created_at, updated_at)
    VALUES (?, ?, ?, NULL, ?, ?, ?, 'BDT', ?, ?, ?, ?, ?, ?)`);
  const rows = [];
  for (let m = 2; m >= 0; m--) {
    const base = -m * 30;
    rows.push(
      ['bKash', 'Allowance', 'income', 800000, 'Monthly allowance from home', 'Family', base - 28],
      ['Cash', 'Tuition Income', 'income', 500000, 'Class 9 maths tuition', 'Student', base - 20],
      ['Bank', 'Tuition Fees', 'expense', 450000, 'Semester tuition installment', 'University', base - 25],
      ['Cash', 'Food', 'expense', 18500, 'Lunch at canteen', 'Canteen', base - 24],
      ['Cash', 'Food', 'expense', 24000, 'Groceries for mess', 'Bazaar', base - 18],
      ['Cash', 'Transport', 'expense', 12000, 'Bus fare week', 'Bus', base - 17],
      ['bKash', 'Mobile & Internet', 'expense', 49900, 'Mobile data pack', 'Operator', base - 15],
      ['Nagad', 'Books & Supplies', 'expense', 65000, 'Physics book and notebooks', 'Book shop', base - 12],
      ['Cash', 'Entertainment', 'expense', 30000, 'Movie with friends', 'Cinema', base - 9],
      ['bKash', 'Food', 'expense', 42000, 'Dinner out', 'Restaurant', base - 6],
      ['Cash', 'Transport', 'expense', 9000, 'Rickshaw fares', '', base - 4],
      ['Cash', 'Shopping', 'expense', 95000, 'T-shirts', 'Market', base - 2],
      ['Nagad', 'Health', 'expense', 35000, 'Pharmacy', 'Pharmacy', base - 1],
      ['Cash', 'Food', 'expense', 15000, 'Tea and snacks', 'Tea stall', base],
    );
  }
  // A transfer so balances exercise that path too.
  for (const [wallet, category, type, amount, note, payee, offset] of rows) {
    const date = todayIso(offset);
    txStmt.run(randomUUID(), userId, wallets[wallet], cat(category), type, amount,
      note, payee, date, '', nowIso(), nowIso());
  }
  db.prepare(`INSERT INTO transactions
    (id, user_id, wallet_id, to_wallet_id, category_id, type, amount_minor, currency, note, payee, date, tags, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, 'transfer', 200000, 'BDT', 'Top up bKash from bank', '', ?, '', ?, ?)`)
    .run(randomUUID(), userId, wallets.Bank, wallets.bKash, todayIso(-3), nowIso(), nowIso());

  const month = todayIso().slice(0, 7);
  const budgetStmt = db.prepare(`INSERT INTO budgets
    (id, user_id, category_id, name, amount_minor, period, month, rollover, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'monthly', ?, ?, ?, ?)`);
  for (const [category, amount, rollover] of [
    ['Food', 400000, 1], ['Transport', 150000, 0],
    ['Entertainment', 100000, 0], ['Books & Supplies', 200000, 1],
  ]) {
    budgetStmt.run(randomUUID(), userId, cat(category), `${category} budget`, amount, month, rollover, nowIso(), nowIso());
  }

  const goalStmt = db.prepare(`INSERT INTO goals
    (id, user_id, name, target_minor, saved_minor, deadline, color, icon, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  goalStmt.run(randomUUID(), userId, 'New laptop', 6500000, 2100000, todayIso(150), '#7c3aed', 'laptop', nowIso(), nowIso());
  goalStmt.run(randomUUID(), userId, 'Semester exam fees', 1200000, 900000, todayIso(45), '#16a34a', 'target', nowIso(), nowIso());
  goalStmt.run(randomUUID(), userId, 'Study tour', 800000, 150000, todayIso(90), '#ea580c', 'plane', nowIso(), nowIso());

  const subStmt = db.prepare(`INSERT INTO subscriptions
    (id, user_id, name, amount_minor, currency, cycle, next_due, category_id, wallet_id, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'BDT', ?, ?, ?, ?, 1, ?, ?)`);
  subStmt.run(randomUUID(), userId, 'Mobile data pack', 49900, 'monthly', todayIso(2), cat('Mobile & Internet'), wallets.bKash, nowIso(), nowIso());
  subStmt.run(randomUUID(), userId, 'Music streaming', 19900, 'monthly', todayIso(11), cat('Entertainment'), wallets.bKash, nowIso(), nowIso());
  subStmt.run(randomUUID(), userId, 'Cloud storage', 25000, 'monthly', todayIso(20), cat('Mobile & Internet'), wallets.Bank, nowIso(), nowIso());
  subStmt.run(randomUUID(), userId, 'Gym', 80000, 'monthly', todayIso(6), cat('Health'), wallets.Cash, nowIso(), nowIso());

  // Shared mess / flat group with expenses.
  const groupId = randomUUID();
  db.prepare(`INSERT INTO groups (id, user_id, name, description, currency, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'BDT', ?, ?)`)
    .run(groupId, userId, 'Mess mates', 'Shared flat and bazaar costs', nowIso(), nowIso());
  const memberStmt = db.prepare(
    'INSERT INTO group_members (id, group_id, user_id, name, email, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const members = {};
  for (const [name, email, uid] of [
    ['Demo Student', DEMO_EMAIL, userId],
    ['Arif', 'arif@example.com', null],
    ['Nusrat', 'nusrat@example.com', null],
    ['Tanvir', 'tanvir@example.com', null],
  ]) {
    members[name] = randomUUID();
    memberStmt.run(members[name], groupId, uid, name, email, nowIso());
  }
  const expenseStmt = db.prepare(`INSERT INTO group_expenses
    (id, group_id, paid_by_member_id, description, amount_minor, date, split_type, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'equal', ?)`);
  const shareStmt = db.prepare(
    'INSERT INTO expense_shares (id, expense_id, member_id, amount_minor, percent) VALUES (?, ?, ?, ?, NULL)',
  );
  const memberIds = Object.values(members);
  for (const [payer, description, amount, offset] of [
    ['Demo Student', 'Weekly bazaar', 240000, -5],
    ['Arif', 'Electricity bill', 160000, -4],
    ['Nusrat', 'Internet bill', 100000, -3],
    ['Tanvir', 'Cooking gas', 80000, -1],
  ]) {
    const expenseId = randomUUID();
    expenseStmt.run(expenseId, groupId, members[payer], description, amount, todayIso(offset), nowIso());
    const baseShare = Math.floor(amount / memberIds.length);
    let remainder = amount - baseShare * memberIds.length;
    for (const memberId of memberIds) {
      const extra = remainder > 0 ? 1 : 0;
      remainder -= extra;
      shareStmt.run(randomUUID(), expenseId, memberId, baseShare + extra);
    }
  }

  const ruleStmt = db.prepare(`INSERT INTO rules
    (id, user_id, name, match_field, match_type, pattern, category_id, category_name, priority, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'contains', ?, ?, ?, ?, 1, ?, ?)`);
  ruleStmt.run(randomUUID(), userId, 'Canteen is food', 'payee', 'canteen', cat('Food'), 'Food', 10, nowIso(), nowIso());
  ruleStmt.run(randomUUID(), userId, 'Bus is transport', 'note', 'bus', cat('Transport'), 'Transport', 5, nowIso(), nowIso());
  ruleStmt.run(randomUUID(), userId, 'Data pack', 'note', 'data pack', cat('Mobile & Internet'), 'Mobile & Internet', 8, nowIso(), nowIso());

  audit(db, userId, 'seed.demo', 'user', userId, 'Demo data seeded');
  return db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(userId);
}

export function seedDemo(db) {
  if (db.isTransaction) return seedDemoInternal(db);
  db.exec('BEGIN');
  try {
    const demo = seedDemoInternal(db);
    db.exec('COMMIT');
    return demo;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
