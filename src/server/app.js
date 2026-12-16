// SemesterLedger HTTP API + static file server.
// Zero runtime dependencies: node:http + node:sqlite only.
// All money crossing this API is integer minor units (amountMinor).
// A convenience `amount` field (major units, number or string) is also
// accepted on writes and converted through core/money.parseMoney.
import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openDb, seedDemo, seedDefaultCategories, audit, nowIso, todayIso } from './db.js';
import { hashPassword, verifyPassword, createSession, destroySession, requireAuth, tokenFromRequest } from './auth.js';

import * as money from '../core/money.js';
import * as budgetCore from '../core/budget.js';
import * as splitCore from '../core/split.js';
import * as forecastCore from '../core/forecast.js';
import * as csvCore from '../core/csv.js';
import * as rulesCore from '../core/rules.js';
import * as semesterCore from '../core/semester.js';
import * as validateCore from '../core/validate.js';

const MAX_BODY = 2 * 1024 * 1024;
const PUBLIC_DIR = resolve(fileURLToPath(new URL('../../public/', import.meta.url)));

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (what = 'resource') => new HttpError(404, `${what} not found`);

// ---- core adapters (tolerant of return-shape variations) -----------------
function tryCore(fn, ...args) {
  if (typeof fn !== 'function') return { ok: false };
  try { return { ok: true, value: fn(...args) }; } catch { return { ok: false }; }
}

function validationErrors(fnName, obj) {
  const r = tryCore(validateCore[fnName], obj);
  if (!r.ok) return [];
  const v = r.value;
  if (v === true || v == null) return [];
  if (v === false) return ['validation failed'];
  if (Array.isArray(v)) return v.map(String);
  if (Array.isArray(v.errors)) return v.errors.map((e) => (typeof e === 'string' ? e : e.message || JSON.stringify(e)));
  if (v.valid === false || v.ok === false) return [v.message || 'validation failed'];
  return [];
}

function parseAmountMinor(body, { required = true, allowZero = false } = {}) {
  let value = body.amountMinor ?? body.amount_minor ?? body.targetMinor ?? body.target_minor;
  if (value === undefined && body.amount !== undefined) {
    if (typeof body.amount === 'string') {
      const r = tryCore(money.parseMoney, body.amount);
      value = r.ok && Number.isFinite(r.value) ? Math.round(r.value) : Math.round(parseFloat(body.amount) * 100);
    } else if (typeof body.amount === 'number') {
      value = Math.round(body.amount * 100);
    }
  }
  if (value === undefined || value === null || value === '') {
    if (required) throw bad('amountMinor is required');
    return undefined;
  }
  value = Number(value);
  if (!Number.isInteger(value)) throw bad('amountMinor must be an integer (minor units)');
  if (allowZero ? value < 0 : value <= 0) throw bad(allowZero ? 'amountMinor must be >= 0' : 'amountMinor must be > 0');
  return value;
}

function isDateString(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const r = tryCore(validateCore.isIsoDate, s);
  if (r.ok && typeof r.value === 'boolean') return r.value;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function cleanString(v, max = 500) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

// ---- serializers (snake_case columns + camelCase aliases) ----------------
function camel(row) {
  if (!row) return row;
  const out = { ...row };
  for (const [k, v] of Object.entries(row)) {
    if (k.includes('_')) out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  return out;
}
const publicUser = (u) => camel({
  id: u.id, email: u.email, name: u.name, role: u.role, created_at: u.created_at,
});

function walletBalance(db, wallet) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(CASE
      WHEN type = 'income' AND wallet_id = ? THEN amount_minor
      WHEN type = 'expense' AND wallet_id = ? THEN -amount_minor
      WHEN type = 'transfer' AND wallet_id = ? THEN -amount_minor
      WHEN type = 'transfer' AND to_wallet_id = ? THEN amount_minor
      ELSE 0 END), 0) AS delta
    FROM transactions WHERE wallet_id = ? OR to_wallet_id = ?
  `).get(wallet.id, wallet.id, wallet.id, wallet.id, wallet.id, wallet.id);
  return wallet.opening_balance_minor + Number(row.delta);
}
function serializeWallet(db, w) {
  const balanceMinor = walletBalance(db, w);
  return { ...camel(w), archived: Boolean(w.archived), balanceMinor, balance_minor: balanceMinor };
}
function serializeTx(row) {
  return {
    ...camel(row),
    category: row.category_name || null,
    description: row.note || '',
  };
}

// ---- HTTP plumbing --------------------------------------------------------
function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        if (!rejected) {
          rejected = true;
          reject(new HttpError(413, 'request body too large (limit 2MB)'));
        }
        return; // drain and discard the rest so the 413 can be delivered
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!rejected) resolveBody(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw bad('invalid JSON body'); }
}

function setSecurityHeaders(res) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader('content-security-policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

async function serveStatic(res, pathname, publicDir) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { throw bad('bad path'); }
  if (rel === '/') rel = '/index.html';
  const filePath = normalize(join(publicDir, rel));
  if (filePath !== publicDir && !filePath.startsWith(publicDir + sep)) {
    throw new HttpError(403, 'forbidden');
  }
  let data; let type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    data = await readFile(filePath);
  } catch {
    // SPA fallback for extensionless routes.
    if (extname(rel)) throw notFound('file');
    try {
      data = await readFile(join(publicDir, 'index.html'));
      type = MIME['.html'];
    } catch {
      sendJson(res, 404, { error: 'not found' });
      return;
    }
  }
  res.writeHead(200, {
    'content-type': type,
    'content-length': data.length,
    'cache-control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=3600',
  });
  res.end(data);
}

export const VERSION = '1.0.0';

function normalizeWalletType(type) {
  const t = String(type || 'cash').toLowerCase();
  if (['bkash', 'nagad', 'rocket', 'upay'].includes(t)) return 'mobile';
  return ['cash', 'bank', 'mobile', 'card', 'other'].includes(t) ? t : 'other';
}

export function createApp({ dbPath = ':memory:', db: providedDb, publicDir = PUBLIC_DIR } = {}) {
  const db = providedDb || openDb(dbPath);

  // ---- ownership helpers --------------------------------------------------
  function getOwned(table, id, userId, what = 'resource') {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`).get(id, userId);
    if (!row) throw notFound(what);
    return row;
  }
  function checkFk(table, id, userId, what) {
    if (id === null || id === undefined || id === '') return null;
    getOwned(table, id, userId, what);
    return id;
  }
  // Resolve a category by id or by name (frontend sends names); create on demand.
  function resolveCategory(user, body, type = 'expense', existingId = null) {
    const id = body.categoryId ?? body.category_id;
    if (id) return checkFk('categories', id, user.id, 'category');
    const name = cleanString(body.category || body.categoryName || '');
    if (!name) return existingId;
    const found = db.prepare(
      'SELECT id FROM categories WHERE user_id = ? AND name = ? ORDER BY (type = ?) DESC LIMIT 1',
    ).get(user.id, name, type);
    if (found) return found.id;
    const newId = randomUUID();
    db.prepare(`INSERT INTO categories (id, user_id, name, type, color, icon, created_at)
      VALUES (?, ?, ?, ?, '#64748b', 'tag', ?)`)
      .run(newId, user.id, name, type === 'income' ? 'income' : 'expense', nowIso());
    return newId;
  }
  function categoryNameOf(id) {
    return id ? db.prepare('SELECT name FROM categories WHERE id = ?').get(id)?.name || null : null;
  }
  function insertRow(table, columns) {
    const keys = Object.keys(columns);
    db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
      .run(...keys.map((k) => columns[k]));
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(columns.id);
  }
  function updateRow(table, id, columns) {
    const keys = Object.keys(columns);
    if (keys.length) {
      db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
        .run(...keys.map((k) => columns[k]), id);
    }
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  }

  // Generic user-scoped CRUD. build(body, existing|null, user) -> columns.
  function crud(table, what, build, serialize = camel) {
    return {
      list(user) {
        const rows = db.prepare(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY created_at, rowid`).all(user.id);
        return rows.map((r) => serialize(r));
      },
      get(user, id) { return serialize(getOwned(table, id, user.id, what)); },
      create(user, body) {
        const columns = build(body, null, user);
        const row = insertRow(table, {
          id: randomUUID(), user_id: user.id, ...columns,
          created_at: nowIso(), ...(hasUpdatedAt(table) ? { updated_at: nowIso() } : {}),
        });
        audit(db, user.id, 'create', what, row.id);
        return serialize(row);
      },
      update(user, id, body) {
        const existing = getOwned(table, id, user.id, what);
        const columns = build(body, existing, user);
        const row = updateRow(table, id, {
          ...columns, ...(hasUpdatedAt(table) ? { updated_at: nowIso() } : {}),
        });
        audit(db, user.id, 'update', what, id);
        return serialize(row);
      },
      remove(user, id) {
        getOwned(table, id, user.id, what);
        db.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).run(id, user.id);
        audit(db, user.id, 'delete', what, id);
        return { ok: true, deleted: id };
      },
    };
  }
  function hasUpdatedAt(table) {
    return ['wallets', 'transactions', 'budgets', 'goals', 'subscriptions', 'groups', 'rules'].includes(table);
  }
  const pick = (body, existing, camelKey, snakeKey, fallback) => {
    if (body[camelKey] !== undefined) return body[camelKey];
    if (body[snakeKey] !== undefined) return body[snakeKey];
    if (existing) return existing[snakeKey];
    return fallback;
  };

  const walletsCrud = crud('wallets', 'wallet', (body, existing, user) => {
    const name = cleanString(pick(body, existing, 'name', 'name', ''));
    if (!name) throw bad('name is required');
    const opening = body.openingBalanceMinor ?? body.opening_balance_minor
      ?? body.balanceMinor ?? (existing ? existing.opening_balance_minor : 0);
    if (!Number.isInteger(Number(opening))) throw bad('openingBalanceMinor must be an integer');
    const columns = {
      name,
      type: normalizeWalletType(pick(body, existing, 'type', 'type', 'cash')),
      currency: (cleanString(pick(body, existing, 'currency', 'currency', 'BDT'), 10) || 'BDT').toUpperCase(),
      opening_balance_minor: Number(opening),
      color: cleanString(pick(body, existing, 'color', 'color', '#D9345E'), 30),
      icon: cleanString(pick(body, existing, 'icon', 'icon', 'wallet'), 40),
      archived: pick(body, existing, 'archived', 'archived', 0) ? 1 : 0,
    };
    const errors = validationErrors('validateWallet', { ...columns, openingBalanceMinor: columns.opening_balance_minor, userId: user.id });
    if (errors.length) throw bad(errors.join('; '));
    return columns;
  }, (w) => serializeWallet(db, w));

  const categoriesCrud = crud('categories', 'category', (body, existing) => {
    const name = cleanString(pick(body, existing, 'name', 'name', ''));
    if (!name) throw bad('name is required');
    const type = pick(body, existing, 'type', 'type', 'expense');
    if (!['income', 'expense'].includes(type)) throw bad('type must be income or expense');
    return {
      name, type,
      color: cleanString(pick(body, existing, 'color', 'color', '#64748b'), 30),
      icon: cleanString(pick(body, existing, 'icon', 'icon', 'tag'), 40),
    };
  });

  const budgetsCrud = crud('budgets', 'budget', (body, existing, user) => {
    const amount = (body.amountMinor !== undefined || body.limitMinor !== undefined
      || body.amount !== undefined || !existing)
      ? parseAmountMinor({ amountMinor: body.amountMinor ?? body.limitMinor, amount: body.amount })
      : existing.amount_minor;
    const month = cleanString(pick(body, existing, 'month', 'month', todayIso().slice(0, 7)), 7);
    if (month && !/^\d{4}-\d{2}$/.test(month)) throw bad('month must be YYYY-MM');
    const categoryId = resolveCategory(user, body, 'expense', existing?.category_id || null);
    const columns = {
      category_id: categoryId,
      name: cleanString(pick(body, existing, 'name', 'name', '')),
      amount_minor: amount,
      period: cleanString(pick(body, existing, 'period', 'period', 'monthly'), 30) || 'monthly',
      month,
      rollover: pick(body, existing, 'rollover', 'rollover', 0) ? 1 : 0,
    };
    const errors = validationErrors('validateBudget', {
      ...columns, amountMinor: amount, limitMinor: amount, categoryId,
      category: categoryNameOf(categoryId) || columns.name, userId: user.id,
    });
    if (errors.length) throw bad(errors.join('; '));
    return columns;
  }, (b) => ({
    ...camel(b), limitMinor: b.amount_minor, category: categoryNameOf(b.category_id),
    categoryName: categoryNameOf(b.category_id),
  }));

  const goalsCrud = crud('goals', 'goal', (body, existing, user) => {
    let target;
    if (body.targetMinor !== undefined || body.target_minor !== undefined
      || body.amountMinor !== undefined || body.amount !== undefined || !existing) {
      target = parseAmountMinor({
        amountMinor: body.targetMinor ?? body.target_minor ?? body.amountMinor,
        amount: body.amount,
      });
    } else target = existing.target_minor;
    const saved = pick(body, existing, 'savedMinor', 'saved_minor', 0);
    if (!Number.isInteger(Number(saved)) || Number(saved) < 0) throw bad('savedMinor must be an integer >= 0');
    const deadline = cleanString(pick(body, existing, 'deadline', 'deadline', ''), 10);
    if (deadline && !isDateString(deadline)) throw bad('deadline must be YYYY-MM-DD');
    const name = cleanString(pick(body, existing, 'name', 'name', ''));
    if (!name) throw bad('name is required');
    const columns = {
      name, target_minor: target, saved_minor: Number(saved), deadline,
      color: cleanString(pick(body, existing, 'color', 'color', '#16a34a'), 30),
      icon: cleanString(pick(body, existing, 'icon', 'icon', 'target'), 40),
    };
    const errors = validationErrors('validateGoal', {
      ...columns, targetMinor: target, savedMinor: Number(saved), userId: user.id,
      deadline: deadline || undefined,
    });
    if (errors.length) throw bad(errors.join('; '));
    return columns;
  }, (g) => ({
    ...camel(g),
    progressPercent: g.target_minor > 0 ? Math.min(100, Math.round((g.saved_minor / g.target_minor) * 1000) / 10) : 0,
    remainingMinor: Math.max(0, g.target_minor - g.saved_minor),
  }));

  const subscriptionsCrud = crud('subscriptions', 'subscription', (body, existing, user) => {
    const amount = (body.amountMinor !== undefined || body.amount !== undefined || !existing)
      ? parseAmountMinor(body, { allowZero: true }) : existing.amount_minor;
    const name = cleanString(pick(body, existing, 'name', 'name', ''));
    if (!name) throw bad('name is required');
    const cycle = cleanString(pick(body, existing, 'cycle', 'cycle', 'monthly'), 30) || 'monthly';
    if (!['weekly', 'monthly', 'quarterly', 'yearly', 'annual'].includes(cycle)) {
      throw bad('cycle must be weekly, monthly, quarterly or yearly');
    }
    let nextDue = cleanString(
      body.nextDue ?? body.next_due ?? body.nextBillingDate ?? body.next_billing_date
      ?? (existing ? existing.next_due : ''), 10);
    if (nextDue && !isDateString(nextDue)) throw bad('nextDue must be YYYY-MM-DD');
    if (!nextDue) {
      const r = tryCore(semesterCore.nextDueDate, { anchorDate: todayIso(), cycle, after: todayIso() });
      nextDue = r.ok && isDateString(String(r.value).slice(0, 10)) ? String(r.value).slice(0, 10) : todayIso(30);
    }
    const yearly = tryCore(semesterCore.subscriptionYearly, { amountMinor: amount, amount_minor: amount, cycle });
    return {
      name, amount_minor: amount, cycle, next_due: nextDue,
      currency: (cleanString(pick(body, existing, 'currency', 'currency', 'BDT'), 10) || 'BDT').toUpperCase(),
      category_id: resolveCategory(user, body, 'expense', existing?.category_id || null),
      wallet_id: checkFk('wallets', pick(body, existing, 'walletId', 'wallet_id', null), user.id, 'wallet'),
      active: pick(body, existing, 'active', 'active', 1) ? 1 : 0,
      ...(yearly.ok && Number.isFinite(yearly.value) ? {} : {}),
    };
  }, (s) => {
    const yearly = tryCore(semesterCore.subscriptionYearly, { ...s, amountMinor: s.amount_minor });
    const perYear = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1, annual: 1 }[s.cycle] || 12;
    return {
      ...camel(s), active: Boolean(s.active),
      nextBillingDate: s.next_due, category: categoryNameOf(s.category_id),
      categoryName: categoryNameOf(s.category_id),
      yearlyMinor: yearly.ok && Number.isFinite(yearly.value) ? Math.round(yearly.value) : s.amount_minor * perYear,
    };
  });

  const rulesCrud = crud('rules', 'rule', (body, existing, user) => {
    const categoryId = checkFk('categories',
      pick(body, existing, 'categoryId', 'category_id', null), user.id, 'category');
    let categoryName = cleanString(pick(body, existing, 'categoryName', 'category_name', ''));
    if (categoryId && !categoryName) {
      categoryName = db.prepare('SELECT name FROM categories WHERE id = ?').get(categoryId)?.name || '';
    }
    const pattern = cleanString(pick(body, existing, 'pattern', 'pattern', ''));
    if (!pattern) throw bad('pattern is required');
    return {
      name: cleanString(pick(body, existing, 'name', 'name', '')),
      match_field: cleanString(pick(body, existing, 'matchField', 'match_field', 'note'), 30) || 'note',
      match_type: cleanString(pick(body, existing, 'matchType', 'match_type', 'contains'), 30) || 'contains',
      pattern, category_id: categoryId, category_name: categoryName,
      priority: Number(pick(body, existing, 'priority', 'priority', 0)) || 0,
      active: pick(body, existing, 'active', 'active', 1) ? 1 : 0,
    };
  }, (r) => ({ ...camel(r), active: Boolean(r.active) }));

  // ---- transactions -------------------------------------------------------
  const TX_SELECT = `
    SELECT t.*, c.name AS category_name, w.name AS wallet_name, tw.name AS to_wallet_name
    FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN wallets w ON w.id = t.wallet_id
    LEFT JOIN wallets tw ON tw.id = t.to_wallet_id`;

  function applyCategorizationRules(user, tx) {
    if (tx.category_id) return tx.category_id;
    const rules = db.prepare(
      'SELECT * FROM rules WHERE user_id = ? AND active = 1 ORDER BY priority DESC, created_at',
    ).all(user.id);
    if (!rules.length) return null;
    const richTx = {
      ...tx, amountMinor: tx.amount_minor, categoryId: null,
      description: tx.note || '', merchant: tx.payee || '',
    };
    const richRules = rules.map((r) => ({
      ...r, keyword: r.pattern, matchField: r.match_field, matchType: r.match_type,
      categoryId: r.category_id, categoryName: r.category_name,
      category: r.category_name,
    }));
    const r = tryCore(rulesCore.applyRules, richTx, richRules);
    if (r.ok && typeof r.value === 'string' && r.value) {
      const found = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ?').get(user.id, r.value);
      if (found) return found.id;
    }
    if (r.ok && r.value && typeof r.value === 'object') {
      const cid = r.value.categoryId || r.value.category_id;
      if (cid && db.prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?').get(cid, user.id)) return cid;
      const cname = r.value.categoryName || r.value.category_name
        || (typeof r.value.category === 'string' ? r.value.category : null);
      if (cname) {
        const found = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ?').get(user.id, cname);
        if (found) return found.id;
      }
    }
    // Fallback matcher (also covers core returning the tx unchanged).
    for (const rule of rules) {
      const field = rule.match_field === 'payee' ? tx.payee : tx.note;
      const hay = String(field || '').toLowerCase();
      const needle = rule.pattern.toLowerCase();
      const hit = rule.match_type === 'equals' ? hay === needle
        : rule.match_type === 'startsWith' ? hay.startsWith(needle)
          : hay.includes(needle);
      if (hit) {
        if (rule.category_id) return rule.category_id;
        if (rule.category_name) {
          const found = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ?').get(user.id, rule.category_name);
          if (found) return found.id;
        }
      }
    }
    return null;
  }

  function buildTransaction(user, body, existing = null) {
    const type = pick(body, existing, 'type', 'type', 'expense');
    if (!['income', 'expense', 'transfer'].includes(type)) throw bad('type must be income, expense or transfer');
    const amount = (body.amountMinor !== undefined || body.amount !== undefined || !existing)
      ? parseAmountMinor(body) : existing.amount_minor;
    const walletId = checkFk('wallets', pick(body, existing, 'walletId', 'wallet_id', null), user.id, 'wallet');
    if (!walletId) throw bad('walletId is required');
    let toWalletId = null;
    if (type === 'transfer') {
      toWalletId = checkFk('wallets', pick(body, existing, 'toWalletId', 'to_wallet_id', null), user.id, 'wallet');
      if (!toWalletId) throw bad('toWalletId is required for transfers');
      if (toWalletId === walletId) throw bad('transfer wallets must differ');
    }
    const date = cleanString(pick(body, existing, 'date', 'date', todayIso()), 10);
    if (!isDateString(date)) throw bad('date must be YYYY-MM-DD');
    const columns = {
      wallet_id: walletId, to_wallet_id: toWalletId,
      category_id: resolveCategory(user, body, type, existing?.category_id || null),
      type, amount_minor: amount,
      currency: (cleanString(pick(body, existing, 'currency', 'currency', 'BDT'), 10) || 'BDT').toUpperCase(),
      note: cleanString(body.note ?? body.description ?? (existing ? existing.note : '')),
      payee: cleanString(pick(body, existing, 'payee', 'payee', '')),
      date,
      tags: Array.isArray(body.tags) ? body.tags.join(',') : cleanString(pick(body, existing, 'tags', 'tags', '')),
    };
    if (!columns.category_id && type !== 'transfer') {
      columns.category_id = applyCategorizationRules(user, columns);
    }
    const errors = validationErrors('validateTransaction', {
      ...columns, amountMinor: amount, walletId, toWalletId,
      categoryId: columns.category_id, userId: user.id,
      category: categoryNameOf(columns.category_id) || (type === 'transfer' ? undefined : 'Other'),
      description: columns.note,
    });
    if (errors.length) throw bad(errors.join('; '));
    return columns;
  }

  function getTransaction(user, id) {
    const row = db.prepare(`${TX_SELECT} WHERE t.id = ? AND t.user_id = ?`).get(id, user.id);
    if (!row) throw notFound('transaction');
    return serializeTx(row);
  }

  // ---- budgets status -----------------------------------------------------
  function budgetStatus(user, month = todayIso().slice(0, 7)) {
    const budgets = db.prepare('SELECT * FROM budgets WHERE user_id = ? AND (month = ? OR month = \'\') ORDER BY created_at')
      .all(user.id, month);
    return budgets.map((b) => {
      const spentRow = db.prepare(`
        SELECT COALESCE(SUM(amount_minor), 0) AS spent FROM transactions
        WHERE user_id = ? AND type = 'expense' AND substr(date, 1, 7) = ?
        ${b.category_id ? 'AND category_id = ?' : ''}
      `).get(...(b.category_id ? [user.id, month, b.category_id] : [user.id, month]));
      const spentMinor = Number(spentRow.spent);
      let rolloverMinor = 0;
      if (b.rollover) {
        const prev = new Date(`${month}-01T00:00:00Z`);
        prev.setUTCMonth(prev.getUTCMonth() - 1);
        const prevMonth = prev.toISOString().slice(0, 7);
        const prevSpent = db.prepare(`
          SELECT COALESCE(SUM(amount_minor), 0) AS spent FROM transactions
          WHERE user_id = ? AND type = 'expense' AND substr(date, 1, 7) = ?
          ${b.category_id ? 'AND category_id = ?' : ''}
        `).get(...(b.category_id ? [user.id, prevMonth, b.category_id] : [user.id, prevMonth]));
        const r = tryCore(budgetCore.rollover,
          { limitMinor: b.amount_minor, spentMinor: Number(prevSpent.spent) });
        // rollover() returns next period's effective limit.
        rolloverMinor = r.ok && Number.isFinite(r.value)
          ? Math.max(0, Math.round(r.value) - b.amount_minor)
          : Math.max(0, b.amount_minor - Number(prevSpent.spent));
      }
      const effectiveMinor = b.amount_minor + rolloverMinor;
      const remainingMinor = effectiveMinor - spentMinor;
      const percentUsed = effectiveMinor > 0 ? Math.round((spentMinor / effectiveMinor) * 1000) / 10 : 0;
      const periodEnd = new Date(Date.UTC(
        Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
      const env = tryCore(budgetCore.envelopeStatus, {
        limitMinor: effectiveMinor, spentMinor,
        periodStart: `${month}-01`, periodEnd, today: todayIso(),
      });
      const categoryName = b.category_id
        ? db.prepare('SELECT name FROM categories WHERE id = ?').get(b.category_id)?.name || null : null;
      return {
        ...camel(b), categoryName, category: categoryName, limitMinor: b.amount_minor,
        month, spentMinor, rolloverMinor,
        effectiveMinor, remainingMinor, percentUsed,
        status: percentUsed >= 100 ? 'over' : percentUsed >= 80 ? 'warning' : 'ok',
        ...(env.ok && env.value && typeof env.value === 'object' ? { envelope: env.value } : {}),
      };
    });
  }

  // ---- groups -------------------------------------------------------------
  function getGroup(user, id) {
    const group = getOwned('groups', id, user.id, 'group');
    const members = db.prepare('SELECT * FROM group_members WHERE group_id = ? ORDER BY created_at, rowid').all(id);
    const expenses = db.prepare('SELECT * FROM group_expenses WHERE group_id = ? ORDER BY date DESC, created_at DESC').all(id)
      .map((e) => ({
        ...camel(e),
        shares: db.prepare('SELECT * FROM expense_shares WHERE expense_id = ?').all(e.id).map(camel),
      }));
    return { ...camel(group), members: members.map(camel), expenses };
  }

  function groupBalances(user, groupId) {
    const group = getGroup(user, groupId);
    const own = new Map(group.members.map((m) => [m.id, {
      memberId: m.id, name: m.name, paidMinor: 0, owedMinor: 0, balanceMinor: 0,
    }]));
    for (const e of group.expenses) {
      if (own.has(e.paid_by_member_id)) own.get(e.paid_by_member_id).paidMinor += e.amount_minor;
      for (const s of e.shares) {
        if (own.has(s.member_id)) own.get(s.member_id).owedMinor += s.amount_minor;
      }
    }
    for (const b of own.values()) b.balanceMinor = b.paidMinor - b.owedMinor;

    // Prefer core computeBalances when it returns a recognisable shape.
    let balances = [...own.values()];
    const richExpenses = group.expenses.map((e) => ({
      ...e, paidByMemberId: e.paid_by_member_id, paidBy: e.paid_by_member_id,
      amountMinor: e.amount_minor,
      shares: e.shares.map((s) => ({
        ...s, memberId: s.member_id, member: s.member_id, amountMinor: s.amount_minor,
      })),
    }));
    const coreResult = tryCore(splitCore.computeBalances, richExpenses, group.members);
    if (coreResult.ok) {
      const normalized = normalizeBalances(coreResult.value, own);
      if (normalized) balances = normalized;
    }

    let settlements = greedySettlements(balances);
    const simp = tryCore(splitCore.simplifyDebts,
      Object.fromEntries(balances.map((b) => [b.memberId, b.balanceMinor])));
    if (simp.ok) {
      const normalized = normalizeSettlements(simp.value, own);
      if (normalized) settlements = normalized;
    }
    const nameOf = (id) => own.get(id)?.name || '';
    return {
      groupId, currency: group.currency,
      balances: balances.map((b) => ({ ...b, balance_minor: b.balanceMinor })),
      settlements: settlements.map((s) => ({
        ...s, fromName: nameOf(s.fromMemberId), toName: nameOf(s.toMemberId),
        from: nameOf(s.fromMemberId), to: nameOf(s.toMemberId),
        amount_minor: s.amountMinor,
      })),
      totalMinor: group.expenses.reduce((sum, e) => sum + e.amount_minor, 0),
    };
  }

  function normalizeBalances(value, own) {
    let entries = null;
    if (Array.isArray(value)) {
      entries = value.map((v) => ({
        memberId: v.memberId || v.member_id || v.id,
        balanceMinor: v.balanceMinor ?? v.balance_minor ?? v.balance ?? v.amountMinor ?? v.amount,
      }));
    } else if (value && typeof value === 'object') {
      entries = Object.entries(value).map(([memberId, balanceMinor]) => ({
        memberId, balanceMinor: typeof balanceMinor === 'object'
          ? (balanceMinor.balanceMinor ?? balanceMinor.balance) : balanceMinor,
      }));
    }
    if (!entries || !entries.length) return null;
    if (!entries.every((e) => own.has(e.memberId) && Number.isFinite(e.balanceMinor))) return null;
    const sum = entries.reduce((s, e) => s + e.balanceMinor, 0);
    if (Math.abs(sum) > entries.length) return null; // must (nearly) net to zero
    return entries.map((e) => ({
      ...own.get(e.memberId), balanceMinor: Math.round(e.balanceMinor),
    }));
  }

  function greedySettlements(balances) {
    const debtors = balances.filter((b) => b.balanceMinor < 0)
      .map((b) => ({ id: b.memberId, left: -b.balanceMinor })).sort((a, b) => b.left - a.left);
    const creditors = balances.filter((b) => b.balanceMinor > 0)
      .map((b) => ({ id: b.memberId, left: b.balanceMinor })).sort((a, b) => b.left - a.left);
    const out = [];
    let i = 0; let j = 0;
    while (i < debtors.length && j < creditors.length) {
      const amount = Math.min(debtors[i].left, creditors[j].left);
      if (amount > 0) out.push({ fromMemberId: debtors[i].id, toMemberId: creditors[j].id, amountMinor: amount });
      debtors[i].left -= amount; creditors[j].left -= amount;
      if (debtors[i].left === 0) i++;
      if (creditors[j].left === 0) j++;
    }
    return out;
  }

  function normalizeSettlements(value, own) {
    if (!Array.isArray(value)) return null;
    const out = value.map((v) => ({
      fromMemberId: v.fromMemberId || v.from_member_id || v.from || v.debtorId || v.payerId,
      toMemberId: v.toMemberId || v.to_member_id || v.to || v.creditorId || v.payeeId,
      amountMinor: Math.round(v.amountMinor ?? v.amount_minor ?? v.amount ?? NaN),
    }));
    if (!out.every((s) => own.has(s.fromMemberId) && own.has(s.toMemberId)
      && s.fromMemberId !== s.toMemberId && s.amountMinor > 0)) return null;
    return out;
  }

  function computeShares(amountMinor, splitType, memberIds, requestedShares) {
    if (splitType === 'equal') {
      const r = tryCore(money.splitEvenly, amountMinor, memberIds.length);
      let parts = r.ok && Array.isArray(r.value) && r.value.length === memberIds.length
        && r.value.reduce((s, n) => s + n, 0) === amountMinor
        ? r.value.map(Math.round) : null;
      if (!parts) {
        const base = Math.floor(amountMinor / memberIds.length);
        let rem = amountMinor - base * memberIds.length;
        parts = memberIds.map(() => base + (rem-- > 0 ? 1 : 0));
      }
      return memberIds.map((memberId, i) => ({ memberId, amountMinor: parts[i], percent: null }));
    }
    if (splitType === 'percent') {
      if (!Array.isArray(requestedShares) || !requestedShares.length) throw bad('shares with percent are required');
      const percents = requestedShares.map((s) => Number(s.percent));
      if (percents.some((p) => !Number.isFinite(p) || p < 0)) throw bad('share percent must be >= 0');
      const totalPercent = percents.reduce((s, p) => s + p, 0);
      if (Math.abs(totalPercent - 100) > 0.01) throw bad('share percents must sum to 100');
      const r = tryCore(money.splitByPercent, amountMinor, percents);
      let parts = r.ok && Array.isArray(r.value) && r.value.length === percents.length
        ? r.value.map(Math.round) : percents.map((p) => Math.round((amountMinor * p) / 100));
      const diff = amountMinor - parts.reduce((s, n) => s + n, 0);
      if (parts.length) parts[parts.indexOf(Math.max(...parts))] += diff;
      return requestedShares.map((s, i) => ({
        memberId: s.memberId || s.member_id, amountMinor: parts[i], percent: percents[i],
      }));
    }
    if (splitType === 'custom') {
      if (!Array.isArray(requestedShares) || !requestedShares.length) throw bad('custom shares are required');
      const shares = requestedShares.map((s) => ({
        memberId: s.memberId || s.member_id,
        amountMinor: Number(s.amountMinor ?? s.amount_minor),
        percent: null,
      }));
      if (shares.some((s) => !Number.isInteger(s.amountMinor) || s.amountMinor < 0)) {
        throw bad('custom share amountMinor must be an integer >= 0');
      }
      tryCore(splitCore.validateShares, amountMinor, shares.map((s) => ({ member: s.memberId, amountMinor: s.amountMinor })));
      const sum = shares.reduce((s, x) => s + x.amountMinor, 0);
      if (sum !== amountMinor) throw bad(`custom shares sum to ${sum}, expected ${amountMinor}`);
      return shares;
    }
    throw bad('splitType must be equal, custom or percent');
  }

  // ---- analytics ----------------------------------------------------------
  function userTransactions(user) {
    return db.prepare(`${TX_SELECT} WHERE t.user_id = ? ORDER BY t.date, t.created_at`).all(user.id);
  }

  function analyticsOverview(user) {
    const wallets = db.prepare('SELECT * FROM wallets WHERE user_id = ? ORDER BY created_at, rowid')
      .all(user.id).map((w) => serializeWallet(db, w));
    const totalBalanceMinor = wallets.reduce((s, w) => s + w.balanceMinor, 0);
    const txs = userTransactions(user);
    const month = todayIso().slice(0, 7);
    const monthTxs = txs.filter((t) => t.date.startsWith(month));
    const incomeMinor = monthTxs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount_minor, 0);
    const expenseMinor = monthTxs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount_minor, 0);

    // Monthly cashflow, last 6 months.
    let monthlyCashflow = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
      const m = d.toISOString().slice(0, 7);
      const rows = txs.filter((t) => t.date.startsWith(m));
      const inc = rows.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount_minor, 0);
      const exp = rows.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount_minor, 0);
      monthlyCashflow.push({ month: m, incomeMinor: inc, expenseMinor: exp, netMinor: inc - exp });
    }
    const richTxs = txs.map((t) => ({
      ...t, amountMinor: t.amount_minor, categoryId: t.category_id,
      categoryName: t.category_name, category: t.category_name || 'Other',
      description: t.note || '',
    }));
    const cf = tryCore(forecastCore.monthlyCashflow, richTxs);
    if (cf.ok && Array.isArray(cf.value) && cf.value.length
      && cf.value.every((v) => v && (v.month || v.date))) {
      const normalized = cf.value.map((v) => ({
        month: String(v.month || v.date).slice(0, 7),
        incomeMinor: Math.round(v.incomeMinor ?? v.income_minor ?? v.income ?? 0),
        expenseMinor: Math.round(v.expenseMinor ?? v.expense_minor ?? v.expense ?? v.expenses ?? 0),
      })).map((v) => ({ ...v, netMinor: v.incomeMinor - v.expenseMinor }));
      if (normalized.some((v) => v.incomeMinor || v.expenseMinor)) monthlyCashflow = normalized;
    }

    // Category breakdown (current month expenses).
    const byCategory = new Map();
    for (const t of monthTxs.filter((x) => x.type === 'expense')) {
      const name = t.category_name || 'Uncategorized';
      byCategory.set(name, (byCategory.get(name) || 0) + t.amount_minor);
    }
    let categoryBreakdown = [...byCategory.entries()]
      .map(([category, amountMinor]) => ({
        category, name: category, amountMinor, totalMinor: amountMinor,
        percent: expenseMinor ? Math.round((amountMinor / expenseMinor) * 1000) / 10 : 0,
      })).sort((a, b) => b.amountMinor - a.amountMinor);
    const cb = tryCore(forecastCore.categoryBreakdown, richTxs.filter((t) => t.date.startsWith(month)));
    if (cb.ok && Array.isArray(cb.value) && cb.value.length
      && cb.value.every((v) => v && (v.category || v.name || v.categoryName))) {
      const normalized = cb.value.map((v) => ({
        category: v.category || v.name || v.categoryName,
        name: v.category || v.name || v.categoryName,
        totalMinor: Math.round(v.totalMinor ?? v.amountMinor ?? v.amount ?? v.total ?? 0),
        amountMinor: Math.round(v.amountMinor ?? v.amount_minor ?? v.amount ?? v.totalMinor ?? v.total ?? 0),
        percent: v.percent ?? (expenseMinor ? Math.round(((v.amountMinor ?? v.amount ?? 0) / expenseMinor) * 1000) / 10 : 0),
      })).filter((v) => v.amountMinor > 0);
      if (normalized.length) categoryBreakdown = normalized;
    }

    // Spending heatmap: daily expense totals, last 182 days.
    const heat = new Map();
    for (const t of txs.filter((x) => x.type === 'expense')) {
      heat.set(t.date, (heat.get(t.date) || 0) + t.amount_minor);
    }
    let heatmap = [];
    for (let i = 181; i >= 0; i--) {
      const date = todayIso(-i);
      heatmap.push({ date, amountMinor: heat.get(date) || 0 });
    }
    const hm = tryCore(forecastCore.spendingHeatmap, richTxs, new Date().getFullYear());
    if (hm.ok && Array.isArray(hm.value) && hm.value.length
      && hm.value.every((v) => v && v.date)) {
      const normalized = hm.value.map((v) => ({
        date: String(v.date).slice(0, 10),
        amountMinor: Math.round(v.amountMinor ?? v.amount_minor ?? v.amount ?? v.totalMinor ?? v.total ?? 0),
      }));
      if (normalized.some((v) => v.amountMinor > 0)) heatmap = normalized;
    }

    // Forecast: average net of last 3 complete-ish months, projected 3 ahead.
    const recentNet = monthlyCashflow.slice(-3);
    const avgNetMinor = recentNet.length
      ? Math.round(recentNet.reduce((s, m) => s + m.netMinor, 0) / recentNet.length) : 0;
    let forecast = [1, 2, 3].map((i) => {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i);
      return {
        month: d.toISOString().slice(0, 7),
        projectedBalanceMinor: totalBalanceMinor + avgNetMinor * i,
        netMinor: avgNetMinor,
      };
    });
    const fc = tryCore(forecastCore.forecastBalance,
      { balanceMinor: totalBalanceMinor, monthlyNetMinor: avgNetMinor, months: 3 });
    if (fc.ok && Array.isArray(fc.value) && fc.value.length) {
      const normalized = fc.value.map((v, i) => (typeof v === 'number'
        ? { month: forecast[i]?.month || '', projectedBalanceMinor: Math.round(v), netMinor: avgNetMinor }
        : {
          month: String(v.month || v.date || forecast[i]?.month || '').slice(0, 7),
          projectedBalanceMinor: Math.round(v.projectedBalanceMinor ?? v.balanceMinor ?? v.balance ?? v.amountMinor ?? NaN),
          balanceMinor: Math.round(v.balanceMinor ?? v.projectedBalanceMinor ?? NaN),
          netMinor: Math.round(v.netMinor ?? avgNetMinor),
        })).filter((v) => Number.isFinite(v.projectedBalanceMinor));
      if (normalized.length) {
        forecast = normalized.filter((v, i) => !(i === 0 && fc.value[0]?.monthOffset === 0));
        if (!forecast.length) forecast = normalized;
      }
    }

    const budgets = budgetStatus(user, month);
    const budgetRemainingMinor = budgets.reduce((s, b) => s + Math.max(0, b.remainingMinor), 0);
    const subs = db.prepare('SELECT * FROM subscriptions WHERE user_id = ? AND active = 1').all(user.id);
    const perYear = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1, annual: 1 };
    const subscriptionMonthlyMinor = subs.reduce(
      (s, x) => s + Math.round((x.amount_minor * (perYear[x.cycle] || 12)) / 12), 0);
    const now = new Date();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const daysRemaining = Math.max(1, daysInMonth - now.getDate() + 1);
    let safeMinor = Math.max(0, totalBalanceMinor - budgetRemainingMinor - subscriptionMonthlyMinor);
    const sts = tryCore(budgetCore.safeToSpend, {
      balanceMinor: totalBalanceMinor,
      upcomingBillsMinor: budgetRemainingMinor + subscriptionMonthlyMinor,
      goalReserveMinor: 0,
      daysLeft: daysRemaining,
    });
    if (sts.ok) {
      const v = typeof sts.value === 'number' ? sts.value
        : (sts.value?.safeMinor ?? sts.value?.amountMinor ?? sts.value?.safeToSpendMinor);
      if (Number.isFinite(v)) safeMinor = Math.max(0, Math.round(v));
    }
    const allocatedMinor = budgets.reduce((s, b) => s + b.effectiveMinor, 0);
    const zb = tryCore(budgetCore.zeroBased, {
      incomeMinor, allocations: budgets.map((b) => ({ amountMinor: b.effectiveMinor })),
    });
    const goals = db.prepare('SELECT * FROM goals WHERE user_id = ? ORDER BY created_at').all(user.id)
      .map((g) => goalsCrud.get(user, g.id));

    return {
      month,
      wallets,
      balances: { totalMinor: totalBalanceMinor, wallets },
      totalBalanceMinor,
      netWorthMinor: totalBalanceMinor,
      goalsSavedMinor: goals.reduce((s, g) => s + g.saved_minor, 0),
      totals: { incomeMinor, expenseMinor, netMinor: incomeMinor - expenseMinor },
      safeToSpend: {
        amountMinor: safeMinor,
        perDayMinor: Math.floor(safeMinor / daysRemaining),
        daysRemaining,
      },
      zeroBased: {
        incomeMinor, allocatedMinor,
        unallocatedMinor: zb.ok && Number.isFinite(zb.value?.unassignedMinor)
          ? Math.round(zb.value.unassignedMinor)
          : incomeMinor - allocatedMinor,
        unassignedMinor: zb.ok && Number.isFinite(zb.value?.unassignedMinor)
          ? Math.round(zb.value.unassignedMinor) : incomeMinor - allocatedMinor,
      },
      monthlyCashflow, monthly: monthlyCashflow,
      categoryBreakdown, categories: categoryBreakdown,
      heatmap, forecast,
      safeToSpendMinor: safeMinor,
      safeToSpendPerDayMinor: Math.floor(safeMinor / daysRemaining),
      budgets, goals, subscriptionMonthlyMinor,
    };
  }

  function analyticsSemester(user, query) {
    const months = Math.min(12, Math.max(1, Number(query.get('months')) || 4));
    const overview = analyticsOverview(user);
    const monthlyIncomeMinor = Number(query.get('monthlyIncomeMinor'))
      || overview.totals.incomeMinor
      || Math.round(overview.monthlyCashflow.slice(-3).reduce((s, m) => s + m.incomeMinor, 0) / 3);
    const tuitionMinor = Number(query.get('tuitionMinor')) || 0;
    const budgetMonthlyMinor = overview.budgets.reduce((s, b) => s + b.effectiveMinor, 0);
    const projectedIncomeMinor = monthlyIncomeMinor * months;
    const projectedExpensesMinor = (budgetMonthlyMinor + overview.subscriptionMonthlyMinor) * months + tuitionMinor;
    const input = {
      months, monthlyIncomeMinor, tuitionMinor,
      balanceMinor: overview.totalBalanceMinor,
      budgetMonthlyMinor, subscriptionMonthlyMinor: overview.subscriptionMonthlyMinor,
      goals: overview.goals,
    };
    const endDate = new Date();
    endDate.setMonth(endDate.getMonth() + months);
    const plan = tryCore(semesterCore.semesterPlan, {
      lumpMinor: Math.max(0, overview.totalBalanceMinor + projectedIncomeMinor - tuitionMinor),
      startDate: todayIso(),
      endDate: endDate.toISOString().slice(0, 10),
      fixedMonthlyMinor: budgetMonthlyMinor + overview.subscriptionMonthlyMinor,
    });
    const replan = tryCore(semesterCore.replan, {
      remainingMinor: Math.max(0, overview.totalBalanceMinor),
      today: todayIso(), endDate: endDate.toISOString().slice(0, 10),
    });
    return {
      ...input,
      projectedIncomeMinor,
      projectedExpensesMinor,
      projectedSavingsMinor: projectedIncomeMinor - projectedExpensesMinor,
      projectedEndBalanceMinor: overview.totalBalanceMinor + projectedIncomeMinor - projectedExpensesMinor,
      goalsRemainingMinor: overview.goals.reduce((s, g) => s + g.remainingMinor, 0),
      plan: plan.ok && plan.value && typeof plan.value === 'object' ? plan.value : null,
      replan: replan.ok && replan.value && typeof replan.value === 'object' ? replan.value : null,
    };
  }

  // ---- notifications ------------------------------------------------------
  function generateNotifications(user) {
    const insert = db.prepare(`INSERT OR IGNORE INTO notifications
      (id, user_id, type, title, message, dedupe_key, read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)`);
    const month = todayIso().slice(0, 7);
    for (const b of budgetStatus(user, month)) {
      if (b.percentUsed >= 80) {
        const level = b.percentUsed >= 100 ? 'over' : '80';
        insert.run(randomUUID(), user.id, 'budget',
          `Budget ${b.categoryName || b.name || ''} at ${b.percentUsed}%`.trim(),
          `Spent ${b.spentMinor} of ${b.effectiveMinor} minor units this month.`,
          `budget:${b.id}:${month}:${level}`, nowIso());
      }
    }
    const subs = db.prepare('SELECT * FROM subscriptions WHERE user_id = ? AND active = 1').all(user.id);
    for (const s of subs) {
      if (!s.next_due) continue;
      const days = Math.round((new Date(`${s.next_due}T00:00:00Z`) - new Date(`${todayIso()}T00:00:00Z`)) / 86400000);
      if (days <= 3) {
        insert.run(randomUUID(), user.id, 'subscription',
          `${s.name} due ${days < 0 ? `${-days} day(s) ago` : days === 0 ? 'today' : `in ${days} day(s)`}`,
          `Amount ${s.amount_minor} minor units, due ${s.next_due}.`,
          `sub:${s.id}:${s.next_due}`, nowIso());
      }
    }
    const goals = db.prepare('SELECT * FROM goals WHERE user_id = ?').all(user.id);
    for (const g of goals) {
      const pct = g.target_minor ? (g.saved_minor / g.target_minor) * 100 : 0;
      for (const milestone of [100, 75, 50]) {
        if (pct >= milestone) {
          insert.run(randomUUID(), user.id, 'goal',
            `Goal "${g.name}" reached ${milestone}%`,
            `Saved ${g.saved_minor} of ${g.target_minor} minor units.`,
            `goal:${g.id}:${milestone}`, nowIso());
          break;
        }
      }
    }
  }

  // ---- import / export / backup -------------------------------------------
  function txHash(t) {
    // Matches core/csv.js makeRow: sha256(date|description|signedMinor).
    const signed = t.type === 'expense' ? -t.amount_minor : t.amount_minor;
    return createHashHex(`${t.date}|${t.note || ''}|${signed}`);
  }

  function importCsv(user, body) {
    const text = typeof body === 'string' ? body : (body.csv ?? body.text ?? body.content ?? '');
    if (!text || typeof text !== 'string') throw bad('csv text is required');
    let template = String(body.template || 'generic').toLowerCase();
    if (template === 'nagad') template = 'bkash';
    if (!['generic', 'bkash', 'bank'].includes(template)) throw bad(`unknown import template: ${template}`);
    let rows;
    try {
      rows = csvCore.importTransactions(text, { template });
    } catch (err) {
      throw bad(`could not parse CSV: ${err.message}`);
    }
    let walletId = body.walletId || body.wallet_id || null;
    if (walletId) checkFk('wallets', walletId, user.id, 'wallet');
    if (!walletId) {
      walletId = db.prepare('SELECT id FROM wallets WHERE user_id = ? ORDER BY created_at, rowid LIMIT 1')
        .get(user.id)?.id || null;
    }
    if (!walletId) {
      walletId = randomUUID();
      db.prepare(`INSERT INTO wallets (id, user_id, name, type, currency, opening_balance_minor, color, icon, archived, created_at, updated_at)
        VALUES (?, ?, 'Cash', 'cash', 'BDT', 0, '#16a34a', 'banknote', 0, ?, ?)`)
        .run(walletId, user.id, nowIso(), nowIso());
    }
    const existing = db.prepare('SELECT * FROM transactions WHERE user_id = ?').all(user.id);
    const existingHashes = existing.map(txHash);
    const deduped = tryCore(csvCore.dedupeTransactions, existingHashes, rows);
    const fresh = deduped.ok && Array.isArray(deduped.value?.fresh) ? deduped.value.fresh : rows;
    const duplicates = deduped.ok && Array.isArray(deduped.value?.duplicates)
      ? deduped.value.duplicates.length : rows.length - fresh.length;

    let imported = 0;
    const errors = [];
    for (const row of fresh) {
      try {
        const type = row.type === 'income' ? 'income' : 'expense';
        const categoryId = resolveCategory(user, { category: row.category || 'Other' }, type);
        insertRow('transactions', {
          id: randomUUID(), user_id: user.id, wallet_id: walletId, to_wallet_id: null,
          category_id: categoryId, type, amount_minor: Math.abs(Math.round(row.amountMinor)),
          currency: 'BDT', note: cleanString(row.description || 'Imported transaction'),
          payee: '', date: row.date, tags: 'imported',
          created_at: nowIso(), updated_at: nowIso(),
        });
        imported++;
      } catch (err) { errors.push(err.message); }
    }
    audit(db, user.id, 'import.csv', 'transaction', '', { imported, duplicates, template });
    return { imported, count: imported, duplicates, skipped: duplicates + errors.length, errors, template };
  }

  function exportCsv(user) {
    const rows = userTransactions(user).map((t) => ({
      date: t.date, description: t.note || '', amount: (t.type === 'expense' ? -t.amount_minor : t.amount_minor) / 100,
      amountMinor: t.amount_minor, type: t.type,
      category: t.category_name || '', wallet: t.wallet_name || '', payee: t.payee || '',
    }));
    const headers = ['date', 'description', 'amount', 'type', 'category', 'wallet', 'payee'];
    const r = tryCore(csvCore.toCsv, rows, headers);
    if (r.ok && typeof r.value === 'string') return r.value;
    const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    return [headers.join(','), ...rows.map((row) => headers.map((h) => esc(row[h])).join(','))].join('\n') + '\n';
  }

  function backupData(user) {
    const table = (name) => db.prepare(`SELECT * FROM ${name} WHERE user_id = ? ORDER BY created_at, rowid`).all(user.id);
    const groups = table('groups').map((g) => ({
      ...g,
      members: db.prepare('SELECT * FROM group_members WHERE group_id = ?').all(g.id),
      expenses: db.prepare('SELECT * FROM group_expenses WHERE group_id = ?').all(g.id).map((e) => ({
        ...e, shares: db.prepare('SELECT * FROM expense_shares WHERE expense_id = ?').all(e.id),
      })),
    }));
    return {
      app: 'SemesterLedger', version: VERSION, exportedAt: nowIso(),
      user: { email: user.email, name: user.name },
      wallets: table('wallets'), categories: table('categories'),
      transactions: table('transactions'), budgets: table('budgets'),
      goals: table('goals'), subscriptions: table('subscriptions'),
      rules: table('rules'), groups,
    };
  }

  function importBackup(user, body) {
    const data = body.backup || body;
    if (!data || typeof data !== 'object') throw bad('backup object is required');
    const counts = {};
    const idMap = new Map();
    const remap = (oldId) => {
      if (!oldId) return null;
      if (!idMap.has(oldId)) idMap.set(oldId, randomUUID());
      return idMap.get(oldId);
    };
    const asArray = (v) => (Array.isArray(v) ? v : (v?.items || []));
    const insert = (tableName, columns) => {
      const keys = Object.keys(columns).filter((k) => columns[k] !== undefined);
      db.prepare(`INSERT INTO ${tableName} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
        .run(...keys.map((k) => columns[k]));
      counts[tableName] = (counts[tableName] || 0) + 1;
    };
    // Categories: reuse existing by name+type.
    for (const c of asArray(data.categories)) {
      const existing = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ? AND type = ?')
        .get(user.id, c.name, c.type || 'expense');
      if (existing) { idMap.set(c.id, existing.id); continue; }
      insert('categories', {
        id: remap(c.id), user_id: user.id, name: c.name, type: c.type || 'expense',
        color: c.color || '#64748b', icon: c.icon || 'tag', created_at: c.created_at || nowIso(),
      });
    }
    for (const w of asArray(data.wallets)) {
      insert('wallets', {
        id: remap(w.id), user_id: user.id, name: w.name, type: normalizeWalletType(w.type),
        currency: w.currency || 'BDT',
        opening_balance_minor: w.opening_balance_minor ?? w.openingBalanceMinor ?? 0,
        color: w.color || '#D9345E', icon: w.icon || 'wallet', archived: w.archived ? 1 : 0,
        created_at: w.created_at || nowIso(), updated_at: nowIso(),
      });
    }
    for (const t of asArray(data.transactions)) {
      if (!idMap.has(t.wallet_id)) continue;
      insert('transactions', {
        id: remap(t.id), user_id: user.id, wallet_id: idMap.get(t.wallet_id),
        to_wallet_id: t.to_wallet_id ? idMap.get(t.to_wallet_id) || null : null,
        category_id: t.category_id ? idMap.get(t.category_id) || null : null,
        type: t.type, amount_minor: t.amount_minor ?? t.amountMinor,
        currency: t.currency || 'BDT', note: t.note || t.description || '',
        payee: t.payee || '', date: t.date, tags: t.tags || '',
        created_at: t.created_at || nowIso(), updated_at: nowIso(),
      });
    }
    for (const b of asArray(data.budgets)) {
      insert('budgets', {
        id: remap(b.id), user_id: user.id,
        category_id: b.category_id ? idMap.get(b.category_id) || null : null,
        name: b.name || '', amount_minor: b.amount_minor ?? b.amountMinor ?? b.limitMinor,
        period: b.period || 'monthly', month: b.month || '', rollover: b.rollover ? 1 : 0,
        created_at: b.created_at || nowIso(), updated_at: nowIso(),
      });
    }
    for (const g of asArray(data.goals)) {
      insert('goals', {
        id: remap(g.id), user_id: user.id, name: g.name,
        target_minor: g.target_minor ?? g.targetMinor, saved_minor: g.saved_minor ?? g.savedMinor ?? 0,
        deadline: g.deadline || '', color: g.color || '#16a34a', icon: g.icon || 'target',
        created_at: g.created_at || nowIso(), updated_at: nowIso(),
      });
    }
    for (const s of asArray(data.subscriptions)) {
      insert('subscriptions', {
        id: remap(s.id), user_id: user.id, name: s.name,
        amount_minor: s.amount_minor ?? s.amountMinor, currency: s.currency || 'BDT',
        cycle: s.cycle || 'monthly', next_due: s.next_due || s.nextDue || s.nextBillingDate || '',
        category_id: s.category_id ? idMap.get(s.category_id) || null : null,
        wallet_id: s.wallet_id ? idMap.get(s.wallet_id) || null : null,
        active: s.active === 0 ? 0 : 1, created_at: s.created_at || nowIso(), updated_at: nowIso(),
      });
    }
    for (const r of asArray(data.rules)) {
      insert('rules', {
        id: remap(r.id), user_id: user.id, name: r.name || '',
        match_field: r.match_field || 'note', match_type: r.match_type || 'contains',
        pattern: r.pattern || '', category_id: r.category_id ? idMap.get(r.category_id) || null : null,
        category_name: r.category_name || '', priority: r.priority || 0,
        active: r.active === 0 ? 0 : 1, created_at: r.created_at || nowIso(), updated_at: nowIso(),
      });
    }
    for (const g of asArray(data.groups)) {
      const groupId = remap(g.id);
      insert('groups', {
        id: groupId, user_id: user.id, name: g.name, description: g.description || '',
        currency: g.currency || 'BDT', created_at: g.created_at || nowIso(), updated_at: nowIso(),
      });
      for (const m of asArray(g.members)) {
        insert('group_members', {
          id: remap(m.id), group_id: groupId, user_id: null,
          name: m.name, email: m.email || '', created_at: m.created_at || nowIso(),
        });
      }
      for (const e of asArray(g.expenses)) {
        const expenseId = remap(e.id);
        insert('group_expenses', {
          id: expenseId, group_id: groupId,
          paid_by_member_id: idMap.get(e.paid_by_member_id),
          description: e.description || '', amount_minor: e.amount_minor ?? e.amountMinor,
          date: e.date || todayIso(), split_type: e.split_type || 'equal',
          created_at: e.created_at || nowIso(),
        });
        for (const s of asArray(e.shares)) {
          insert('expense_shares', {
            id: remap(s.id), expense_id: expenseId, member_id: idMap.get(s.member_id),
            amount_minor: s.amount_minor ?? s.amountMinor ?? 0, percent: s.percent ?? null,
          });
        }
      }
    }
    audit(db, user.id, 'import.backup', 'user', user.id, counts);
    return { ok: true, imported: counts };
  }

  // ---- routing --------------------------------------------------------------
  const dummyHash = hashPassword('not-a-real-password');
  const listResponse = (name, items) => ({ [name]: items, items, total: items.length });
  const oneResponse = (name, obj) => ({ ...obj, [name]: obj });

  function sessionCookie(token) {
    return `session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${7 * 24 * 3600}; SameSite=Lax`;
  }

  async function handleApi(req, res, url) {
    const method = req.method;
    const seg = url.pathname.split('/').filter(Boolean).slice(1); // after /api
    const query = url.searchParams;
    const body = ['POST', 'PUT', 'PATCH'].includes(method)
      ? ((req.headers['content-type'] || '').includes('text/csv')
        ? { csv: await readBody(req), template: query.get('template') || 'generic' }
        : await readJson(req))
      : {};

    // Public routes.
    if (seg.join('/') === 'health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'SemesterLedger', version: VERSION, time: nowIso() });
    }
    if (seg.join('/') === 'auth/register' && method === 'POST') {
      const email = cleanString(body.email, 200).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const name = cleanString(body.name, 120) || email.split('@')[0];
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('a valid email is required');
      if (password.length < 6) throw bad('password must be at least 6 characters');
      if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
        throw new HttpError(409, 'email already registered');
      }
      const isFirst = Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n) === 0;
      const userId = randomUUID();
      db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(userId, email, name, hashPassword(password), isFirst ? 'admin' : 'user', nowIso());
      seedDefaultCategories(db, userId);
      audit(db, userId, 'auth.register', 'user', userId);
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      const { token, expiresAt } = createSession(db, userId);
      return sendJson(res, 201, { user: publicUser(user), token, expiresAt },
        { 'set-cookie': sessionCookie(token) });
    }
    if (seg.join('/') === 'auth/login' && method === 'POST') {
      const email = cleanString(body.email, 200).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const ok = verifyPassword(password, user ? user.password_hash : dummyHash);
      if (!user || !ok) throw new HttpError(401, 'invalid email or password');
      audit(db, user.id, 'auth.login', 'user', user.id);
      const { token, expiresAt } = createSession(db, user.id);
      return sendJson(res, 200, { user: publicUser(user), token, expiresAt },
        { 'set-cookie': sessionCookie(token) });
    }

    const user = requireAuth(db, req);
    if (!user) throw new HttpError(401, 'authentication required');

    if (seg.join('/') === 'auth/logout' && method === 'POST') {
      destroySession(db, tokenFromRequest(req));
      audit(db, user.id, 'auth.logout', 'user', user.id);
      return sendJson(res, 200, { ok: true },
        { 'set-cookie': 'session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' });
    }
    if (seg.join('/') === 'me' && method === 'GET') {
      return sendJson(res, 200, { user: publicUser(user), ...publicUser(user) });
    }

    // Admin.
    if (seg[0] === 'admin') {
      if (user.role !== 'admin') throw new HttpError(403, 'admin only');
      if (seg[1] === 'stats' && method === 'GET') {
        const count = (t) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
        const stats = {
          users: count('users'), wallets: count('wallets'),
          transactions: count('transactions'), budgets: count('budgets'),
          goals: count('goals'), subscriptions: count('subscriptions'),
          groups: count('groups'), sessions: count('sessions'),
          auditLogEntries: count('audit_log'),
          totalVolumeMinor: Number(db.prepare(
            'SELECT COALESCE(SUM(amount_minor),0) AS n FROM transactions').get().n),
        };
        return sendJson(res, 200, { stats, ...stats });
      }
      if (seg[1] === 'users' && method === 'GET') {
        const users = db.prepare('SELECT id, email, name, role, created_at FROM users ORDER BY created_at')
          .all().map(publicUser);
        return sendJson(res, 200, listResponse('users', users));
      }
      throw notFound('admin route');
    }

    // Simple CRUD resources.
    const crudRoutes = {
      wallets: [walletsCrud, 'wallet'],
      categories: [categoriesCrud, 'category'],
      budgets: [budgetsCrud, 'budget'],
      goals: [goalsCrud, 'goal'],
      subscriptions: [subscriptionsCrud, 'subscription'],
      rules: [rulesCrud, 'rule'],
    };
    if (seg[0] === 'budgets' && seg[1] === 'status' && method === 'GET') {
      const items = budgetStatus(user, query.get('month') || todayIso().slice(0, 7));
      return sendJson(res, 200, { budgets: items, status: items, items, total: items.length });
    }
    if (seg[0] === 'goals' && seg[1] && seg[2] === 'contribute' && method === 'POST') {
      const goal = getOwned('goals', seg[1], user.id, 'goal');
      const amount = parseAmountMinor(body);
      updateRow('goals', goal.id, { saved_minor: goal.saved_minor + amount, updated_at: nowIso() });
      audit(db, user.id, 'goal.contribute', 'goal', goal.id, { amountMinor: amount });
      return sendJson(res, 200, oneResponse('goal', goalsCrud.get(user, goal.id)));
    }
    if (crudRoutes[seg[0]] && seg.length <= 2) {
      const [crudObj, singular] = crudRoutes[seg[0]];
      if (method === 'GET' && seg.length === 1) {
        return sendJson(res, 200, listResponse(seg[0], crudObj.list(user)));
      }
      if (method === 'POST' && seg.length === 1) {
        return sendJson(res, 201, oneResponse(singular, crudObj.create(user, body)));
      }
      if (method === 'GET' && seg.length === 2) {
        return sendJson(res, 200, oneResponse(singular, crudObj.get(user, seg[1])));
      }
      if ((method === 'PUT' || method === 'PATCH') && seg.length === 2) {
        return sendJson(res, 200, oneResponse(singular, crudObj.update(user, seg[1], body)));
      }
      if (method === 'DELETE' && seg.length === 2) {
        return sendJson(res, 200, crudObj.remove(user, seg[1]));
      }
      throw new HttpError(405, 'method not allowed');
    }

    // Transactions + transfers.
    if (seg[0] === 'transactions' && seg.length <= 2) {
      if (method === 'GET' && seg.length === 1) {
        const where = ['t.user_id = ?'];
        const params = [user.id];
        const q = query.get('q');
        if (q) { where.push('(t.note LIKE ? OR t.payee LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
        const category = query.get('category') || query.get('categoryId');
        if (category) { where.push('(t.category_id = ? OR c.name = ?)'); params.push(category, category); }
        if (query.get('type')) { where.push('t.type = ?'); params.push(query.get('type')); }
        if (query.get('walletId') || query.get('wallet')) {
          where.push('(t.wallet_id = ? OR t.to_wallet_id = ?)');
          params.push(query.get('walletId') || query.get('wallet'), query.get('walletId') || query.get('wallet'));
        }
        if (query.get('from')) { where.push('t.date >= ?'); params.push(query.get('from')); }
        if (query.get('to')) { where.push('t.date <= ?'); params.push(query.get('to')); }
        const whereSql = where.join(' AND ');
        const total = Number(db.prepare(
          `SELECT COUNT(*) AS n FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE ${whereSql}`,
        ).get(...params).n);
        const limit = Math.min(200, Math.max(1, Number(query.get('limit')) || 50));
        const page = Math.max(1, Number(query.get('page')) || 1);
        const offset = query.get('offset') != null
          ? Math.max(0, Number(query.get('offset')) || 0) : (page - 1) * limit;
        const items = db.prepare(
          `${TX_SELECT} WHERE ${whereSql} ORDER BY t.date DESC, t.created_at DESC LIMIT ? OFFSET ?`,
        ).all(...params, limit, offset).map(serializeTx);
        return sendJson(res, 200, {
          transactions: items, items, total, page, limit,
          pages: Math.max(1, Math.ceil(total / limit)),
        });
      }
      if (method === 'POST' && seg.length === 1) {
        const columns = buildTransaction(user, body);
        const row = insertRow('transactions', {
          id: randomUUID(), user_id: user.id, ...columns,
          created_at: nowIso(), updated_at: nowIso(),
        });
        audit(db, user.id, 'create', 'transaction', row.id);
        return sendJson(res, 201, oneResponse('transaction', getTransaction(user, row.id)));
      }
      if (method === 'GET' && seg.length === 2) {
        return sendJson(res, 200, oneResponse('transaction', getTransaction(user, seg[1])));
      }
      if ((method === 'PUT' || method === 'PATCH') && seg.length === 2) {
        const existing = getOwned('transactions', seg[1], user.id, 'transaction');
        const columns = buildTransaction(user, body, existing);
        updateRow('transactions', seg[1], { ...columns, updated_at: nowIso() });
        audit(db, user.id, 'update', 'transaction', seg[1]);
        return sendJson(res, 200, oneResponse('transaction', getTransaction(user, seg[1])));
      }
      if (method === 'DELETE' && seg.length === 2) {
        getOwned('transactions', seg[1], user.id, 'transaction');
        db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(seg[1], user.id);
        audit(db, user.id, 'delete', 'transaction', seg[1]);
        return sendJson(res, 200, { ok: true, deleted: seg[1] });
      }
      throw new HttpError(405, 'method not allowed');
    }
    if (seg.join('/') === 'transfers' && method === 'POST') {
      const columns = buildTransaction(user, {
        ...body, type: 'transfer',
        walletId: body.fromWalletId || body.walletId || body.from_wallet_id,
        toWalletId: body.toWalletId || body.to_wallet_id,
      });
      const row = insertRow('transactions', {
        id: randomUUID(), user_id: user.id, ...columns,
        created_at: nowIso(), updated_at: nowIso(),
      });
      audit(db, user.id, 'create', 'transfer', row.id);
      return sendJson(res, 201, oneResponse('transaction', getTransaction(user, row.id)));
    }

    // Groups.
    if (seg[0] === 'groups') {
      if (method === 'GET' && seg.length === 1) {
        const groups = db.prepare('SELECT * FROM groups WHERE user_id = ? ORDER BY created_at, rowid')
          .all(user.id).map((g) => getGroup(user, g.id));
        return sendJson(res, 200, listResponse('groups', groups));
      }
      if (method === 'POST' && seg.length === 1) {
        const name = cleanString(body.name, 160);
        if (!name) throw bad('name is required');
        const groupId = randomUUID();
        insertRow('groups', {
          id: groupId, user_id: user.id, name,
          description: cleanString(body.description || ''),
          currency: (cleanString(body.currency || 'BDT', 10) || 'BDT').toUpperCase(),
          created_at: nowIso(), updated_at: nowIso(),
        });
        const addMember = (memberName, email, memberUserId) => insertRow('group_members', {
          id: randomUUID(), group_id: groupId, user_id: memberUserId || null,
          name: memberName, email: email || '', created_at: nowIso(),
        });
        addMember(user.name || user.email, user.email, user.id);
        for (const m of Array.isArray(body.members) ? body.members : []) {
          const memberName = cleanString(typeof m === 'string' ? m : m.name, 120);
          if (memberName && memberName !== (user.name || user.email)) {
            addMember(memberName, typeof m === 'object' ? cleanString(m.email, 200) : '', null);
          }
        }
        audit(db, user.id, 'create', 'group', groupId);
        return sendJson(res, 201, oneResponse('group', getGroup(user, groupId)));
      }
      const groupId = seg[1];
      if (!groupId) throw notFound('group');
      if (method === 'GET' && seg.length === 2) {
        return sendJson(res, 200, oneResponse('group', getGroup(user, groupId)));
      }
      if ((method === 'PUT' || method === 'PATCH') && seg.length === 2) {
        getOwned('groups', groupId, user.id, 'group');
        updateRow('groups', groupId, {
          ...(body.name ? { name: cleanString(body.name, 160) } : {}),
          ...(body.description !== undefined ? { description: cleanString(body.description) } : {}),
          updated_at: nowIso(),
        });
        audit(db, user.id, 'update', 'group', groupId);
        return sendJson(res, 200, oneResponse('group', getGroup(user, groupId)));
      }
      if (method === 'DELETE' && seg.length === 2) {
        getOwned('groups', groupId, user.id, 'group');
        db.prepare('DELETE FROM groups WHERE id = ? AND user_id = ?').run(groupId, user.id);
        audit(db, user.id, 'delete', 'group', groupId);
        return sendJson(res, 200, { ok: true, deleted: groupId });
      }
      if (method === 'POST' && seg[2] === 'members') {
        getOwned('groups', groupId, user.id, 'group');
        const name = cleanString(body.name, 120);
        if (!name) throw bad('name is required');
        const member = insertRow('group_members', {
          id: randomUUID(), group_id: groupId, user_id: null, name,
          email: cleanString(body.email, 200), created_at: nowIso(),
        });
        audit(db, user.id, 'create', 'group_member', member.id);
        return sendJson(res, 201, oneResponse('member', camel(member)));
      }
      if (method === 'DELETE' && seg[2] === 'members' && seg[3]) {
        getOwned('groups', groupId, user.id, 'group');
        const info = db.prepare('DELETE FROM group_members WHERE id = ? AND group_id = ?').run(seg[3], groupId);
        if (!Number(info.changes)) throw notFound('member');
        audit(db, user.id, 'delete', 'group_member', seg[3]);
        return sendJson(res, 200, { ok: true, deleted: seg[3] });
      }
      if (method === 'GET' && seg[2] === 'balances') {
        return sendJson(res, 200, groupBalances(user, groupId));
      }
      if (method === 'POST' && seg[2] === 'expenses') {
        const group = getGroup(user, groupId);
        const memberIds = new Set(group.members.map((m) => m.id));
        const resolveMember = (ref) => {
          if (!ref) return null;
          if (memberIds.has(ref)) return ref;
          return group.members.find((m) => m.name === ref || m.email === ref)?.id || null;
        };
        const paidBy = resolveMember(body.paidByMemberId || body.paidBy || body.paid_by_member_id);
        if (!paidBy) throw bad('paidByMemberId must be a group member');
        const amount = parseAmountMinor(body);
        const splitType = String(body.splitType || body.split_type || 'equal').toLowerCase();
        const requested = Array.isArray(body.shares) ? body.shares.map((s) => ({
          ...s, memberId: resolveMember(s.memberId || s.member_id || s.member || s.name),
        })) : null;
        if (requested && requested.some((s) => !s.memberId)) throw bad('every share must be a group member');
        const equalMembers = requested?.length
          ? [...new Set(requested.map((s) => s.memberId))]
          : (Array.isArray(body.memberIds) && body.memberIds.length
            ? body.memberIds.map(resolveMember) : [...memberIds]);
        if (equalMembers.some((id) => !id)) throw bad('every memberId must be a group member');
        const shares = computeShares(amount, splitType, equalMembers, requested);
        const date = cleanString(body.date || todayIso(), 10);
        if (!isDateString(date)) throw bad('date must be YYYY-MM-DD');
        const expenseId = randomUUID();
        insertRow('group_expenses', {
          id: expenseId, group_id: groupId, paid_by_member_id: paidBy,
          description: cleanString(body.description || body.note || ''),
          amount_minor: amount, date, split_type: splitType, created_at: nowIso(),
        });
        for (const share of shares) {
          insertRow('expense_shares', {
            id: randomUUID(), expense_id: expenseId, member_id: share.memberId,
            amount_minor: share.amountMinor, percent: share.percent ?? null,
          });
        }
        audit(db, user.id, 'create', 'group_expense', expenseId);
        const expense = getGroup(user, groupId).expenses.find((e) => e.id === expenseId);
        return sendJson(res, 201, {
          ...expense, expense, balances: groupBalances(user, groupId),
        });
      }
      if (method === 'POST' && seg[2] === 'settle') {
        const group = getGroup(user, groupId);
        const resolveMember = (ref) => group.members.find(
          (m) => m.id === ref || m.name === ref || m.email === ref)?.id || null;
        const from = resolveMember(body.fromMemberId || body.from || body.payerId);
        const to = resolveMember(body.toMemberId || body.to || body.payeeId);
        if (!from || !to || from === to) throw bad('fromMemberId and toMemberId must be different group members');
        const amount = parseAmountMinor(body);
        const expenseId = randomUUID();
        insertRow('group_expenses', {
          id: expenseId, group_id: groupId, paid_by_member_id: from,
          description: cleanString(body.description || 'Settlement'),
          amount_minor: amount, date: isDateString(body.date) ? body.date : todayIso(),
          split_type: 'settlement', created_at: nowIso(),
        });
        insertRow('expense_shares', {
          id: randomUUID(), expense_id: expenseId, member_id: to,
          amount_minor: amount, percent: null,
        });
        audit(db, user.id, 'group.settle', 'group', groupId, { from, to, amountMinor: amount });
        return sendJson(res, 201, {
          ok: true, settlement: { id: expenseId, fromMemberId: from, toMemberId: to, amountMinor: amount },
          balances: groupBalances(user, groupId),
        });
      }
      throw notFound('group route');
    }

    // Analytics.
    if (seg.join('/') === 'analytics/overview' && method === 'GET') {
      return sendJson(res, 200, analyticsOverview(user));
    }
    if (seg.join('/') === 'analytics/semester' && method === 'GET') {
      return sendJson(res, 200, analyticsSemester(user, query));
    }

    // Import / export.
    if (seg.join('/') === 'import' && method === 'POST') {
      return sendJson(res, 200, importCsv(user, body));
    }
    if (seg.join('/') === 'import/backup' && method === 'POST') {
      return sendJson(res, 200, importBackup(user, body));
    }
    if (seg.join('/') === 'export/transactions.csv' && method === 'GET') {
      audit(db, user.id, 'export.csv', 'transaction', '');
      const csv = exportCsv(user);
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="transactions.csv"',
        'content-length': Buffer.byteLength(csv),
      });
      return res.end(csv);
    }
    if (seg.join('/') === 'export/backup.json' && method === 'GET') {
      audit(db, user.id, 'export.backup', 'user', user.id);
      const json = JSON.stringify(backupData(user), null, 2);
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': 'attachment; filename="semesterledger-backup.json"',
        'content-length': Buffer.byteLength(json),
      });
      return res.end(json);
    }

    // Notifications.
    if (seg[0] === 'notifications') {
      if (method === 'GET' && seg.length === 1) {
        generateNotifications(user);
        const items = db.prepare(
          'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100',
        ).all(user.id).map((n) => ({ ...camel(n), read: Boolean(n.read), body: n.message }));
        return sendJson(res, 200, {
          notifications: items, items, total: items.length,
          unread: items.filter((n) => !n.read).length,
        });
      }
      if (method === 'POST' && seg[1] === 'read') {
        db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(user.id);
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'POST' && seg[1] && seg[2] === 'read') {
        const info = db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?')
          .run(seg[1], user.id);
        if (!Number(info.changes)) throw notFound('notification');
        return sendJson(res, 200, { ok: true });
      }
      throw notFound('notification route');
    }

    if (seg.join('/') === 'audit' && method === 'GET') {
      const items = db.prepare(
        'SELECT * FROM audit_log WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100',
      ).all(user.id).map(camel);
      return sendJson(res, 200, listResponse('auditLog', items));
    }

    throw notFound('route');
  }

  const server = createServer(async (req, res) => {
    setSecurityHeaders(res);
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStatic(res, url.pathname, publicDir);
      } else {
        throw notFound('route');
      }
    } catch (err) {
      if (res.headersSent) { res.end(); return; }
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) console.error(err);
      sendJson(res, status, { error: status >= 500 ? 'internal server error' : err.message });
    }
  });

  let dbClosed = false;
  const originalClose = server.close.bind(server);
  server.close = (callback) => {
    if (!dbClosed) {
      dbClosed = true;
      try { db.close(); } catch { /* already closed */ }
    }
    if (server.listening) return originalClose(callback);
    if (callback) process.nextTick(callback);
    return server;
  };
  server.db = db;
  server.server = server;
  server.closeApp = server.close;
  return server;
}
function createHashHex(text) {
  return createHash('sha256').update(text).digest('hex');
}

export { seedDemo };
