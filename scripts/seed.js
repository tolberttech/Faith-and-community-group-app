// Fills an EMPTY database with made-up groups and people, for trying the app. Never use on a live server.
import { openDb } from '../server/db.js';
import { hashSecret, readableCode } from '../server/util.js';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
if (process.env.NODE_ENV === 'production') { console.error('Refusing to add sample data in production.'); process.exit(1); }
const db = openDb(process.env.DATA_DIR || './data');
if (db.one('SELECT 1 FROM users')) { console.error('This database already has accounts. Nothing was changed.'); process.exit(1); }

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, now = Date.now();
const pass = await hashSecret('palava-demo-2026');
const at = (days, h, m = 0) => { const d = new Date(now + days * DAY); d.setUTCHours(h, m, 0, 0); return d.getTime(); };
const nextWeekday = (dow, h, m = 0) => { for (let i = 0; i < 8; i++) { const t = at(i, h, m); if (new Date(t).getUTCDay() === dow && t > now) return t; } };

db.tx(() => {
  const people = ['Comfort Weah', 'Moses Kollie', 'Fatu Kamara', 'Ibrahim Sheriff', 'Hawa Dukuly', 'Patience Toe', 'Emmanuel Zeon', 'Musa Konneh', 'Grace Flomo', 'Samuel Gbowee', 'Mariama Bah', 'Joseph Sumo'];
  const id = {};
  people.forEach((name, i) => {
    id[name] = db.run('INSERT INTO users (phone,name,password_hash,county,is_admin,created_at) VALUES (?,?,?,?,?,?)', `+231770000${String(i).padStart(3, '0')}`, name, pass, 'Montserrado', i === 0 ? 1 : 0, now - 90 * DAY).lastInsertRowid;
  });
  const group = (name, type, about, county, town, acts, leader, members, extra = {}) => {
    const g = db.run('INSERT INTO groups (name,type,about,county,town,is_private,approve_joins,invite_code,status,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', name, type, about, county, town, extra.private ?? 0, extra.open ? 0 : 1, readableCode(10), extra.status ?? 'verified', id[leader], now - 60 * DAY).lastInsertRowid;
    acts.forEach((a) => db.run('INSERT INTO group_activities VALUES (?,?)', g, a));
    const add = (n, role, status) => db.run('INSERT INTO memberships (group_id,user_id,role,status,joined_at) VALUES (?,?,?,?,?)', g, id[n], role, status, now - 50 * DAY);
    add(leader, 'leader', 'active');
    members.forEach((n) => add(n, 'member', 'active'));
    (extra.asking ?? []).forEach((n) => add(n, 'member', 'requested'));
    const room = db.run('INSERT INTO rooms (group_id,name,is_main,created_at) VALUES (?,?,1,?)', g, 'Everyone', now).lastInsertRowid;
    db.run('INSERT INTO rooms (group_id,name,leaders_only,created_at) VALUES (?,?,1,?)', g, 'Leaders', now);
    return { g, room };
  };
  const post = (g, who, kind, title, body, age, o = {}) => db.run('INSERT INTO posts (group_id,author_id,kind,title,body,met_at,next_at,pinned,urgent,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', g, id[who], kind, title, body, o.met ?? null, o.next ?? null, o.pinned ?? 0, o.urgent ?? 0, now - age);
  const event = (g, who, title, place, activity, start, minutes, repeat, about = '') => db.run('INSERT INTO events (group_id,author_id,title,about,place,activity,starts_at,minutes,repeat,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', g, id[who], title, about, place, activity, start, minutes, repeat, now - 20 * DAY).lastInsertRowid;
  const prayer = (g, who, body, age, o = {}) => db.run('INSERT INTO prayers (group_id,author_id,body,anonymous,leaders_only,created_at,answered_at) VALUES (?,?,?,?,?,?,?)', g, id[who], body, o.anon ?? 0, o.leaders ?? 0, now - age, o.answered ?? null).lastInsertRowid;
  const say = (room, who, body, age) => db.run('INSERT INTO messages (room_id,author_id,body,client_id,created_at) VALUES (?,?,?,?,?)', room, id[who], body, readableCode(12), now - age);

  const c = group('New Hope Community Church', 'church', 'A church family in Red Light. All are welcome.', 'Montserrado', 'Paynesville, Red Light', ['worship', 'music', 'youth', 'scripture'], 'Moses Kollie', ['Comfort Weah', 'Patience Toe', 'Emmanuel Zeon', 'Grace Flomo', 'Samuel Gbowee'], { asking: ['Joseph Sumo'] });
  post(c.g, 'Moses Kollie', 'announcement', 'Rice and oil for flood families', 'We are collecting rice, oil and clean clothes for families in Clara Town. Bring them on Sunday, or call Sister Patience to pick up.', 2 * DAY);
  post(c.g, 'Moses Kollie', 'meeting', 'Building committee', 'We agreed to buy 40 sheets of zinc.\nBrother Emmanuel will get three prices by Friday.\nThe choir needs a new practice day while the hall is closed.', DAY, { met: at(-1, 0), next: at(13, 17) });
  post(c.g, 'Moses Kollie', 'announcement', 'Roof repair starts Monday', 'The front half of the hall will be closed from Monday to Thursday. Bible study moves to Sister Grace\'s porch.\n\nIf you can carry blocks, come at 7 in the morning with gloves.', 3 * HOUR, { pinned: 1 });
  const e = event(c.g, 'Moses Kollie', 'Sunday service', 'Church hall, Red Light', 'worship', nextWeekday(0, 9), 150, 'weekly', 'Children meet in the side room from 9:30.');
  event(c.g, 'Moses Kollie', 'Choir practice', 'Sister Grace\'s porch', 'music', nextWeekday(4, 18), 90, 'weekly');
  ['Patience Toe', 'Grace Flomo', 'Samuel Gbowee'].forEach((n) => db.run('INSERT INTO rsvps VALUES (?,?,?,?)', e, nextWeekday(0, 9), id[n], 'yes'));
  prayer(c.g, 'Grace Flomo', 'My mother is home from the hospital. Thank you all.', 6 * DAY, { answered: now - DAY });
  prayer(c.g, 'Samuel Gbowee', 'I have been out of work for two months. Please remember my family.', DAY, { anon: 1 });
  const p = prayer(c.g, 'Patience Toe', 'My son starts at the new school in Gbarnga this week. Please pray that he settles well.', 5 * HOUR);
  ['Moses Kollie', 'Grace Flomo', 'Comfort Weah'].forEach((n) => db.run('INSERT INTO prayer_marks VALUES (?,?)', p, id[n]));
  say(c.room, 'Moses Kollie', 'Good morning family. Who can help carry blocks on Monday?', 26 * HOUR);
  say(c.room, 'Emmanuel Zeon', 'I will come with my cousin. We can bring one wheelbarrow.', 25 * HOUR);
  say(c.room, 'Grace Flomo', 'Choir, we meet at my place on Thursday, 6 o\'clock.', 3 * HOUR);
  say(c.room, 'Patience Toe', 'I will bring water and bread for the workers.', 40 * MIN);

  const m = group('Masjid An-Nur', 'mosque', 'Daily prayers, Quran classes and support for families.', 'Lofa', 'Voinjama', ['worship', 'scripture', 'children', 'outreach'], 'Ibrahim Sheriff', ['Hawa Dukuly', 'Musa Konneh', 'Mariama Bah', 'Fatu Kamara']);
  event(m.g, 'Ibrahim Sheriff', 'Jumu\'ah prayer', 'Masjid An-Nur, Voinjama', 'worship', nextWeekday(5, 13), 60, 'weekly');
  event(m.g, 'Ibrahim Sheriff', 'Children\'s Quran class', 'Classroom behind the mosque', 'children', nextWeekday(6, 10), 90, 'weekly');
  post(m.g, 'Ibrahim Sheriff', 'announcement', 'Well pump is working again', 'The new pump was fitted yesterday. Please let the elders and children draw water first.', 9 * HOUR);
  prayer(m.g, 'Hawa Dukuly', 'Please make dua for my sister, who is travelling to Conakry tomorrow.', 4 * HOUR);
  say(m.room, 'Ibrahim Sheriff', 'As-salamu alaykum. The pump is fixed.', 9 * HOUR);

  const y = group('Sinkor Youth for Peace', 'community', 'Young people of every faith. We clean, play and talk together.', 'Montserrado', 'Sinkor, 12th Street', ['youth', 'peace', 'cleanup', 'sports'], 'Fatu Kamara', ['Moses Kollie', 'Musa Konneh', 'Joseph Sumo', 'Comfort Weah'], { open: 1 });
  event(y.g, 'Fatu Kamara', 'Beach clean-up', '12th Street beach', 'cleanup', at(3, 7, 30), 180, 'none', 'Bring a bag, a hat and water.');
  post(y.g, 'Fatu Kamara', 'announcement', 'Football final moved to 4 o\'clock', 'The field is used until 3:30, so the final starts at 4. Same place.', 5 * HOUR, { urgent: 1 });

  group('Ganta Women\'s Susu', 'community', 'We save together every week and help each other start small businesses.', 'Nimba', 'Ganta', ['women', 'savings', 'farming'], 'Patience Toe', ['Hawa Dukuly']);
  group('Buchanan Morning Prayer Band', 'prayer', 'We meet at dawn to pray for our city.', 'Grand Bassa', 'Buchanan', ['worship', 'women'], 'Grace Flomo', ['Joseph Sumo']);
  group('Harper Elders Circle', 'community', 'Elders who help neighbours settle disagreements.', 'Maryland', 'Harper', ['peace', 'men'], 'Samuel Gbowee', [], { status: 'pending' });
});
console.log(`Sample data added. Every sample account uses the password: palava-demo-2026
  Admin:   0770 000 000  (Comfort Weah)
  Leader:  0770 000 001  (Moses Kollie, church)   0770 000 003  (Ibrahim Sheriff, mosque)
  Member:  0770 000 005  (Patience Toe)`);
db.close();
