import { Router } from 'express';
import { ACTIVITIES, COUNTIES, GROUP_TYPES, NOTIFY_KINDS } from '../../shared/constants.js';
import { HttpError, bad, choice, cleanCode, flag, forbidden, int, notFound, readableCode, text } from '../util.js';
import { upcoming } from '../calendar.js';

export default function groupRoutes({ db, limiter, notify, access }) {
  const r = Router();
  const { requireMember, membership, audit } = access;

  const activitiesOf = (id) => db.all('SELECT activity FROM group_activities WHERE group_id = ?', id).map((a) => a.activity);
  const card = (g) => ({
    id: g.id, name: g.name, type: g.type, about: g.about, county: g.county, town: g.town, status: g.status,
    isPrivate: !!g.is_private, approveJoins: !!g.approve_joins, activities: activitiesOf(g.id),
    members: db.one("SELECT COUNT(*) n FROM memberships WHERE group_id = ? AND status = 'active'", g.id).n,
  });
  const myStatus = (groupId, userId) => db.one("SELECT status FROM memberships WHERE group_id = ? AND user_id = ? AND status != 'left'", groupId, userId)?.status ?? null;

  const unreadIn = (groupId, userId, isLeader) => db.one(
    `SELECT COUNT(*) n FROM messages x JOIN rooms ro ON ro.id = x.room_id
     LEFT JOIN room_reads rr ON rr.room_id = ro.id AND rr.user_id = ?
     JOIN memberships m ON m.group_id = ro.group_id AND m.user_id = ?
     WHERE ro.group_id = ? AND ro.closed_at IS NULL AND x.removed_at IS NULL AND x.author_id != ?
       AND x.id > COALESCE(rr.last_id, 0) AND x.created_at >= m.joined_at AND (ro.leaders_only = 0 OR ? = 1)`,
    userId, userId, groupId, userId, isLeader ? 1 : 0).n;

  const tasksIn = (groupId) => ({
    requests: db.one("SELECT COUNT(*) n FROM memberships WHERE group_id = ? AND status = 'requested'", groupId).n,
    reports: db.one("SELECT COUNT(*) n FROM reports WHERE group_id = ? AND status = 'open' AND to_admin = 0", groupId).n,
  });

  function groupFields(b, old) {
    const activities = [...new Set(Array.isArray(b.activities) ? b.activities : old ? activitiesOf(old.id) : [])];
    if (activities.length > 8) throw bad('Choose up to 8 activities.');
    activities.forEach((a) => choice(a, ACTIVITIES, 'activity'));
    return {
      name: text(b.name ?? old?.name, 'Group name', { min: 3, max: 80 }),
      type: choice(b.type ?? old?.type, GROUP_TYPES, 'group type'),
      about: text(b.about ?? old?.about, 'About', { min: 0, max: 600 }),
      county: choice(b.county ?? old?.county, COUNTIES, 'county'),
      town: text(b.town ?? old?.town, 'Town or community', { min: 2, max: 80 }),
      isPrivate: flag(b.isPrivate ?? old?.is_private),
      approveJoins: flag(b.approveJoins ?? old?.approve_joins ?? 1),
      membersShareFiles: flag(b.membersShareFiles ?? old?.members_share_files),
      activities,
    };
  }
  const saveActivities = (id, list) => {
    db.run('DELETE FROM group_activities WHERE group_id = ?', id);
    for (const a of list) db.run('INSERT INTO group_activities VALUES (?,?)', id, a);
  };

  // One request fills the whole first screen: each extra round trip costs a second or more on 2G.
  r.get('/home', (req, res) => {
    const groups = db.all(
      `SELECT g.*, m.role FROM memberships m JOIN groups g ON g.id = m.group_id
       WHERE m.user_id = ? AND m.status = 'active' ORDER BY g.name COLLATE NOCASE`, req.user.id);
    const live = groups.filter((g) => g.status !== 'suspended');
    const ids = JSON.stringify(live.map((g) => g.id));
    const events = db.all(`SELECT e.*, g.name AS group_name FROM events e JOIN groups g ON g.id = e.group_id
      WHERE e.removed_at IS NULL AND e.group_id IN (SELECT value FROM json_each(?))`, ids);
    res.json({
      groups: groups.map((g) => ({
        id: g.id, name: g.name, type: g.type, town: g.town, county: g.county, status: g.status, role: g.role,
        unread: g.status === 'suspended' ? 0 : unreadIn(g.id, req.user.id, g.role === 'leader'),
        ...(g.role === 'leader' ? tasksIn(g.id) : {}),
      })),
      requested: db.all("SELECT g.id, g.name FROM memberships m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ? AND m.status = 'requested'", req.user.id),
      news: db.all(
        `SELECT p.id, p.kind, p.title, substr(p.body, 1, 160) AS body, p.urgent, p.created_at AS createdAt, p.group_id AS groupId, g.name AS groupName
         FROM posts p JOIN groups g ON g.id = p.group_id
         WHERE p.removed_at IS NULL AND p.group_id IN (SELECT value FROM json_each(?)) ORDER BY p.id DESC LIMIT 8`, ids),
      events: upcoming(db, events, req.user.id, { days: 14, limit: 4, perEvent: 2 }),
    });
  });

  r.get('/search', (req, res) => {
    const { q = '', county = '', activity = '', type = '' } = req.query;
    const where = ["g.status = 'verified'", 'g.is_private = 0'];
    const args = [];
    if (county) { where.push('g.county = ?'); args.push(choice(county, COUNTIES, 'county')); }
    if (type) { where.push('g.type = ?'); args.push(choice(type, GROUP_TYPES, 'group type')); }
    if (activity) { where.push('EXISTS (SELECT 1 FROM group_activities a WHERE a.group_id = g.id AND a.activity = ?)'); args.push(choice(activity, ACTIVITIES, 'activity')); }
    // Every word must match somewhere: name, town, county, or an activity's label.
    const words = text(q, 'Search', { min: 0, max: 80 }).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    for (const w of words) {
      const like = `%${w.replace(/[\\%_]/g, '\\$&')}%`;
      const acts = Object.entries(ACTIVITIES).filter(([, label]) => label.toLowerCase().includes(w)).map(([k]) => k);
      const types = Object.entries(GROUP_TYPES).filter(([, label]) => label.toLowerCase().includes(w)).map(([k]) => k);
      where.push(`(g.name LIKE ? ESCAPE '\\' OR g.town LIKE ? ESCAPE '\\' OR g.county LIKE ? ESCAPE '\\'
        OR g.type IN (SELECT value FROM json_each(?))
        OR EXISTS (SELECT 1 FROM group_activities a WHERE a.group_id = g.id AND a.activity IN (SELECT value FROM json_each(?))))`);
      args.push(like, like, like, JSON.stringify(types), JSON.stringify(acts));
    }
    const page = Math.min(int(req.query.page ?? 0, 'Page'), 500);
    const rows = db.all(`SELECT g.* FROM groups g WHERE ${where.join(' AND ')} ORDER BY g.county = ? DESC, g.name COLLATE NOCASE, g.id LIMIT 21 OFFSET ?`, ...args, req.user.county ?? '', page * 20);
    res.json({ groups: rows.slice(0, 20).map((g) => ({ ...card(g), mine: myStatus(g.id, req.user.id) })), more: rows.length > 20 });
  });

  r.post('/groups', (req, res) => {
    limiter.hit(`newgroup:${req.user.id}`, 5, 86_400_000, 'You have started several groups today. Try again tomorrow.');
    const f = groupFields(req.body);
    const now = Date.now();
    const id = db.tx(() => {
      const gid = db.run('INSERT INTO groups (name,type,about,county,town,is_private,approve_joins,members_share_files,invite_code,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        f.name, f.type, f.about, f.county, f.town, f.isPrivate, f.approveJoins, f.membersShareFiles, readableCode(10), req.user.id, now).lastInsertRowid;
      saveActivities(gid, f.activities);
      db.run("INSERT INTO memberships (group_id,user_id,role,status,joined_at) VALUES (?,?,'leader','active',?)", gid, req.user.id, now);
      db.run('INSERT INTO rooms (group_id,name,is_main,created_at) VALUES (?,?,1,?)', gid, 'Everyone', now);
      db.run('INSERT INTO rooms (group_id,name,leaders_only,created_at) VALUES (?,?,1,?)', gid, 'Leaders', now);
      audit(gid, req.user.id, 'started the group');
      return gid;
    });
    notify.admins({ title: 'New group to check', body: `${f.name}, ${f.town}, ${f.county}`, url: '/admin' });
    res.status(201).json({ id });
  });

  r.get('/groups/:id', (req, res) => {
    const g = db.one('SELECT * FROM groups WHERE id = ?', int(req.params.id, 'Group'));
    const m = g && membership(g.id, req.user.id);
    if (!m) {
      if (!g || g.is_private || g.status !== 'verified') throw notFound('This group is not available to you.');
      const mine = myStatus(g.id, req.user.id);
      return res.json({ group: card(g), member: false, mine });
    }
    requireMember(g.id, req.user.id);
    const isLeader = m.role === 'leader';
    const last = (kind) => db.one('SELECT title, created_at AS at FROM posts WHERE group_id = ? AND kind = ? AND removed_at IS NULL ORDER BY id DESC LIMIT 1', g.id, kind) ?? null;
    const events = db.all('SELECT *, ? AS group_name FROM events WHERE group_id = ? AND removed_at IS NULL', g.name, g.id);
    res.json({
      group: { ...card(g), membersShareFiles: !!g.members_share_files, ...(isLeader ? { inviteCode: g.invite_code } : {}) },
      member: true, role: m.role, mutedUntil: m.muted_until > Date.now() ? m.muted_until : 0,
      notify: Object.fromEntries(Object.keys(NOTIFY_KINDS).map((k) => [k, !!m[`n_${k}`]])),
      now: {
        announcement: last('announcement'), meeting: last('meeting'),
        event: upcoming(db, events, req.user.id, { limit: 5, perEvent: 3 }).find((e) => !e.cancelled) ?? null,
        prayers: db.one('SELECT COUNT(*) n FROM prayers WHERE group_id = ? AND removed_at IS NULL AND answered_at IS NULL AND (leaders_only = 0 OR ? OR author_id = ?)', g.id, isLeader ? 1 : 0, req.user.id).n,
        files: db.one('SELECT COUNT(*) n FROM documents WHERE group_id = ? AND removed_at IS NULL AND (leaders_only = 0 OR ? OR uploader_id = ?)', g.id, isLeader ? 1 : 0, req.user.id).n,
        unread: unreadIn(g.id, req.user.id, isLeader),
        ...(isLeader ? tasksIn(g.id) : {}),
      },
    });
  });

  r.patch('/groups/:id', (req, res) => {
    const { group } = requireMember(req.params.id, req.user.id, { leader: true });
    const f = groupFields(req.body, group);
    // A checked group that changes who it claims to be goes back for checking, or approval could be abused.
    const identityChanged = f.name !== group.name || f.type !== group.type || f.county !== group.county;
    const status = group.status === 'verified' && identityChanged ? 'pending' : group.status;
    db.tx(() => {
      db.run('UPDATE groups SET name=?,type=?,about=?,county=?,town=?,is_private=?,approve_joins=?,members_share_files=?,status=? WHERE id=?',
        f.name, f.type, f.about, f.county, f.town, f.isPrivate, f.approveJoins, f.membersShareFiles, status, group.id);
      saveActivities(group.id, f.activities);
      audit(group.id, req.user.id, 'changed group settings');
    });
    if (status !== group.status) notify.admins({ title: 'Group details changed', body: `${f.name} needs checking again`, url: '/admin' });
    res.json({ ok: true, status });
  });

  r.post('/groups/:id/invite', (req, res) => {
    const { group } = requireMember(req.params.id, req.user.id, { leader: true });
    const code = readableCode(10);
    db.run('UPDATE groups SET invite_code = ? WHERE id = ?', code, group.id);
    audit(group.id, req.user.id, 'made a new invite link');
    res.json({ inviteCode: code });
  });

  const byInvite = (req) => {
    limiter.hit(`invite:${req.user.id}`, 30, 3_600_000);
    const g = db.one("SELECT * FROM groups WHERE invite_code = ? AND status != 'suspended'", cleanCode(req.params.code));
    if (!g) throw notFound('This invite link no longer works. Ask a leader for a new one.');
    return g;
  };
  function join(g, userId, status) {
    const mine = myStatus(g.id, userId);
    if (mine === 'banned') throw forbidden('You cannot join this group.');
    if (mine === 'active' || mine === status) return mine;
    db.run("INSERT INTO memberships (group_id,user_id,status,joined_at) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET status = excluded.status, joined_at = excluded.joined_at", g.id, userId, status, Date.now());
    return status;
  }

  r.get('/invites/:code', (req, res) => {
    const g = byInvite(req);
    res.json({ group: card(g), mine: myStatus(g.id, req.user.id) });
  });
  r.post('/invites/:code/join', (req, res) => {
    const g = byInvite(req);
    res.json({ id: g.id, status: join(g, req.user.id, 'active') });
  });

  r.post('/groups/:id/join', (req, res) => {
    limiter.hit(`join:${req.user.id}`, 30, 3_600_000);
    const g = db.one("SELECT * FROM groups WHERE id = ? AND status = 'verified' AND is_private = 0", int(req.params.id, 'Group'));
    if (!g) throw notFound('This group is not available to you.');
    const before = myStatus(g.id, req.user.id);
    const status = join(g, req.user.id, g.approve_joins ? 'requested' : 'active');
    if (status === 'requested' && before !== 'requested')
      notify.group(g.id, 'requests', { title: `${req.user.name} wants to join`, body: g.name, url: `/g/${g.id}/members` }, { leadersOnly: true, force: true });
    res.json({ id: g.id, status });
  });

  const otherLeader = (gid, uid) => db.one("SELECT 1 FROM memberships WHERE group_id = ? AND user_id != ? AND role = 'leader' AND status = 'active'", gid, uid);

  r.post('/groups/:id/leave', (req, res) => {
    const gid = int(req.params.id, 'Group');
    const m = db.one("SELECT * FROM memberships WHERE group_id = ? AND user_id = ? AND status IN ('active','requested')", gid, req.user.id);
    if (!m) throw notFound('You are not in this group.');
    if (m.role === 'leader' && m.status === 'active' && !otherLeader(gid, req.user.id)
      && db.one("SELECT 1 FROM memberships WHERE group_id = ? AND user_id != ? AND status = 'active'", gid, req.user.id))
      throw new HttpError(409, 'You are the only leader. Make someone else a leader before you leave.');
    // Keep a trace of a running mute, so leaving and joining again does not clear it.
    if (m.muted_until > Date.now()) db.run("UPDATE memberships SET status = 'left' WHERE group_id = ? AND user_id = ?", gid, req.user.id);
    else db.run('DELETE FROM memberships WHERE group_id = ? AND user_id = ?', gid, req.user.id);
    res.json({ ok: true });
  });

  r.patch('/groups/:id/notify', (req, res) => {
    const { group } = requireMember(req.params.id, req.user.id);
    for (const [kind, on] of Object.entries(req.body)) {
      choice(kind, NOTIFY_KINDS, 'notification type');
      db.run(`UPDATE memberships SET n_${kind} = ? WHERE group_id = ? AND user_id = ?`, flag(on), group.id, req.user.id);
    }
    res.json({ ok: true });
  });

  r.get('/groups/:id/members', (req, res) => {
    const { group, isLeader } = requireMember(req.params.id, req.user.id);
    const now = Date.now();
    const rows = db.all(
      `SELECT u.id, u.name, u.phone, u.phone_visibility, m.role, m.status, m.muted_until FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.group_id = ? AND u.status != 'deleted' AND m.status != 'left' ${isLeader ? '' : "AND m.status = 'active'"} ORDER BY m.role = 'leader' DESC, u.name COLLATE NOCASE`, group.id);
    res.json({
      members: rows.map((u) => ({
        id: u.id, name: u.name, role: u.role, status: u.status,
        phone: u.id === req.user.id || u.phone_visibility === 'members' || (isLeader && u.phone_visibility === 'leaders') ? u.phone : null,
        ...(isLeader ? { mutedUntil: u.muted_until > now ? u.muted_until : 0 } : {}),
      })),
    });
  });

  r.post('/groups/:id/members/:uid', (req, res) => {
    const { group } = requireMember(req.params.id, req.user.id, { leader: true });
    const uid = int(req.params.uid, 'Member');
    const m = db.one('SELECT m.*, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE group_id = ? AND user_id = ?', group.id, uid);
    if (!m) throw notFound('That person is not in this group.');
    const { action } = req.body;
    const need = { approve: 'requested', decline: 'requested', promote: 'active', demote: 'active', mute: 'active', unmute: 'active', remove: 'active', ban: 'active', unban: 'banned' };
    choice(action, need, 'action');
    if (m.status !== need[action]) throw new HttpError(409, 'This was already changed. Refresh the list.');
    if (uid === req.user.id && action !== 'demote') throw bad('You cannot do that to yourself.');
    if (action === 'demote' && !otherLeader(group.id, uid)) throw new HttpError(409, 'A group needs at least one leader.');
    // Stops one leader from pushing the others out: demote first, which is logged and visible.
    if (m.role === 'leader' && ['mute', 'remove', 'ban'].includes(action)) throw new HttpError(409, 'Change this person to a member first.');

    const set = (sql, ...a) => db.run(`UPDATE memberships SET ${sql} WHERE group_id = ? AND user_id = ?`, ...a, group.id, uid);
    if (action === 'approve') set("status = 'active', joined_at = ?", Date.now());
    if (action === 'promote') set("role = 'leader', muted_until = 0");
    if (action === 'demote') set("role = 'member'");
    if (action === 'mute') set('muted_until = ?', Date.now() + Math.min(Math.max(int(req.body.hours ?? 24, 'Hours'), 1), 720) * 3_600_000);
    if (action === 'unmute') set('muted_until = 0');
    if (action === 'ban') set("status = 'banned'");
    if (['decline', 'remove', 'unban'].includes(action)) db.run('DELETE FROM memberships WHERE group_id = ? AND user_id = ?', group.id, uid);

    const did = { approve: 'let in', decline: 'declined', promote: 'made leader:', demote: 'changed to member:', mute: 'muted', unmute: 'unmuted', remove: 'removed', ban: 'blocked', unban: 'unblocked' }[action];
    audit(group.id, req.user.id, did, m.name);
    if (action === 'approve') notify.user(uid, { groupId: group.id, kind: 'requests', title: `Welcome to ${group.name}`, body: 'A leader accepted your request.', url: `/g/${group.id}` });
    if (action === 'promote') notify.user(uid, { groupId: group.id, kind: 'requests', title: 'You are now a leader', body: group.name, url: `/g/${group.id}` });
    res.json({ ok: true });
  });

  return r;
}
