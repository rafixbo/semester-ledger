// Money helpers. All amounts are integer minor units (paisa/cents):
// 123450 minor units = 1,234.50 in major units. No floats are ever stored.

function assertMinor(value, name = 'amount') {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${name} must be an integer number of minor units`);
  }
}

/**
 * Parse a human money string into integer minor units.
 * Accepts: "1234", "1,234.50", "1234.5", "-250.75", "+10",
 * "(1,200.00)" (accounting negative), and an optional currency
 * prefix/suffix such as "BDT 500", "500 BDT", "$9.99" or "৳500".
 * More than two decimal places are rounded half away from zero.
 * Throws TypeError on anything that is not a valid amount.
 */
export function parseMoney(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new TypeError(`Invalid money amount: ${input}`);
    return Math.sign(input) * Math.round(Math.abs(input) * 100);
  }
  if (typeof input !== 'string') {
    throw new TypeError(`Invalid money amount: ${String(input)}`);
  }
  let s = input.trim();
  if (!s) throw new TypeError('Invalid money amount: empty string');

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  // Sign may precede the currency ("-BDT 5.00") or follow it ("BDT -5.00").
  const stripSign = () => {
    if (s.startsWith('-')) {
      negative = !negative;
      s = s.slice(1).trim();
    } else if (s.startsWith('+')) {
      s = s.slice(1).trim();
    }
  };
  stripSign();
  // Strip a currency code or symbol at either end.
  s = s.replace(/^(?:BDT|USD|EUR|GBP|INR|Tk\.?|৳|\$|€|£|₹)\s*/i, '');
  s = s.replace(/\s*(?:BDT|USD|EUR|GBP|INR|Tk\.?|৳|\$|€|£|₹)$/i, '');
  s = s.trim();
  stripSign();

  // Thousands separators must group correctly when present.
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) {
    throw new TypeError(`Invalid money amount: ${input}`);
  }
  const clean = s.replace(/,/g, '');
  const [wholePart, fracPart = ''] = clean.split('.');
  const whole = wholePart === '' ? 0 : Number(wholePart);
  let minor = whole * 100;
  if (fracPart.length <= 2) {
    minor += Number(fracPart.padEnd(2, '0') || '0');
  } else {
    // Round half away from zero at the third decimal place.
    minor += Math.round(Number(`0.${fracPart}`) * 100);
  }
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`Money amount out of range: ${input}`);
  }
  return negative ? -minor : minor;
}

/**
 * Format integer minor units, e.g. formatMoney(123450) -> "BDT 1,234.50"
 * and formatMoney(-500) -> "-BDT 5.00".
 */
export function formatMoney(minor, currency = 'BDT') {
  assertMinor(minor, 'minor');
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const code = String(currency || 'BDT').toUpperCase();
  return `${sign}${code} ${grouped}.${frac}`;
}

/** Convert minor units at a rate (major-to-major), rounded to nearest minor. */
export function convert(minor, rate) {
  assertMinor(minor, 'minor');
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) {
    throw new TypeError('rate must be a non-negative finite number');
  }
  const result = Math.sign(minor) * Math.round(Math.abs(minor) * rate);
  return result === 0 ? 0 : result; // avoid -0
}

/**
 * Split minor units into n parts that sum exactly to the total.
 * Remainder units go one each to the earliest parts.
 */
export function splitEvenly(minor, n) {
  assertMinor(minor, 'minor');
  if (!Number.isInteger(n) || n <= 0) {
    throw new RangeError('n must be a positive integer');
  }
  const sign = minor < 0 ? -1 : 1;
  const abs = Math.abs(minor);
  const base = Math.floor(abs / n);
  const remainder = abs - base * n;
  return Array.from({ length: n }, (_, i) => sign * (base + (i < remainder ? 1 : 0)));
}

/**
 * Split minor units by percentage weights using the largest-remainder
 * method, so the parts always sum exactly to the total. Percentages are
 * normalised, so [50, 50] and [1, 1] behave the same.
 */
export function splitByPercent(minor, percents) {
  assertMinor(minor, 'minor');
  if (!Array.isArray(percents) || percents.length === 0) {
    throw new TypeError('percents must be a non-empty array');
  }
  for (const p of percents) {
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) {
      throw new TypeError('each percent must be a non-negative finite number');
    }
  }
  const totalPercent = percents.reduce((a, b) => a + b, 0);
  if (totalPercent <= 0) throw new RangeError('percents must sum to more than zero');

  const sign = minor < 0 ? -1 : 1;
  const abs = Math.abs(minor);
  const exact = percents.map((p) => (abs * p) / totalPercent);
  const parts = exact.map((v) => Math.floor(v));
  let leftover = abs - parts.reduce((a, b) => a + b, 0);
  // Hand leftover units to the largest fractional remainders first;
  // ties go to the earliest index for determinism.
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (leftover <= 0) break;
    parts[i] += 1;
    leftover -= 1;
  }
  return parts.map((v) => (v === 0 ? 0 : sign * v));
}
