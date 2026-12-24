import { Router } from 'express';
import { REPORT_REASONS } from '../../shared/constants.js';
import { HttpError, bad, choice, flag, forbidden, hashSecret, int, notFound, readableCode, text } from '../util.js';
import { isPushEndpoint } from '../notify.js';

const TABLES = { post: 'posts', event: 'events', prayer: 'prayers', document: 'documents' };

export default function moderationRoutes(ctx) {
  const { db, limiter, notify, access } = ctx;
  const r = Router();

  // ---- Alerts ----
  r.get('/notifications', (req, res) => {
    const before = req.query.before ? int(req.query.before) : Number.MAX_SAFE_INTEGER;
    const rows = db.all('SELECT id, kind, title, body, url, created_at AS createdAt, read_at IS NOT NULL AS read FROM notifications WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 31', req.user.id, before);
    res.json({ items: rows.slice(0, 30), more: rows.length > 30 });
  });
  r.post('/notifications/read', (req, res) => {
    db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id <= ?', Date.now(), req.user.id, int(req.body.upTo, 'Alert'));
    res.json({ ok: true });
  });
  r.post('/push', (req, res) => {
    const { endpoint, keys } = req.body;
    if (typeof endpoint !== 'string' || endpoint.length > 1000 || !isPushEndpoint(endpoint)) throw bad('This browser cannot receive alerts.');
    const p256dh = text(keys?.p256dh, 'Key', { max: 200 });
    const auth = text(keys?.auth, 'Key', { max: 100 });
    db.run('INSERT INTO push_subs VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth', endpoint, req.user.id, req.session.id, p256dh, auth);
    res.json({ ok: true });
  });
  r.post('/push/off', (req, res) => {
    db.run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', String(req.body.endpoint ?? ''), req.user.id);
    res.json({ ok: true });
  });

  // ---- Reports ----
  /** Finds what is being reported, and proves the reporter can see it. */
  function target(type, id, groupId, userId) {
    if (TABLES[type]) {
      const { item, group } = access.requireItem(TABLES[type], id, userId);
      return { group, userId: item.author_id ?? item.uploader_id, excerpt: item.name ?? [item.title, item.body ?? item.about].filter(Boolean).join(': ') };
    }
    if (type === 'message') {
      const x = db.one('SELECT * FROM messages WHERE id = ? AND removed_at IS NULL', id);
      if (!x) throw notFound('This message was already removed.');
      return { group: access.requireRoom(x.room_id, userId).group, userId: x.author_id, excerpt: x.body };
    }
    if (type === 'user') {
      const { group } = access.requireMember(groupId, userId);
      const u = db.one("SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.user_id = ? AND m.status = 'active'", group.id, id);
      if (!u) throw notFound('That person is not in this group.');
      return { group, userId: id, excerpt: u.name };
    }
    // A group can be reported by people outside it too, such as when it pretends to be a real church or mosque.
    const g = db.one('SELECT * FROM groups WHERE id = ?', id);
    if (!g || ((g.is_private || g.status !== 'verified') && !access.membership(g.id, userId))) throw notFound();
    return { group: g, userId: null, excerpt: g.name };
  }

  r.post('/reports', (req, res) => {
    limiter.hit(`report:${req.user.id}`, 20, 86_400_000);
    const type = choice(req.body.type, ['post', 'event', 'prayer', 'document', 'message', 'user', 'group'], 'item');
    const id = int(req.body.id, 'Item');
    const t = target(type, id, req.body.groupId, req.user.id);
    if (t.userId === req.user.id) throw bad('You cannot report yourself.');
    // Leaders never handle reports about themselves or another leader.
    const aboutLeader = t.userId && access.membership(t.group.id, t.userId)?.role === 'leader';
    const toAdmin = type === 'group' || aboutLeader || flag(req.body.toAdmin) ? 1 : 0;
    const made = db.run('INSERT OR IGNORE INTO reports (group_id,reporter_id,target_type,target_id,target_user_id,excerpt,reason,note,to_admin,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      t.group.id, req.user.id, type, id, t.userId, t.excerpt.slice(0, 500), choice(req.body.reason, REPORT_REASONS, 'reason'), text(req.body.note, 'Note', { min: 0, max: 500 }), toAdmin, Date.now()).changes;
    if (made) {
      const note = { title: 'New report to check', body: t.group.name };
      if (toAdmin) notify.admins({ ...note, url: '/admin' });
      else notify.group(t.group.id, 'reports', { ...note, url: `/g/${t.group.id}/safety` }, { leadersOnly: true, force: true });
    }
    res.status(201).json({ ok: true, toAdmin: !!toAdmin });
  });

  const reportRows = (where, ...args) => db.all(
    `SELECT rp.*, g.name AS group_name, t.name AS target_name, t.status AS target_status, rq.name AS reporter, p.anonymous
     FROM reports rp JOIN groups g ON g.id = rp.group_id JOIN users rq ON rq.id = rp.reporter_id
     LEFT JOIN users t ON t.id = rp.target_user_id LEFT JOIN prayers p ON rp.target_type = 'prayer' AND p.id = rp.target_id
     WHERE rp.status = 'open' AND ${where} ORDER BY rp.reason = 'danger' DESC, rp.id LIMIT 100`, ...args);
  const reportView = (x, admin) => {
    const hidden = x.anonymous && !admin;
    return {
      id: x.id, type: x.target_type, excerpt: x.excerpt, reason: x.reason, note: x.note, createdAt: x.created_at, groupId: x.group_id, groupName: x.group_name,
      person: hidden ? null : x.target_name, personId: hidden ? null : x.target_user_id, personStatus: admin ? x.target_status : undefined,
      ...(admin ? { reporter: x.reporter } : {}), // leaders never learn who reported
    };
  };

  r.get('/groups/:id/safety', (req, res) => {
    const { group } = access.requireMember(req.params.id, req.user.id, { leader: true });
    res.json({
      groupName: group.name, reports: reportRows('rp.to_admin = 0 AND rp.group_id = ?', group.id).map((x) => reportView(x, false)),
      log: db.all('SELECT a.id, a.action, a.detail, a.created_at AS at, u.name AS actor FROM audit a JOIN users u ON u.id = a.actor_id WHERE a.group_id = ? ORDER BY a.id DESC LIMIT 50', group.id),
    });
  });

  r.post('/reports/:id/resolve', (req, res) => {
    const rp = db.one('SELECT * FROM reports WHERE id = ?', int(req.params.id, 'Report'));
    if (!rp) throw notFound();
    if (rp.to_admin) requireAdmin(req);
    else access.requireMember(rp.group_id, req.user.id, { leader: true });
    if (rp.status !== 'open') throw new HttpError(409, 'Someone already handled this report.');
    const action = choice(req.body.action, rp.to_admin ? ['remove', 'dismiss'] : ['remove', 'dismiss', 'escalate'], 'action');
    if (action === 'escalate') {
      db.run('UPDATE reports SET to_admin = 1 WHERE id = ?', rp.id);
      notify.admins({ title: 'Report sent by a leader', body: rp.excerpt.slice(0, 80), url: '/admin' });
    } else {
      const now = Date.now();
      if (action === 'remove') {
        const table = rp.target_type === 'message' ? 'messages' : TABLES[rp.target_type];
        if (!table) throw bad('A person or group cannot be removed here. Use the member or group actions.');
        db.run(`UPDATE ${table} SET removed_at = COALESCE(removed_at, ?) WHERE id = ?`, now, rp.target_id);
        if (table === 'messages') ctx.publish(db.one('SELECT room_id AS id FROM messages WHERE id = ?', rp.target_id).id, { removed: rp.target_id });
      }
      // Several people may have reported the same thing; settle those in this queue together.
      db.run("UPDATE reports SET status = ?, resolved_by = ?, resolved_at = ? WHERE target_type = ? AND target_id = ? AND group_id = ? AND status = 'open' AND (to_admin = ? OR ?)",
        action === 'remove' ? 'removed' : 'dismissed', req.user.id, now, rp.target_type, rp.target_id, rp.group_id, rp.to_admin, action === 'remove' ? 1 : 0);
    }
    access.audit(rp.group_id, req.user.id, { remove: 'removed reported', dismiss: 'kept reported', escalate: 'sent to safety team:' }[action], rp.target_type);
    res.json({ ok: true });
  });

  // ---- Platform admins (safety team) ----
  function requireAdmin(req) {
    if (!req.user.is_admin) throw forbidden('Only the safety team can do that.');
  }
  const admin = (req, res, next) => { requireAdmin(req); next(); };

  r.get('/admin', admin, (req, res) => {
    const groups = (status) => db.all(
      `SELECT g.id, g.name, g.type, g.about, g.county, g.town, g.is_private AS isPrivate, g.created_at AS createdAt, u.name AS leader, u.phone AS leaderPhone,
         (SELECT COUNT(*) FROM memberships m WHERE m.group_id = g.id AND m.status = 'active') AS members
       FROM groups g JOIN users u ON u.id = g.created_by WHERE g.status = ? ORDER BY g.id LIMIT 100`, status);
    const n = (sql) => db.one(sql).n;
    res.json({
      pending: groups('pending'), suspended: groups('suspended'), reports: reportRows('rp.to_admin = 1').map((x) => reportView(x, true)),
      totals: { groups: n("SELECT COUNT(*) n FROM groups WHERE status = 'verified'"), people: n("SELECT COUNT(*) n FROM users WHERE status = 'active'") },
    });
  });

  r.post('/admin/groups/:id', admin, (req, res) => {
    const g = db.one('SELECT * FROM groups WHERE id = ?', int(req.params.id, 'Group'));
    if (!g) throw notFound();
    const status = { verify: 'verified', restore: 'verified', suspend: 'suspended' }[choice(req.body.action, ['verify', 'restore', 'suspend'], 'action')];
    db.run('UPDATE groups SET status = ? WHERE id = ?', status, g.id);
    access.audit(g.id, req.user.id, `safety team set group to ${status}`);
    notify.group(g.id, 'group', status === 'verified'
      ? { title: 'Your group is approved', body: `${g.name}${g.is_private ? '' : ' now shows in search'}`, url: `/g/${g.id}` }
      : { title: 'Your group is paused', body: `The safety team is looking into ${g.name}`, url: '/' }, { leadersOnly: true, force: true });
    res.json({ ok: true });
  });

  r.get('/admin/users', admin, (req, res) => {
    const q = text(req.query.q, 'Search', { min: 3, max: 60 }).replace(/[\\%_]/g, '\\$&');
    const digits = q.replace(/\D/g, '').replace(/^0/, '');
    res.json({ users: db.all(`SELECT id, name, phone, county, status, is_admin AS isAdmin FROM users WHERE status != 'deleted' AND (name LIKE ? ESCAPE '\\' OR (? != '' AND phone LIKE ?)) ORDER BY name LIMIT 30`, `%${q}%`, digits, `%${digits}%`) });
  });

  r.post('/admin/users/:id', admin, async (req, res) => {
    const u = db.one("SELECT * FROM users WHERE id = ? AND status != 'deleted'", int(req.params.id, 'Person'));
    if (!u) throw notFound();
    const action = choice(req.body.action, ['suspend', 'restore', 'reset', 'make-admin', 'remove-admin'], 'action');
    if (u.id === req.user.id) throw bad('Ask another admin to change your own account.');
    let code;
    if (action === 'suspend') {
      if (u.is_admin) throw new HttpError(409, 'Remove the admin role first.');
      db.run("UPDATE users SET status = 'suspended' WHERE id = ?", u.id);
      db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
    }
    if (action === 'restore') db.run("UPDATE users SET status = 'active' WHERE id = ?", u.id);
    if (action === 'make-admin') db.run('UPDATE users SET is_admin = 1 WHERE id = ?', u.id);
    if (action === 'remove-admin') db.run('UPDATE users SET is_admin = 0 WHERE id = ?', u.id);
    if (action === 'reset') {
      if (u.is_admin) throw new HttpError(409, 'Admins reset with their own recovery code.');
      code = readableCode(8);
      db.run('UPDATE users SET reset_hash = ?, reset_expires = ? WHERE id = ?', await hashSecret(code), Date.now() + 86_400_000, u.id);
      notify.user(u.id, { kind: 'account', title: 'Password reset code made', body: 'The safety team made a reset code for your account. If you did not ask, report it.', url: '/me' });
    }
    access.audit(null, req.user.id, `admin: ${action}`, `user ${u.id}`);
    res.json({ ok: true, code });
  });

  r.get('/admin/log', admin, (req, res) => {
    res.json({ log: db.all('SELECT a.id, a.action, a.detail, a.created_at AS at, u.name AS actor FROM audit a JOIN users u ON u.id = a.actor_id WHERE a.group_id IS NULL ORDER BY a.id DESC LIMIT 100') });
  });
  return r;
}
