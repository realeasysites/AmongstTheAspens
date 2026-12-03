// Admin login: one password (ADMIN_PASSWORD), signed session cookie (SESSION_SECRET).
const crypto = require('crypto');

const COOKIE = 'ata_admin';
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
const attempts = new Map();

// SESSION_SECRET is optional: without it the site makes its own and keeps it in the database.
let cachedSecret = null;
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (cachedSecret) return cachedSecret;
  const { db } = require('./db');
  const row = db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").get();
  if (row) cachedSecret = JSON.parse(row.value);
  else {
    cachedSecret = crypto.randomBytes(32).toString('base64url');
    db.prepare("INSERT INTO settings (key, value) VALUES ('session_secret', ?)").run(JSON.stringify(cachedSecret));
  }
  return cachedSecret;
}

// Why the admin is locked, in plain words (never reveals the password).
function problem() {
  const pw = process.env.ADMIN_PASSWORD || '';
  if (!pw) return 'missing';
  if (pw.length < 8) return 'short';
  return null;
}

function ready() {
  return problem() === null;
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || !ready()) return null;
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function isAuthed(req) {
  return Boolean(verify(readCookie(req, COOKIE)));
}

function checkPassword(input) {
  if (!ready()) return false;
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(process.env.ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

function tooManyAttempts(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(ip, list);
  return list.length >= 8;
}
function noteFailure(ip) {
  attempts.set(ip, [...(attempts.get(ip) || []), Date.now()]);
}

function login(res) {
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(sign({ exp: Date.now() + MAX_AGE_MS }))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE_MS / 1000}${secure ? '; Secure' : ''}`);
}
function logout(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

function requireAdmin(req, res, next) {
  if (isAuthed(req)) return next();
  if (req.path.startsWith('/api/') || req.xhr) return res.status(401).json({ error: 'Sign in again.' });
  return res.redirect('/admin/login');
}

module.exports = { problem, ready, isAuthed, checkPassword, login, logout, requireAdmin, tooManyAttempts, noteFailure };
