// CSV parsing/generation and statement import (generic, bKash, bank).
// Amounts are integer minor units. Zero dependencies; node:crypto only.

import { createHash } from 'node:crypto';
import { parseMoney } from './money.js';

/**
 * Parse CSV text into an array of objects keyed by the header row.
 * Handles quoted fields, embedded commas/newlines, escaped quotes (""),
 * CRLF line endings and a leading BOM. Blank lines are skipped.
 */
export function parseCsv(text) {
  if (typeof text !== 'string') throw new TypeError('parseCsv expects a string');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');

  const endField = () => { row.push(field); field = ''; };
  const endRow = () => { endField(); rows.push(row); row = []; };

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\n') {
      endRow();
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (inQuotes) throw new SyntaxError('Unterminated quoted field in CSV');
  if (field !== '' || row.length > 0) endRow();

  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmpty.length === 0) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((header, i) => { obj[header] = (cells[i] ?? '').trim(); });
    return obj;
  });
}

function escapeCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Serialise rows (objects or arrays) to CSV text with a header row.
 * Fields containing commas, quotes or newlines are quoted.
 */
export function toCsv(rows, headers) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw new TypeError('headers must be a non-empty array');
  }
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows || []) {
    const cells = Array.isArray(row) ? row : headers.map((h) => row[h]);
    lines.push(cells.map(escapeCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Normalise common statement date formats to ISO YYYY-MM-DD, or null. */
function normalizeDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  // Day-first numeric dates (Bangladesh convention): 16/12/2026, 16-12-26.
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{4})/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) {
    const month = String(MONTHS[m[2].slice(0, 3).toLowerCase()]).padStart(2, '0');
    return `${m[3]}-${month}-${m[1].padStart(2, '0')}`;
  }
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    const month = String(MONTHS[m[1].slice(0, 3).toLowerCase()]).padStart(2, '0');
    return `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
  }
  return null;
}

/** Case-insensitive column lookup over a parsed row. */
function pick(row, names) {
  const keys = Object.keys(row);
  for (const name of names) {
    const key = keys.find((k) => k.trim().toLowerCase() === name.toLowerCase());
    if (key && row[key] !== '') return row[key];
  }
  return '';
}

function tryParseMoney(value) {
  if (value == null || String(value).trim() === '' || String(value).trim() === '-') return null;
  try {
    return parseMoney(String(value).trim());
  } catch {
    return null;
  }
}

function makeRow({ date, description, signedMinor, category }) {
  const type = signedMinor < 0 ? 'expense' : 'income';
  const amountMinor = Math.abs(signedMinor);
  const hash = createHash('sha256')
    .update(`${date}|${description}|${signedMinor}`)
    .digest('hex');
  return { date, description, amountMinor, type, category: category || 'Other', hash };
}

const BKASH_INCOME = /(cash\s*in|received|add\s*money|deposit|salary|remittance)/i;

function importGeneric(rows) {
  const out = [];
  for (const row of rows) {
    const date = normalizeDate(pick(row, ['date']));
    const amount = tryParseMoney(pick(row, ['amount', 'amountMinor', 'value']));
    if (!date || amount == null || amount === 0) continue;
    const declaredType = pick(row, ['type']).toLowerCase();
    const signed = declaredType === 'expense' ? -Math.abs(amount)
      : declaredType === 'income' ? Math.abs(amount)
        : amount;
    out.push(makeRow({
      date,
      description: pick(row, ['description', 'details', 'note', 'merchant']) || 'Imported transaction',
      signedMinor: signed,
      category: pick(row, ['category']) || undefined,
    }));
  }
  return out;
}

function importBkash(rows) {
  const out = [];
  for (const row of rows) {
    const date = normalizeDate(pick(row, ['Date', 'Transaction Date', 'date']));
    const amount = tryParseMoney(pick(row, ['Amount', 'amount', 'Transaction Amount']));
    if (!date || amount == null || amount === 0) continue;
    const txType = pick(row, ['Transaction Type', 'Type', 'type']);
    const reference = pick(row, ['Reference', 'Details', 'Description', 'Counterparty', 'Receiver', 'Sender']);
    const isIncome = BKASH_INCOME.test(txType);
    const signed = isIncome ? Math.abs(amount) : -Math.abs(amount);
    const category = /recharge/i.test(txType) ? 'Mobile Recharge'
      : isIncome ? 'Income'
        : 'Other';
    const description = reference
      ? `${txType || 'bKash'} - ${reference}`
      : (txType || 'bKash transaction');
    out.push(makeRow({ date, description, signedMinor: signed, category }));
  }
  return out;
}

function importBank(rows) {
  const out = [];
  for (const row of rows) {
    const date = normalizeDate(pick(row, ['Date', 'Transaction Date', 'Value Date', 'date']));
    if (!date) continue;
    const debit = tryParseMoney(pick(row, ['Debit', 'Withdrawal', 'Debit Amount']));
    const credit = tryParseMoney(pick(row, ['Credit', 'Deposit', 'Credit Amount']));
    let signed = null;
    if (credit) signed = Math.abs(credit);
    else if (debit) signed = -Math.abs(debit);
    else {
      const amount = tryParseMoney(pick(row, ['Amount', 'amount']));
      if (amount) signed = amount;
    }
    if (!signed) continue;
    out.push(makeRow({
      date,
      description: pick(row, ['Description', 'Details', 'Narration', 'Particulars']) || 'Bank transaction',
      signedMinor: signed,
      category: pick(row, ['Category', 'category']) || undefined,
    }));
  }
  return out;
}

/**
 * Import a statement CSV using a template:
 *  - 'generic': date, description, amount (signed), category[, type]
 *  - 'bkash':   Date, Transaction Type, Amount, Reference
 *  - 'bank':    Date, Description, Debit, Credit
 * Returns [{ date, description, amountMinor, type, category, hash }]
 * where amountMinor is always positive and hash is a sha256 dedupe key
 * over date + description + signed amount. Unparseable rows are skipped.
 */
export function importTransactions(text, { template = 'generic' } = {}) {
  const rows = parseCsv(text);
  switch (String(template).toLowerCase()) {
    case 'generic': return importGeneric(rows);
    case 'bkash': return importBkash(rows);
    case 'bank': return importBank(rows);
    default: throw new RangeError(`Unknown import template: ${template}`);
  }
}

/**
 * Split imported rows into fresh rows and duplicates, against a set of
 * existing hashes and against earlier rows in the same batch.
 */
export function dedupeTransactions(existingHashes, rows) {
  const seen = new Set(existingHashes || []);
  const fresh = [];
  const duplicates = [];
  for (const row of rows || []) {
    if (row.hash && seen.has(row.hash)) {
      duplicates.push(row);
    } else {
      if (row.hash) seen.add(row.hash);
      fresh.push(row);
    }
  }
  return { fresh, duplicates };
}
