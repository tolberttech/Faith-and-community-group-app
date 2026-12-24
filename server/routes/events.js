import { Router } from 'express';
import { ACTIVITIES, LIMITS, REPEATS } from '../../shared/constants.js';
import { isOccurrence, upcoming } from '../calendar.js';
import { bad, choice, flag, formatWhen, int, notFound, text } from '../util.js';

export default function eventRoutes({ db, limiter, notify, access }) {
  const r = Router();

  const fields = (b) => {
    const startsAt = int(b.startsAt, 'Date and time');
    const repeat = choice(b.repeat ?? 'none', REPEATS, 'repeat option');
    const minutes = int(b.minutes ?? 60, 'Length');
    if (minutes < 5 || minutes > 7 * 1440) throw bad('Choose how long the event lasts.');
    if (startsAt > Date.now() + 3 * 366 * 86_400_000) throw bad('Check the year. That date is too far away.');
    return {
      title: text(b.title, 'Event name', { min: 2, max: LIMITS.title }), about: text(b.about, 'Details', { min: 0, max: LIMITS.body }),
      place: text(b.place, 'Place', { min: 2, max: 120 }), activity: b.activity ? choice(b.activity, ACTIVITIES, 'activity') : null, startsAt, minutes, repeat,
    };
  };
  const occurrence = (ev, value) => {
    const at = int(value, 'Date');
    if (!isOccurrence(ev, at)) throw notFound('This event is not on that date any more.');
    return at;
  };

  r.get('/events', (req, res) => {
    const events = db.all(
      `SELECT e.*, g.name AS group_name FROM events e JOIN groups g ON g.id = e.group_id JOIN memberships m ON m.group_id = g.id
       WHERE m.user_id = ? AND m.status = 'active' AND g.status != 'suspended' AND e.removed_at IS NULL`, req.user.id);
    res.json({ events: upcoming(db, events, req.user.id, { days: 60, limit: 60, perEvent: 9 }) });
  });

  r.get('/groups/:id/events', (req, res) => {
    const { group, isLeader } = access.requireMember(req.params.id, req.user.id);
    const events = db.all('SELECT *, ? AS group_name FROM events WHERE group_id = ? AND removed_at IS NULL', group.name, group.id);
    res.json({ groupName: group.name, isLeader, events: upcoming(db, events, req.user.id, { days: 180, limit: 40, perEvent: 5 }) });
  });

  r.get('/events/:id/:at', (req, res) => {
    const { item, group, isLeader } = access.requireItem('events', req.params.id, req.user.id);
    const at = occurrence(item, req.params.at);
    const event = upcoming(db, [{ ...item, group_name: group.name }], req.user.id, { from: at - 1, days: 0.001 }).find((e) => e.at === at);
    // Names of who is coming go to leaders only; members see the number.
    const people = isLeader ? db.all('SELECT u.name, r.answer FROM rsvps r JOIN users u ON u.id = r.user_id WHERE r.event_id = ? AND r.occurrence = ? ORDER BY u.name COLLATE NOCASE', item.id, at) : undefined;
    res.json({ event: { ...event, startsAt: item.starts_at, allCancelled: !!item.cancelled_at }, isLeader, people });
  });

  r.post('/groups/:id/events', (req, res) => {
    const { group } = access.requireMember(req.params.id, req.user.id, { leader: true });
    limiter.hit(`event:${req.user.id}`, 40, 3_600_000);
    const f = fields(req.body);
    if (f.startsAt < Date.now() && f.repeat === 'none') throw bad('Choose a date and time that has not passed.');
    const id = db.run('INSERT INTO events (group_id,author_id,title,about,place,activity,starts_at,minutes,repeat,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      group.id, req.user.id, f.title, f.about, f.place, f.activity, f.startsAt, f.minutes, f.repeat, Date.now()).lastInsertRowid;
    notify.group(group.id, 'events', { title: `New event: ${f.title}`, body: `${formatWhen(f.startsAt)}, ${f.place}. ${group.name}`, url: `/e/${id}/${f.startsAt}` }, { except: req.user.id });
    res.status(201).json({ id, at: f.startsAt });
  });

  r.patch('/events/:id', (req, res) => {
    const { item, group } = access.requireItem('events', req.params.id, req.user.id, { leader: true });
    const f = fields(req.body);
    const moved = f.startsAt !== item.starts_at || f.repeat !== item.repeat;
    db.tx(() => {
      db.run('UPDATE events SET title=?,about=?,place=?,activity=?,starts_at=?,minutes=?,repeat=? WHERE id=?', f.title, f.about, f.place, f.activity, f.startsAt, f.minutes, f.repeat, item.id);
      if (moved) { // answers were for the old time
        db.run('DELETE FROM rsvps WHERE event_id = ? AND occurrence > ?', item.id, Date.now());
        db.run('DELETE FROM event_skips WHERE event_id = ?', item.id);
      }
      access.audit(group.id, req.user.id, 'changed event', f.title);
    });
    if (moved || f.place !== item.place) notify.group(group.id, 'events', { title: `Changed: ${f.title}`, body: `Now ${formatWhen(f.startsAt)}, ${f.place}. ${group.name}`, url: `/e/${item.id}/${f.startsAt}` }, { except: req.user.id });
    res.json({ ok: true, at: f.startsAt });
  });

  r.post('/events/:id/cancel', (req, res) => {
    const { item, group } = access.requireItem('events', req.params.id, req.user.id, { leader: true });
    const at = occurrence(item, req.body.at);
    const all = item.repeat === 'none' || flag(req.body.all);
    const changed = all ? db.run('UPDATE events SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL', Date.now(), item.id).changes
      : db.run('INSERT OR IGNORE INTO event_skips VALUES (?,?)', item.id, at).changes;
    if (changed) {
      access.audit(group.id, req.user.id, 'cancelled event', item.title);
      // Always sent: nobody should travel to something that is not happening.
      notify.group(group.id, 'events', { title: `Cancelled: ${item.title}`, body: `${all && item.repeat !== 'none' ? 'All dates' : formatWhen(at)}. ${group.name}`, url: `/e/${item.id}/${at}` }, { except: req.user.id, force: true });
    }
    res.json({ ok: true });
  });

  r.post('/events/:id/rsvp', (req, res) => {
    const { item } = access.requireItem('events', req.params.id, req.user.id);
    const at = occurrence(item, req.body.at);
    db.run('INSERT INTO rsvps VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET answer = excluded.answer', item.id, at, req.user.id, choice(req.body.answer, ['yes', 'maybe', 'no'], 'answer'));
    res.json({ ok: true });
  });

  r.delete('/events/:id', (req, res) => {
    const { item } = access.requireItem('events', req.params.id, req.user.id, { leader: true });
    db.run('UPDATE events SET removed_at = ? WHERE id = ?', Date.now(), item.id);
    access.audit(item.group_id, req.user.id, 'removed event', item.title);
    res.json({ ok: true });
  });
  return r;
}
