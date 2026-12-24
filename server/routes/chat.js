import { Router } from 'express';
import { LIMITS } from '../../shared/constants.js';
import { HttpError, bad, flag, forbidden, int, text } from '../util.js';

const streamsOf = new WeakMap();

export default function chatRoutes(ctx) {
  const { db, limiter, notify, access } = ctx;
  const r = Router();
  const streams = new Map(); // room id -> Set of open connections
  streamsOf.set(ctx, streams);

  const COLS = `x.id, x.body, x.client_id AS cid, x.created_at AS at, x.author_id AS authorId, u.name AS author, x.removed_at IS NOT NULL AS removed`;
  const shape = (x) => ({ ...x, removed: !!x.removed, body: x.removed ? '' : x.body });

  function publish(roomId, data) {
    for (const s of streams.get(roomId) ?? []) {
      // Rights are checked again for every message, so removing or logging out someone works at once.
      try {
        if (!db.one("SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND u.status = 'active'", s.sessionId)) throw 0;
        access.requireRoom(roomId, s.userId);
        s.res.write(`data: ${JSON.stringify(data)}\n\n`);
      } catch { s.res.end(); }
    }
  }
  ctx.publish = publish;

  r.get('/groups/:id/rooms', (req, res) => {
    const { group, isLeader } = access.requireMember(req.params.id, req.user.id);
    const rooms = db.all(
      `SELECT ro.id, ro.name, ro.leaders_only AS leadersOnly, ro.is_main AS isMain,
         (SELECT COUNT(*) FROM messages x JOIN memberships m ON m.group_id = ro.group_id AND m.user_id = ? WHERE x.room_id = ro.id AND x.removed_at IS NULL AND x.author_id != ? AND x.created_at >= m.joined_at
            AND x.id > COALESCE((SELECT last_id FROM room_reads WHERE room_id = ro.id AND user_id = ?), 0)) AS unread
       FROM rooms ro WHERE ro.group_id = ? AND ro.closed_at IS NULL AND (ro.leaders_only = 0 OR ?) ORDER BY ro.is_main DESC, ro.id`, req.user.id, req.user.id, req.user.id, group.id, isLeader ? 1 : 0);
    for (const room of rooms) {
      const last = db.one('SELECT x.body, x.created_at AS at, u.name FROM messages x JOIN users u ON u.id = x.author_id WHERE x.room_id = ? AND x.removed_at IS NULL ORDER BY x.id DESC LIMIT 1', room.id);
      room.last = last ? { at: last.at, text: `${last.name.split(' ')[0]}: ${last.body.slice(0, 70)}` } : null;
    }
    res.json({ groupName: group.name, isLeader, rooms });
  });

  r.post('/groups/:id/rooms', (req, res) => {
    const { group } = access.requireMember(req.params.id, req.user.id, { leader: true });
    if (db.one('SELECT COUNT(*) n FROM rooms WHERE group_id = ? AND closed_at IS NULL', group.id).n >= 20) throw bad('A group can have up to 20 chats.');
    const name = text(req.body.name, 'Chat name', { min: 2, max: 40 });
    const id = db.run('INSERT INTO rooms (group_id,name,leaders_only,created_at) VALUES (?,?,?,?)', group.id, name, flag(req.body.leadersOnly), Date.now()).lastInsertRowid;
    access.audit(group.id, req.user.id, 'opened chat', name);
    res.status(201).json({ id });
  });

  r.delete('/rooms/:id', (req, res) => {
    const { room, isLeader } = access.requireRoom(req.params.id, req.user.id);
    if (!isLeader) throw forbidden();
    if (room.is_main) throw bad('The main chat cannot be closed.');
    db.run('UPDATE rooms SET closed_at = ? WHERE id = ?', Date.now(), room.id);
    access.audit(room.group_id, req.user.id, 'closed chat', room.name);
    for (const s of streams.get(room.id) ?? []) s.res.end();
    res.json({ ok: true });
  });

  r.get('/rooms/:id/messages', (req, res) => {
    const { room, group, m, isLeader } = access.requireRoom(req.params.id, req.user.id);
    const after = req.query.after ? int(req.query.after) : null;
    const before = req.query.before ? int(req.query.before) : Number.MAX_SAFE_INTEGER;
    const rows = after != null
      ? db.all(`SELECT ${COLS} FROM messages x JOIN users u ON u.id = x.author_id WHERE x.room_id = ? AND x.id > ? ORDER BY x.id LIMIT 101`, room.id, after)
      : db.all(`SELECT ${COLS} FROM messages x JOIN users u ON u.id = x.author_id WHERE x.room_id = ? AND x.id < ? ORDER BY x.id DESC LIMIT 31`, room.id, before);
    const size = after != null ? 100 : 30;
    const page = rows.slice(0, size).map(shape);
    if (after == null) page.reverse();
    res.json({
      room: { id: room.id, name: room.name, leadersOnly: !!room.leaders_only, isMain: !!room.is_main, groupId: group.id, groupName: group.name },
      isLeader, mutedUntil: m.muted_until > Date.now() ? m.muted_until : 0, messages: page, more: rows.length > size,
    });
  });

  r.post('/rooms/:id/read', (req, res) => {
    const { room } = access.requireRoom(req.params.id, req.user.id);
    db.run('INSERT INTO room_reads VALUES (?,?,?) ON CONFLICT DO UPDATE SET last_id = MAX(last_id, excluded.last_id)', room.id, req.user.id, int(req.body.lastId, 'Message'));
    res.json({ ok: true });
  });

  r.post('/rooms/:id/messages', (req, res) => {
    const { room, group, m } = access.requireRoom(req.params.id, req.user.id);
    access.requireVoice(m);
    const cid = text(req.body.cid, 'Message key', { min: 8, max: 64 });
    const find = () => db.one(`SELECT ${COLS}, x.room_id AS roomId FROM messages x JOIN users u ON u.id = x.author_id WHERE x.author_id = ? AND x.client_id = ?`, req.user.id, cid);
    const again = find();
    if (again) {
      if (again.roomId !== room.id) throw bad('Please write the message again.');
      return res.json({ message: shape(again) });
    }
    limiter.hit(`chat:${req.user.id}`, 20, 60_000, 'You are sending messages very fast. Please wait a minute.');
    const body = text(req.body.body, 'Message', { max: LIMITS.message });
    db.run('INSERT INTO messages (room_id,author_id,body,client_id,created_at) VALUES (?,?,?,?,?)', room.id, req.user.id, body, cid, Date.now());
    const message = shape(find());
    publish(room.id, { message });
    notify.chat(room, `${group.name}: ${room.name}`, `${req.user.name} sent a message`, req.user.id);
    res.status(201).json({ message });
  });

  r.delete('/messages/:id', (req, res) => {
    const x = db.one('SELECT * FROM messages WHERE id = ? AND removed_at IS NULL', int(req.params.id, 'Message'));
    if (!x) throw new HttpError(404, 'This message was already removed.');
    const { room, isLeader } = access.requireRoom(x.room_id, req.user.id);
    if (x.author_id !== req.user.id && !isLeader) throw forbidden();
    db.run('UPDATE messages SET removed_at = ? WHERE id = ?', Date.now(), x.id);
    if (x.author_id !== req.user.id) access.audit(room.group_id, req.user.id, 'removed a chat message', `in ${room.name}`);
    publish(room.id, { removed: x.id });
    res.json({ ok: true });
  });

  r.get('/rooms/:id/stream', (req, res) => {
    const { room } = access.requireRoom(req.params.id, req.user.id);
    const set = streams.get(room.id) ?? new Set();
    if ([...set].filter((s) => s.userId === req.user.id).length >= 5) throw new HttpError(429, 'This chat is open in too many places.');
    streams.set(room.id, set);
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.write('retry: 5000\n\n');
    const s = { res, userId: req.user.id, sessionId: req.session.id };
    set.add(s);
    const beat = setInterval(() => res.write(':\n\n'), 45_000);
    res.on('close', () => {
      clearInterval(beat);
      set.delete(s);
      if (!set.size && streams.get(room.id) === set) streams.delete(room.id);
    });
  });
  return r;
}

chatRoutes.closeAll = (ctx) => {
  for (const set of streamsOf.get(ctx)?.values() ?? []) for (const s of set) s.res.end();
};
