import { Router } from 'express';
import { LIMITS } from '../../shared/constants.js';
import { choice, flag, forbidden, int, text } from '../util.js';

export default function postRoutes({ db, limiter, notify, access }) {
  const r = Router();
  const COLS = `p.id, p.kind, p.title, p.body, p.met_at AS metAt, p.next_at AS nextAt, p.pinned, p.urgent, p.created_at AS createdAt,
    p.edited_at AS editedAt, p.group_id AS groupId, p.author_id AS authorId, u.name AS author`;

  const fields = (b) => {
    const kind = choice(b.kind, ['announcement', 'meeting'], 'type');
    const meeting = kind === 'meeting';
    return {
      kind, title: text(b.title, 'Title', { min: 2, max: LIMITS.title }), body: text(b.body, 'Message', { max: LIMITS.body }),
      metAt: meeting ? int(b.metAt, 'Meeting date') : null, nextAt: meeting && b.nextAt ? int(b.nextAt, 'Next meeting date') : null,
      pinned: flag(b.pinned), urgent: meeting ? 0 : flag(b.urgent),
    };
  };

  r.get('/groups/:id/posts', (req, res) => {
    const { group, isLeader } = access.requireMember(req.params.id, req.user.id);
    const kind = choice(req.query.kind, ['announcement', 'meeting'], 'type');
    const before = req.query.before ? int(req.query.before) : null;
    // Pinned posts lead the first page only; later pages walk the rest by id.
    const pinned = before ? [] : db.all(`SELECT ${COLS} FROM posts p JOIN users u ON u.id = p.author_id WHERE p.group_id = ? AND p.kind = ? AND p.pinned = 1 AND p.removed_at IS NULL ORDER BY p.id DESC LIMIT 10`, group.id, kind);
    const rows = db.all(`SELECT ${COLS} FROM posts p JOIN users u ON u.id = p.author_id WHERE p.group_id = ? AND p.kind = ? AND p.pinned = 0 AND p.removed_at IS NULL AND p.id < ? ORDER BY p.id DESC LIMIT 16`, group.id, kind, before ?? Number.MAX_SAFE_INTEGER);
    res.json({ groupName: group.name, isLeader, posts: [...pinned, ...rows.slice(0, 15)], more: rows.length > 15, next: rows[14]?.id ?? null });
  });

  r.get('/posts/:id', (req, res) => {
    const { item, group, isLeader } = access.requireItem('posts', req.params.id, req.user.id);
    res.json({ groupName: group.name, isLeader, post: db.one(`SELECT ${COLS} FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`, item.id) });
  });

  r.post('/groups/:id/posts', (req, res) => {
    const { group } = access.requireMember(req.params.id, req.user.id, { leader: true });
    limiter.hit(`post:${req.user.id}`, 30, 3_600_000);
    const f = fields(req.body);
    const id = db.run('INSERT INTO posts (group_id,author_id,kind,title,body,met_at,next_at,pinned,urgent,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      group.id, req.user.id, f.kind, f.title, f.body, f.metAt, f.nextAt, f.pinned, f.urgent, Date.now()).lastInsertRowid;
    notify.group(group.id, f.kind === 'meeting' ? 'meetings' : 'announcements',
      { title: `${f.urgent ? 'Urgent: ' : ''}${f.title}`, body: group.name, url: `/p/${id}` }, { except: req.user.id, force: !!f.urgent });
    res.status(201).json({ id });
  });

  r.patch('/posts/:id', (req, res) => {
    const { item } = access.requireItem('posts', req.params.id, req.user.id, { leader: true });
    const f = fields({ ...req.body, kind: item.kind });
    db.run('UPDATE posts SET title=?,body=?,met_at=?,next_at=?,pinned=?,urgent=?,edited_at=? WHERE id=?', f.title, f.body, f.metAt, f.nextAt, f.pinned, f.urgent, Date.now(), item.id);
    access.audit(item.group_id, req.user.id, 'edited', f.title);
    res.json({ ok: true });
  });

  r.delete('/posts/:id', (req, res) => {
    const { item, isLeader } = access.requireItem('posts', req.params.id, req.user.id);
    if (!isLeader) throw forbidden();
    db.run('UPDATE posts SET removed_at = ? WHERE id = ?', Date.now(), item.id);
    access.audit(item.group_id, req.user.id, 'removed post', item.title);
    res.json({ ok: true });
  });
  return r;
}
