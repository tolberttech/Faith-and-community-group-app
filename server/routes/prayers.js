import { Router } from 'express';
import { PRAYER_WORDS } from '../../shared/constants.js';
import { flag, forbidden, int, text } from '../util.js';

export default function prayerRoutes({ db, limiter, notify, access }) {
  const r = Router();

  r.get('/groups/:id/prayers', (req, res) => {
    const { group, isLeader } = access.requireMember(req.params.id, req.user.id);
    const before = req.query.before ? int(req.query.before) : Number.MAX_SAFE_INTEGER;
    const me = req.user.id;
    const rows = db.all(
      `SELECT p.*, u.name, (SELECT COUNT(*) FROM prayer_marks k WHERE k.prayer_id = p.id) AS marks,
         EXISTS (SELECT 1 FROM prayer_marks k WHERE k.prayer_id = p.id AND k.user_id = ?) AS marked
       FROM prayers p JOIN users u ON u.id = p.author_id
       WHERE p.group_id = ? AND p.removed_at IS NULL AND p.id < ? AND (p.leaders_only = 0 OR ? OR p.author_id = ?) ORDER BY p.id DESC LIMIT 21`, me, group.id, before, isLeader ? 1 : 0, me);
    res.json({
      groupName: group.name, type: group.type, isLeader, more: rows.length > 20,
      prayers: rows.slice(0, 20).map((p) => ({
        // An anonymous author's name and id never leave the server, not even for leaders.
        id: p.id, body: p.body, author: p.anonymous ? null : p.name, mine: p.author_id === me, leadersOnly: !!p.leaders_only,
        createdAt: p.created_at, answered: !!p.answered_at, marks: p.marks, marked: !!p.marked,
      })),
    });
  });

  r.post('/groups/:id/prayers', (req, res) => {
    const { group, m } = access.requireMember(req.params.id, req.user.id);
    access.requireVoice(m);
    limiter.hit(`prayer:${req.user.id}`, 10, 3_600_000);
    const leadersOnly = flag(req.body.leadersOnly);
    const id = db.run('INSERT INTO prayers (group_id,author_id,body,anonymous,leaders_only,created_at) VALUES (?,?,?,?,?,?)',
      group.id, req.user.id, text(req.body.body, 'Your request', { min: 3, max: 1000 }), flag(req.body.anonymous), leadersOnly, Date.now()).lastInsertRowid;
    // No details in the notice: it may show on a locked screen.
    notify.group(group.id, 'prayers', { title: `New ${PRAYER_WORDS[group.type].one.toLowerCase()}`, body: group.name, url: `/g/${group.id}/prayers` }, { except: req.user.id, leadersOnly: !!leadersOnly });
    res.status(201).json({ id });
  });

  r.post('/prayers/:id/mark', (req, res) => {
    const { item } = access.requireItem('prayers', req.params.id, req.user.id);
    if (req.body.on === false) db.run('DELETE FROM prayer_marks WHERE prayer_id = ? AND user_id = ?', item.id, req.user.id);
    else db.run('INSERT OR IGNORE INTO prayer_marks VALUES (?,?)', item.id, req.user.id);
    res.json({ ok: true });
  });

  r.post('/prayers/:id/answered', (req, res) => {
    const { item } = access.requireItem('prayers', req.params.id, req.user.id);
    if (item.author_id !== req.user.id) throw forbidden();
    db.run('UPDATE prayers SET answered_at = ? WHERE id = ?', req.body.on === false ? null : Date.now(), item.id);
    res.json({ ok: true });
  });

  r.delete('/prayers/:id', (req, res) => {
    const { item, isLeader } = access.requireItem('prayers', req.params.id, req.user.id);
    const mine = item.author_id === req.user.id;
    if (!mine && !isLeader) throw forbidden();
    db.run('UPDATE prayers SET removed_at = ? WHERE id = ?', Date.now(), item.id);
    if (!mine) access.audit(item.group_id, req.user.id, 'removed a request');
    res.json({ ok: true });
  });
  return r;
}
