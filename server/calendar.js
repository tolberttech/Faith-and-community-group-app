import { formatWhen } from './util.js';

const DAY = 86_400_000;

/** Start times of an event between two moments. Liberia has no clock changes, so UTC arithmetic is exact. */
export function occurrences(ev, from, to, max = 200) {
  const out = [];
  const end = Math.min(to, ev.repeat_until ?? Infinity);
  const length = ev.minutes * 60_000;
  if (ev.repeat === 'none') {
    if (ev.starts_at + length > from && ev.starts_at <= to) out.push(ev.starts_at);
  } else if (ev.repeat === 'weekly') {
    const skip = Math.max(0, Math.ceil((from - length - ev.starts_at) / (7 * DAY)));
    for (let t = ev.starts_at + skip * 7 * DAY; t <= end && out.length < max; t += 7 * DAY) if (t + length > from) out.push(t);
  } else {
    const d = new Date(ev.starts_at);
    for (let i = 0; i < 1200 && out.length < max; i++) {
      const next = new Date(ev.starts_at);
      next.setUTCDate(1);
      next.setUTCMonth(d.getUTCMonth() + i);
      const month = next.getUTCMonth();
      next.setUTCDate(d.getUTCDate());
      if (next.getTime() > end && next.getUTCMonth() === month) break;
      if (next.getUTCMonth() !== month) continue; // e.g. no 31st this month
      if (next.getTime() + length > from) out.push(next.getTime());
    }
  }
  return out;
}

export const isOccurrence = (ev, at) => occurrences({ ...ev, minutes: 1 }, at - 1, at, 5).includes(at);

/** Upcoming event cards for one person, soonest first. */
export function upcoming(db, events, userId, { from = Date.now(), days = 60, limit = 100, perEvent = 200 } = {}) {
  const cards = [];
  for (const ev of events) {
    const skips = new Set(db.all('SELECT occurrence FROM event_skips WHERE event_id = ?', ev.id).map((r) => r.occurrence));
    for (const at of occurrences(ev, from, from + days * DAY, perEvent)) cards.push({ ev, at, cancelled: !!ev.cancelled_at || skips.has(at) });
  }
  cards.sort((a, b) => a.at - b.at || a.ev.id - b.ev.id);
  return cards.slice(0, limit).map(({ ev, at, cancelled }) => ({
    id: ev.id, at, minutes: ev.minutes, title: ev.title, place: ev.place, about: ev.about, activity: ev.activity,
    repeat: ev.repeat, cancelled, groupId: ev.group_id, groupName: ev.group_name,
    going: db.one("SELECT COUNT(*) n FROM rsvps WHERE event_id = ? AND occurrence = ? AND answer = 'yes'", ev.id, at).n,
    mine: db.one('SELECT answer FROM rsvps WHERE event_id = ? AND occurrence = ? AND user_id = ?', ev.id, at, userId)?.answer ?? null,
  }));
}

/**
 * Reminders: one the day before for everyone, and one two hours before for people who said yes or maybe.
 * Late runs still send while the reminder is useful; reminders_sent stops repeats.
 */
export function sendReminders(db, notify, now = Date.now()) {
  const events = db.all(
    `SELECT e.*, g.name AS group_name FROM events e JOIN groups g ON g.id = e.group_id
     WHERE e.removed_at IS NULL AND e.cancelled_at IS NULL AND g.status != 'suspended'
       AND e.starts_at <= ? AND (e.repeat != 'none' OR e.starts_at > ?)`, now + DAY, now);
  let sent = 0;
  for (const ev of events) {
    for (const at of occurrences({ ...ev, minutes: 0 }, now, now + DAY)) {
      if (db.one('SELECT 1 FROM event_skips WHERE event_id = ? AND occurrence = ?', ev.id, at)) continue;
      const kind = at - now <= 2 * 3_600_000 ? 'soon' : 'day';
      if (!db.run('INSERT OR IGNORE INTO reminders_sent VALUES (?,?,?)', ev.id, at, kind).changes) continue;
      // Someone who heard about the event minutes ago does not need a "tomorrow" reminder too.
      if (kind === 'day' && ev.created_at > at - DAY) continue;
      const note = { title: `${kind === 'soon' ? 'Starting soon' : 'Coming up'}: ${ev.title}`, body: `${formatWhen(at)}, ${ev.place}. ${ev.group_name}`, url: `/e/${ev.id}/${at}` };
      if (kind === 'day') notify.group(ev.group_id, 'events', note);
      else {
        const people = db.all(
          `SELECT r.user_id AS id FROM rsvps r JOIN memberships m ON m.user_id = r.user_id AND m.group_id = ?
           WHERE r.event_id = ? AND r.occurrence = ? AND r.answer != 'no' AND m.status = 'active' AND m.n_events = 1`, ev.group_id, ev.id, at);
        for (const p of people) notify.user(p.id, { groupId: ev.group_id, kind: 'events', ...note });
      }
      sent++;
    }
  }
  return sent;
}
