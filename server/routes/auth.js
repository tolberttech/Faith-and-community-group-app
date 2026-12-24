import { Router } from 'express';
import { COUNTIES, LIMITS } from '../../shared/constants.js';
import { HttpError, bad, checkSecret, choice, cleanCode, forbidden, hashSecret, int, normalizePhone, readableCode, sha256, text, token } from '../util.js';

const SESSION_MS = 90 * 86_400_000; // long, because typing a password on a small phone is hard
const HOUR = 3_600_000;
const COMMON = new Set(['password', 'password1', '12345678', '123456789', '1234567890', '11111111', '00000000', 'liberia1', 'liberia123', 'qwertyui', 'iloveyou', 'jesus123', 'monrovia']);

const cookieName = (config) => (config.secure ? '__Host-sid' : 'sid');

export function loadSession({ db, config }) {
  const name = cookieName(config);
  return (req, res, next) => {
    const raw = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
    if (raw) {
      const now = Date.now();
      const s = db.one('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?', sha256(raw), now);
      const user = s && db.one("SELECT * FROM users WHERE id = ? AND status = 'active'", s.user_id);
      if (user) {
        req.user = user;
        req.session = s;
        if (now - s.last_seen > HOUR) db.run('UPDATE sessions SET last_seen = ? WHERE id = ?', now, s.id);
      }
    }
    next();
  };
}

function password(value, phone) {
  if (typeof value !== 'string' || value.length < LIMITS.password) throw bad(`Use a password with at least ${LIMITS.password} characters.`);
  if (value.length > 200) throw bad('That password is too long.');
  if (COMMON.has(value.toLowerCase()) || /^(.)\1+$/.test(value) || (/^\+?\d+$/.test(value) && phone.endsWith(value.replace(/^[+0]+/, ''))))
    throw bad('That password is too easy to guess. Try three words together.');
  return value;
}

export default function authRoutes({ db, config, limiter, notify, access }) {
  const r = Router();
  const cookie = { httpOnly: true, sameSite: 'lax', secure: !!config.secure, path: '/' };

  const publicMe = (u) => ({
    id: u.id, name: u.name, phone: u.phone, county: u.county, isAdmin: !!u.is_admin, phoneVisibility: u.phone_visibility,
    unread: db.one('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL', u.id).n, pushKey: notify.publicKey,
  });

  function startSession(req, res, userId) {
    const t = token();
    const now = Date.now();
    const ua = req.get('User-Agent') ?? '';
    const os = /Android/.test(ua) ? 'Android phone' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Windows/.test(ua) ? 'Windows computer' : /Mac/.test(ua) ? 'Mac computer' : /Linux/.test(ua) ? 'Linux computer' : 'Other device';
    db.run('INSERT INTO sessions (token_hash, user_id, device, created_at, last_seen, expires_at) VALUES (?,?,?,?,?,?)', sha256(t), userId, os, now, now, now + SESSION_MS);
    res.cookie(cookieName(config), t, { ...cookie, maxAge: SESSION_MS });
  }

  const user = (req) => {
    if (!req.user) throw new HttpError(401, 'Please log in.', 'login');
    return req.user;
  };
  /** Sensitive changes ask for the password again, so an unlocked phone is not enough. */
  async function confirm(req) {
    const u = user(req);
    limiter.hit(`confirm:${u.id}`, 8, HOUR / 4);
    if (!(await checkSecret(req.body.password, u.password_hash))) throw forbidden('That password is not correct.');
    return u;
  }

  r.post('/auth/signup', async (req, res) => {
    limiter.hit(`signup:${req.ip}`, 30, HOUR);
    const name = text(req.body.name, 'Your name', { min: 2, max: 60 });
    const phone = normalizePhone(req.body.phone);
    const county = req.body.county ? choice(req.body.county, COUNTIES, 'county') : null;
    const pass = password(req.body.password, phone);
    if (db.one('SELECT 1 FROM users WHERE phone = ?', phone)) throw new HttpError(409, 'This phone number already has an account. Log in instead.');
    const code = readableCode(12);
    const [ph, rh] = await Promise.all([hashSecret(pass), hashSecret(code)]);
    // OR IGNORE: the same number may have finished signing up while we were hashing.
    const made = db.run('INSERT OR IGNORE INTO users (phone, name, password_hash, county, recovery_hash, created_at) VALUES (?,?,?,?,?,?)', phone, name, ph, county, rh, Date.now());
    if (!made.changes) throw new HttpError(409, 'This phone number already has an account. Log in instead.');
    startSession(req, res, made.lastInsertRowid);
    res.status(201).json({ me: publicMe(db.one('SELECT * FROM users WHERE id = ?', made.lastInsertRowid)), recoveryCode: code });
  });

  r.post('/auth/login', async (req, res) => {
    const phone = normalizePhone(req.body.phone);
    limiter.hit(`login:${phone}:${req.ip}`, 8, HOUR / 4);
    limiter.hit(`login:${phone}`, 40, HOUR);
    const u = db.one("SELECT * FROM users WHERE phone = ? AND status != 'deleted'", phone);
    if (!(await checkSecret(req.body.password, u?.password_hash))) throw new HttpError(401, 'The phone number or password is not correct.');
    if (u.status === 'suspended') throw forbidden('The safety team has suspended this account.');
    limiter.clear(`login:${phone}:${req.ip}`);
    startSession(req, res, u.id);
    res.json({ me: publicMe(u) });
  });

  r.post('/auth/reset', async (req, res) => {
    const phone = normalizePhone(req.body.phone);
    limiter.hit(`reset:${phone}`, 8, HOUR);
    const pass = password(req.body.newPassword, phone);
    const code = cleanCode(req.body.code);
    const u = db.one("SELECT * FROM users WHERE phone = ? AND status = 'active'", phone);
    const byRecovery = await checkSecret(code, u?.recovery_hash);
    const byReset = await checkSecret(code, u && u.reset_expires > Date.now() ? u.reset_hash : null);
    if (!byRecovery && !byReset) throw forbidden('The phone number or code is not correct.');
    const next = readableCode(12);
    const [ph, rh] = await Promise.all([hashSecret(pass), hashSecret(next)]);
    // The WHERE makes each code single use, even if two requests race.
    const done = db.run('UPDATE users SET password_hash = ?, recovery_hash = ?, reset_hash = NULL, reset_expires = NULL WHERE id = ? AND recovery_hash IS ? AND reset_hash IS ?', ph, rh, u.id, u.recovery_hash, u.reset_hash);
    if (!done.changes) throw forbidden('That code was already used.');
    db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
    startSession(req, res, u.id);
    res.json({ me: publicMe(u), recoveryCode: next });
  });

  r.post('/auth/logout', (req, res) => {
    if (req.session) db.run('DELETE FROM sessions WHERE id = ?', req.session.id);
    res.clearCookie(cookieName(config), cookie);
    if (config.secure) res.set('Clear-Site-Data', '"cache"');
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => res.json({ me: req.user ? publicMe(req.user) : null }));

  r.patch('/me', (req, res) => {
    const u = user(req);
    const b = req.body;
    db.run('UPDATE users SET name = ?, county = ?, phone_visibility = ? WHERE id = ?',
      b.name === undefined ? u.name : text(b.name, 'Your name', { min: 2, max: 60 }),
      b.county === undefined ? u.county : b.county ? choice(b.county, COUNTIES, 'county') : null,
      b.phoneVisibility === undefined ? u.phone_visibility : choice(b.phoneVisibility, ['nobody', 'leaders', 'members'], 'option'), u.id);
    res.json({ me: publicMe(db.one('SELECT * FROM users WHERE id = ?', u.id)) });
  });

  r.post('/me/password', async (req, res) => {
    const u = await confirm(req);
    const hash = await hashSecret(password(req.body.newPassword, u.phone));
    db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, u.id);
    db.run('DELETE FROM sessions WHERE user_id = ? AND id != ?', u.id, req.session.id);
    res.json({ ok: true });
  });

  r.post('/me/recovery', async (req, res) => {
    const u = await confirm(req);
    const code = readableCode(12);
    db.run('UPDATE users SET recovery_hash = ? WHERE id = ?', await hashSecret(code), u.id);
    res.json({ recoveryCode: code });
  });

  r.get('/me/sessions', (req, res) => {
    const u = user(req);
    res.json({ sessions: db.all('SELECT id, device, created_at AS createdAt, last_seen AS lastSeen FROM sessions WHERE user_id = ? ORDER BY last_seen DESC', u.id).map((s) => ({ ...s, current: s.id === req.session.id })) });
  });
  r.delete('/me/sessions/:id', (req, res) => {
    db.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', int(req.params.id), user(req).id);
    res.json({ ok: true });
  });

  r.post('/me/delete', async (req, res) => {
    const u = await confirm(req);
    const stuck = db.one(
      `SELECT g.name FROM memberships m JOIN groups g ON g.id = m.group_id
       WHERE m.user_id = ? AND m.role = 'leader' AND m.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.group_id = g.id AND o.user_id != m.user_id AND o.role = 'leader' AND o.status = 'active')
         AND EXISTS (SELECT 1 FROM memberships o WHERE o.group_id = g.id AND o.user_id != m.user_id AND o.status = 'active') LIMIT 1`, u.id);
    if (stuck) throw new HttpError(409, `You are the only leader of ${stuck.name}. Make someone else a leader first.`);
    const now = Date.now();
    db.tx(() => {
      db.run('UPDATE prayers SET removed_at = COALESCE(removed_at, ?) WHERE author_id = ?', now, u.id);
      db.run('UPDATE messages SET removed_at = COALESCE(removed_at, ?) WHERE author_id = ?', now, u.id);
      for (const t of ['prayer_marks', 'rsvps', 'room_reads', 'notifications', 'push_subs', 'sessions', 'idempotency']) db.run(`DELETE FROM ${t} WHERE user_id = ?`, u.id);
      db.run("DELETE FROM memberships WHERE user_id = ? AND status != 'banned'", u.id);
      db.run("UPDATE users SET phone = NULL, name = 'Deleted member', password_hash = NULL, recovery_hash = NULL, reset_hash = NULL, county = NULL, is_admin = 0, status = 'deleted' WHERE id = ?", u.id);
      access.audit(null, u.id, 'account deleted');
    });
    res.clearCookie(cookieName(config), cookie).json({ ok: true });
  });

  return r;
}
