import { HttpError, forbidden, int, notFound } from './util.js';

/**
 * The single place that decides who may see a group's content.
 * Platform admins get no special access here: they see reported items, not private conversations.
 */
export function createAccess(db) {
  const membership = (groupId, userId) =>
    db.one("SELECT * FROM memberships WHERE group_id = ? AND user_id = ? AND status = 'active'", groupId, userId);

  function requireMember(groupId, userId, { leader = false } = {}) {
    const group = db.one('SELECT * FROM groups WHERE id = ?', int(groupId, 'Group'));
    const m = group && membership(group.id, userId);
    // Same answer for "missing" and "private", so private groups cannot be probed for.
    if (!m) throw notFound('This group is not available to you.');
    if (group.status === 'suspended') throw new HttpError(403, 'The safety team has paused this group.', 'group_suspended');
    if (leader && m.role !== 'leader') throw forbidden('Only group leaders can do that.');
    return { group, m, isLeader: m.role === 'leader' };
  }

  function requireVoice(m) {
    if (m.muted_until > Date.now()) throw forbidden('A leader has muted you in this group for now. You can still read everything.');
  }

  function requireRoom(roomId, userId) {
    const room = db.one('SELECT * FROM rooms WHERE id = ? AND closed_at IS NULL', int(roomId, 'Chat'));
    if (!room) throw notFound('This chat is not available to you.');
    const access = requireMember(room.group_id, userId);
    if (room.leaders_only && !access.isLeader) throw notFound('This chat is not available to you.');
    return { room, ...access };
  }

  /** Loads a row (post, event, ...) and checks the caller is in its group. */
  function requireItem(table, id, userId, opts) {
    const item = db.one(`SELECT * FROM ${table} WHERE id = ? AND removed_at IS NULL`, int(id, 'Item'));
    if (!item) throw notFound('This was removed or does not exist.');
    const access = requireMember(item.group_id, userId, opts);
    if (item.leaders_only && !access.isLeader && (item.author_id ?? item.uploader_id) !== userId) throw notFound('This was removed or does not exist.');
    return { item, ...access };
  }

  const audit = (groupId, actorId, action, detail = '') =>
    db.run('INSERT INTO audit (group_id, actor_id, action, detail, created_at) VALUES (?,?,?,?,?)', groupId, actorId, action, detail.slice(0, 300), Date.now());

  return { membership, requireMember, requireVoice, requireRoom, requireItem, audit };
}
