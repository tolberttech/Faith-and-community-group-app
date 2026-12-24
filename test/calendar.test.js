import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { isOccurrence, occurrences, sendReminders } from '../server/calendar.js';
import { start } from './helpers.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const ev = (iso, repeat, minutes = 60) => ({ starts_at: Date.parse(iso), repeat, minutes, repeat_until: null });
const iso = (list) => list.map((t) => new Date(t).toISOString().slice(0, 16));

it('weekly events keep their day and time for years', () => {
  const e = ev('2024-01-07T09:00Z', 'weekly');
  assert.deepEqual(iso(occurrences(e, Date.parse('2026-12-20T00:00Z'), Date.parse('2027-01-04T00:00Z'))), ['2026-12-20T09:00', '2026-12-27T09:00', '2027-01-03T09:00']);
});
it('monthly events skip months without that date', () => {
  const e = ev('2026-12-31T18:00Z', 'monthly');
  assert.deepEqual(iso(occurrences(e, Date.parse('2026-12-01T00:00Z'), Date.parse('2027-05-31T23:00Z'))), ['2026-12-31T18:00', '2027-01-31T18:00', '2027-03-31T18:00', '2027-05-31T18:00']);
});
it('an event that is happening now still shows, and only real dates count', () => {
  const e = ev('2026-12-20T09:00Z', 'weekly', 120);
  assert.equal(occurrences(e, Date.parse('2026-12-27T10:30Z'), Date.parse('2026-12-28T00:00Z')).length, 1);
  assert.equal(isOccurrence(e, Date.parse('2026-12-27T09:00Z')), true);
  assert.equal(isOccurrence(e, Date.parse('2026-12-27T10:00Z')), false);
  assert.equal(isOccurrence(e, Date.parse('2026-12-13T09:00Z')), false);
});

let s;
before(async () => { s = await start(); });
after(() => s.stop());
it('reminds everyone the day before, then people who are coming, once each, and never for cancelled dates', async () => {
  const [lead, yes, silent] = [await s.person('Lee Leader'), await s.person('Yes Person'), await s.person('Silent Person')];
  const g = await s.group(lead); await g.add(yes); await g.add(silent);
  const startsAt = Date.now() + 3 * DAY;
  const { id } = (await lead.post(`/groups/${g.id}/events`, { title: 'Clean-up', place: 'Beach', minutes: 60, startsAt, repeat: 'weekly' })).data;
  await yes.post(`/events/${id}/rsvp`, { at: startsAt, answer: 'yes' });
  const count = async (p, word) => (await p.get('/notifications')).data.items.filter((n) => n.title.startsWith(word)).length;
  const { db, notify } = s.ctx;
  sendReminders(db, notify, startsAt - 30 * HOUR); assert.equal(await count(silent, 'Coming up'), 0);
  sendReminders(db, notify, startsAt - 23 * HOUR); sendReminders(db, notify, startsAt - 22 * HOUR);
  assert.equal(await count(silent, 'Coming up'), 1);
  sendReminders(db, notify, startsAt - HOUR); sendReminders(db, notify, startsAt - HOUR / 2);
  assert.deepEqual([await count(yes, 'Starting soon'), await count(silent, 'Starting soon')], [1, 0]);
  await lead.post(`/events/${id}/cancel`, { at: startsAt + 7 * DAY });
  sendReminders(db, notify, startsAt + 7 * DAY - 20 * HOUR);
  assert.equal(await count(silent, 'Coming up'), 1);
});
