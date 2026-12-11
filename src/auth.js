import crypto from 'node:crypto';
import { one, run } from './db.js';

const SESSION_DAYS = 60;
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
export function checkPw(pw, stored) {
  const [salt, h] = String(stored).split(':');
  if (!salt || !h) return false;
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export { hashPw };

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createSession(res, userId, secure) {
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)', token, userId, exp);
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`);
}
export function destroySession(req, res) {
  const t = parseCookies(req).sid;
  if (t) run('DELETE FROM sessions WHERE token=?', t);
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

export function loadUser(req, _res, next) {
  const t = parseCookies(req).sid;
  if (t) {
    const u = one(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at > unixepoch()`, t);
    if (u) {
      req.user = u;
      if (!u.last_seen_at || Date.now() / 1000 - u.last_seen_at > 600) run('UPDATE users SET last_seen_at=unixepoch() WHERE id=?', u.id);
    }
  }
  next();
}
export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Entre na sua conta para continuar.' });
  next();
}

// limite simples de tentativas de login por IP
const attempts = new Map();
export function loginLimiter(req, res, next) {
  const ip = req.ip;
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60e3);
  if (a.length >= 10) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
  a.push(now);
  attempts.set(ip, a);
  if (attempts.size > 5000) attempts.clear();
  next();
}
