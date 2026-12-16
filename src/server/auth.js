// Authentication primitives for SemesterLedger.
// Passwords: scrypt with a per-password random salt.
// Sessions: opaque random tokens, only their SHA-256 hash is stored.
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('password must be a non-empty string');
  }
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  let salt; let expected;
  try {
    salt = Buffer.from(parts[1], 'hex');
    expected = Buffer.from(parts[2], 'hex');
  } catch { return false; }
  if (salt.length === 0 || expected.length === 0) return false;
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

// Creates a session row for the user and returns the raw token (shown once).
export function createSession(db, userId, now = Date.now()) {
  const token = randomBytes(32).toString('base64url');
  const id = randomBytes(16).toString('hex');
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, userId, hashToken(token), expiresAt, new Date(now).toISOString());
  return { token, expiresAt };
}

// Alias matching the task wording.
export const createToken = createSession;

export function destroySession(db, token) {
  if (!token) return false;
  const info = db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  return Number(info.changes) > 0;
}

export function userForToken(db, token, now = Date.now()) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.role, u.created_at, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hashToken(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= now) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    return null;
  }
  const { expires_at, ...user } = row;
  return user;
}

export function tokenFromRequest(req) {
  const auth = req.headers?.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const cookie = req.headers?.cookie || '';
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'session' && rest.length) return decodeURIComponent(rest.join('='));
  }
  return null;
}

// Returns the authenticated user or null. The HTTP layer turns null into 401.
export function requireAuth(db, req) {
  return userForToken(db, tokenFromRequest(req));
}
