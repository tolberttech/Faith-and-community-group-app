import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { start } from './helpers.js';

let s, admin, lead, mem, out;
before(async () => {
  s = await start();
  [admin, lead, mem, out] = [await s.person('Ada Admin', { admin: true }), await s.person('Lee Leader'), await s.person('Mia Member'), await s.person('Otis Outsider')];
});
after(() => s.stop());
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const HOUR = 3_600_000;

describe('accounts', () => {
  it('accepts a number typed in any common way', async () => {
    const c = s.client();
    ok(await c.post('/auth/login', { phone: '+231 ' + mem.phone.slice(1), password: 'three small goats' }));
    ok(await c.post('/auth/login', { phone: '231' + mem.phone.slice(1), password: 'three small goats' }));
    ok(await c.post('/auth/login', { phone: mem.phone, password: 'wrong' }), 401);
  });
  it('refuses easy passwords and used numbers', async () => {
    const c = s.client();
    for (const password of ['short', '12345678', 'aaaaaaaaa', '0886555444']) ok(await c.post('/auth/signup', { name: 'Test', phone: '0886555444', password }), 400);
    ok(await c.post('/auth/signup', { name: 'Test', phone: mem.phone, password: 'three small goats' }), 409);
  });
  it('blocks requests from other sites and from logged-out people', async () => {
    const res = await fetch(`${s.base}/api/groups`, { method: 'POST', headers: { cookie: lead.cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 403);
    for (const url of ['/home', '/search', '/events', '/notifications', '/admin']) ok(await s.client().get(url), 401);
  });
  it('locks out guessing', async () => {
    const p = await s.person('Guess Target');
    const c = s.client();
    let last;
    for (let i = 0; i < 9; i++) last = await c.post('/auth/login', { phone: p.phone, password: 'nope' });
    ok(last, 429);
  });
  it('resets with the recovery code once, and logs other phones out', async () => {
    const p = await s.person('Forgot Ful');
    const c = s.client();
    ok(await c.post('/auth/reset', { phone: p.phone, code: 'WRONGCODE', newPassword: 'four small goats' }), 403);
    const r = ok(await c.post('/auth/reset', { phone: p.phone, code: p.recovery.toLowerCase(), newPassword: 'four small goats' }));
    assert.notEqual(r.recoveryCode, p.recovery);
    assert.equal(ok(await p.get('/me')).me, null);
    ok(await s.client().post('/auth/reset', { phone: p.phone, code: p.recovery, newPassword: 'five small goats' }), 403);
  });
  it('deletes an account and what it said, but protects a group from losing its only leader', async () => {
    const [a, b] = [await s.person('Only Leader'), await s.person('Second Person')];
    const g = await s.group(a);
    await g.add(b);
    ok(await a.post('/me/delete', { password: 'three small goats' }), 409);
    ok(await b.post('/me/delete', { password: 'bad' }), 403);
    const room = ok(await b.get(`/groups/${g.id}/rooms`)).rooms[0].id;
    ok(await b.post(`/rooms/${room}/messages`, { body: 'my words', cid: 'delete-me-1' }), 201);
    ok(await b.post('/me/delete', { password: 'three small goats' }));
    const messages = ok(await a.get(`/rooms/${room}/messages`)).messages;
    assert.equal(messages[0].body, '');
    assert.equal(messages[0].author, 'Deleted member');
    ok(await s.client().post('/auth/login', { phone: b.phone, password: 'three small goats' }), 401);
  });
});

describe('finding and joining groups', () => {
  it('searches by name, place and activity, and hides unchecked and private groups', async () => {
    await s.group(lead, { name: 'Zorzor Farmers', type: 'community', town: 'Zorzor', county: 'Lofa', activities: ['farming', 'savings'] });
    await s.group(lead, { name: 'Zorzor Hidden', type: 'community', town: 'Zorzor', isPrivate: true });
    await s.group(lead, { name: 'Zorzor Unchecked', type: 'community', town: 'Zorzor' }, { verified: false });
    const names = async (q) => ok(await out.get(`/search?${q}`)).groups.map((g) => g.name);
    assert.deepEqual(await names('q=zorzor'), ['Zorzor Farmers']);
    assert.deepEqual(await names('q=susu lofa'), ['Zorzor Farmers']);
    assert.deepEqual(await names('activity=farming&county=Lofa'), ['Zorzor Farmers']);
    assert.deepEqual(await names('activity=farming&county=Bomi'), []);
    assert.deepEqual(await names('q=%25'), []);
    ok(await out.get('/search?county=Atlantis'), 400);
  });
  it('asks a leader first, then lets the person in', async () => {
    const g = await s.group(lead);
    assert.equal(ok(await mem.post(`/groups/${g.id}/join`)).status, 'requested');
    ok(await mem.get(`/groups/${g.id}/posts?kind=announcement`), 404);
    assert.equal(ok(await lead.get('/notifications')).items[0].title, 'Mia Member wants to join');
    ok(await mem.post(`/groups/${g.id}/members/${mem.id}`, { action: 'approve' }), 404);
    ok(await lead.post(`/groups/${g.id}/members/${mem.id}`, { action: 'approve' }));
    ok(await mem.get(`/groups/${g.id}/posts?kind=announcement`));
  });
  it('private groups look the same as missing ones, and old invite links stop working', async () => {
    const g = await s.group(lead, { isPrivate: true });
    const [a, b] = [await out.get(`/groups/${g.id}`), await out.get('/groups/999999')];
    ok(a, 404); assert.deepEqual(a.data, b.data);
    ok(await out.post(`/groups/${g.id}/join`), 404);
    ok(await lead.post(`/groups/${g.id}/invite`));
    ok(await g.add(out), 404);
  });
  it('sends a renamed group back for checking', async () => {
    const g = await s.group(lead);
    assert.equal(ok(await lead.patch(`/groups/${g.id}`, { about: 'New words' })).status, 'verified');
    assert.equal(ok(await lead.patch(`/groups/${g.id}`, { name: 'Some Famous Church' })).status, 'pending');
    ok(await out.get(`/groups/${g.id}`), 404);
  });
});

describe('inside a group', () => {
  let g, room, leadersRoom;
  before(async () => {
    g = await s.group(lead);
    ok(await g.add(mem));
    const rooms = ok(await lead.get(`/groups/${g.id}/rooms`)).rooms;
    room = rooms.find((r) => r.isMain).id;
    leadersRoom = rooms.find((r) => r.leadersOnly).id;
  });

  it('outsiders, admins included, cannot reach any content', async () => {
    const post = ok(await lead.post(`/groups/${g.id}/posts`, { kind: 'announcement', title: 'Hello', body: 'World' }), 201).id;
    for (const who of [out, admin]) {
      for (const url of [`/posts/${post}`, `/groups/${g.id}/posts?kind=announcement`, `/groups/${g.id}/members`, `/groups/${g.id}/prayers`, `/groups/${g.id}/documents`, `/groups/${g.id}/events`, `/groups/${g.id}/rooms`, `/rooms/${room}/messages`, `/rooms/${room}/stream`, `/groups/${g.id}/safety`]) ok(await who.get(url), 404);
    }
  });
  it('only leaders announce; members are told unless they opted out, and urgent news always arrives', async () => {
    ok(await mem.post(`/groups/${g.id}/posts`, { kind: 'announcement', title: 'Fake', body: 'news' }), 403);
    ok(await mem.patch(`/groups/${g.id}/notify`, { announcements: false }));
    ok(await mem.patch(`/groups/${g.id}/notify`, { 'chat = 1 --': true }), 400);
    ok(await lead.post(`/groups/${g.id}/posts`, { kind: 'announcement', title: 'Quiet', body: 'x' }), 201);
    ok(await lead.post(`/groups/${g.id}/posts`, { kind: 'announcement', title: 'Flood', body: 'x', urgent: true }), 201);
    const titles = ok(await mem.get('/notifications')).items.map((n) => n.title);
    assert.ok(titles.includes('Urgent: Flood') && !titles.includes('Quiet'));
  });
  it('a repeated request posts once', async () => {
    const body = { kind: 'announcement', title: 'Once only', body: 'x' };
    const [a, b] = [await lead.post(`/groups/${g.id}/posts`, body, { 'Idempotency-Key': 'k1' }), await lead.post(`/groups/${g.id}/posts`, body, { 'Idempotency-Key': 'k1' })];
    assert.equal(ok(a, 201).id, ok(b, 201).id);
    assert.equal(ok(await lead.get(`/groups/${g.id}/posts?kind=announcement`)).posts.filter((p) => p.title === 'Once only').length, 1);
  });
  it('hides phone numbers the way each person chose', async () => {
    const seen = async (who) => ok(await who.get(`/groups/${g.id}/members`)).members.find((m) => m.id === mem.id).phone;
    const third = await s.person('Third Person'); await g.add(third);
    assert.ok(await seen(lead)); assert.equal(await seen(third), null);
    ok(await mem.patch('/me', { phoneVisibility: 'nobody' })); assert.equal(await seen(lead), null);
    ok(await mem.patch('/me', { phoneVisibility: 'members' })); assert.ok(await seen(third));
  });
  it('keeps anonymous requests anonymous, even from leaders', async () => {
    const id = ok(await mem.post(`/groups/${g.id}/prayers`, { body: 'Please pray for me', anonymous: true }), 201).id;
    const r = await lead.get(`/groups/${g.id}/prayers`);
    assert.equal(ok(r).prayers.find((p) => p.id === id).author, null);
    assert.ok(!JSON.stringify(r.data).includes('Mia'));
    const third = await s.person('Prayer Reporter'); await g.add(third);
    ok(await third.post('/reports', { type: 'prayer', id, reason: 'other' }), 201);
    const queue = await lead.get(`/groups/${g.id}/safety`);
    const rp = ok(queue).reports.find((x) => x.type === 'prayer');
    assert.equal(rp.person, null); assert.equal(rp.personId, null);
    assert.ok(!JSON.stringify(rp).includes('Prayer Reporter'));
  });
  it('shows leaders-only requests to leaders and the author only', async () => {
    const id = ok(await mem.post(`/groups/${g.id}/prayers`, { body: 'A private matter', leadersOnly: true }), 201).id;
    const third = await s.person('Nosy Person'); await g.add(third);
    const has = async (who) => ok(await who.get(`/groups/${g.id}/prayers`)).prayers.some((p) => p.id === id);
    assert.deepEqual([await has(lead), await has(mem), await has(third)], [true, true, false]);
    ok(await third.post(`/prayers/${id}/mark`), 404);
  });
  it('chat: no doubles, live delivery, leaders room closed to members, removal clears text', async () => {
    const stop = new AbortController();
    const res = await fetch(`${s.base}/api/rooms/${room}/stream`, { headers: { cookie: mem.cookie }, signal: stop.signal });
    const reader = res.body.getReader();
    let got = '';
    const until = async (word) => { while (!got.includes(word)) got += new TextDecoder().decode((await reader.read()).value); };
    await until('retry');
    const m1 = ok(await lead.post(`/rooms/${room}/messages`, { body: 'Good morning', cid: 'same-key-1' }), 201).message;
    const m2 = ok(await lead.post(`/rooms/${room}/messages`, { body: 'Good morning', cid: 'same-key-1' })).message;
    assert.equal(m1.id, m2.id);
    await until('Good morning');
    ok(await mem.get(`/rooms/${leadersRoom}/messages`), 404);
    ok(await mem.del(`/messages/${m1.id}`), 403);
    ok(await lead.del(`/messages/${m1.id}`));
    await until('"removed"');
    stop.abort();
    assert.equal(ok(await mem.get(`/rooms/${room}/messages`)).messages.find((m) => m.id === m1.id).body, '');
  });
  it('a removed member stops receiving live chat at once', async () => {
    const p = await s.person('Soon Gone'); await g.add(p);
    const res = await fetch(`${s.base}/api/rooms/${room}/stream`, { headers: { cookie: p.cookie } });
    const reader = res.body.getReader(); await reader.read();
    ok(await lead.post(`/groups/${g.id}/members/${p.id}`, { action: 'ban' }));
    ok(await lead.post(`/rooms/${room}/messages`, { body: 'secret plan', cid: 'secret-key-1' }), 201);
    let rest = ''; for (;;) { const { done, value } = await reader.read(); if (done) break; rest += new TextDecoder().decode(value); }
    assert.ok(!rest.includes('secret'));
    ok(await g.add(p), 403);
  });
  it('a mute stops writing and survives leaving and joining again', async () => {
    const p = await s.person('Loud Person'); await g.add(p);
    ok(await lead.post(`/groups/${g.id}/members/${p.id}`, { action: 'mute', hours: 5 }));
    ok(await p.post(`/rooms/${room}/messages`, { body: 'hey', cid: 'loud-key-1' }), 403);
    ok(await p.post(`/groups/${g.id}/leave`)); ok(await p.get(`/groups/${g.id}/members`), 404);
    ok(await g.add(p));
    ok(await p.post(`/rooms/${room}/messages`, { body: 'hey', cid: 'loud-key-2' }), 403);
  });
  it('keeps at least one leader', async () => {
    ok(await lead.post(`/groups/${g.id}/leave`), 409);
    ok(await lead.post(`/groups/${g.id}/members/${lead.id}`, { action: 'demote' }), 409);
  });
  it('files: checks type and rights, and sends them safely', async () => {
    const pdf = Buffer.from('%PDF-1.4 minutes');
    ok(await mem.call('POST', `/groups/${g.id}/documents?name=a.pdf`, pdf), 403);
    ok(await lead.call('POST', `/groups/${g.id}/documents?name=virus.exe`, pdf), 400);
    ok(await lead.call('POST', `/groups/${g.id}/documents?name=page.html`, pdf), 400);
    ok(await lead.call('POST', `/groups/${g.id}/documents?name=fake.pdf`, Buffer.from('MZ program')), 400);
    ok(await lead.call('POST', `/groups/${g.id}/documents?name=big.pdf`, Buffer.concat([pdf, Buffer.alloc(9 * 1024 * 1024)])), 413);
    const id = ok(await lead.call('POST', `/groups/${g.id}/documents?name=${encodeURIComponent('../Minutes May.pdf')}`, pdf), 201).id;
    const secret = ok(await lead.call('POST', `/groups/${g.id}/documents?name=budget.pdf&leadersOnly=1`, pdf), 201).id;
    const file = await mem.get(`/documents/${id}/file`);
    assert.equal(ok(file), pdf.toString());
    assert.match(file.headers.get('content-disposition'), /^attachment/);
    ok(await mem.get(`/documents/${id}/file`, { Range: 'bytes=0-3' }), 206);
    ok(await mem.get(`/documents/${secret}/file`), 404);
    ok(await out.get(`/documents/${id}/file`), 404);
    ok(await lead.del(`/documents/${id}`)); ok(await mem.get(`/documents/${id}/file`), 404);
  });
});

describe('events', () => {
  let g;
  before(async () => { g = await s.group(lead); await g.add(mem); });
  const make = (f) => ({ title: 'Sunday service', place: 'Main hall', minutes: 120, startsAt: Date.now() + 5 * HOUR, repeat: 'none', ...f });

  it('repeats weekly, counts answers per date, and cancels one date', async () => {
    const { id, at } = ok(await lead.post(`/groups/${g.id}/events`, make({ repeat: 'weekly' })), 201);
    const list = async () => ok(await mem.get(`/groups/${g.id}/events`)).events.filter((e) => e.id === id);
    const [first, second] = await list();
    assert.equal(second.at - first.at, 7 * 24 * HOUR);
    ok(await mem.post(`/events/${id}/rsvp`, { at, answer: 'yes' }));
    ok(await mem.post(`/events/${id}/rsvp`, { at: at + 1, answer: 'yes' }), 404);
    ok(await mem.post(`/events/${id}/cancel`, { at }), 403);
    assert.equal(ok(await mem.get(`/events/${id}/${at}`)).people, undefined);
    assert.equal(ok(await lead.get(`/events/${id}/${at}`)).people[0].name, 'Mia Member');
    ok(await lead.post(`/events/${id}/cancel`, { at: second.at }));
    assert.deepEqual((await list()).slice(0, 2).map((e) => [e.cancelled, e.going]), [[false, 1], [true, 0]]);
    assert.match(ok(await mem.get('/notifications')).items[0].title, /^Cancelled/);
  });
  it('refuses dates that have passed', async () => ok(await lead.post(`/groups/${g.id}/events`, make({ startsAt: Date.now() - HOUR })), 400));
});

describe('moderation', () => {
  it('routes reports about leaders to the safety team, and never back to leaders', async () => {
    const g = await s.group(lead); await g.add(mem);
    const post = ok(await lead.post(`/groups/${g.id}/posts`, { kind: 'announcement', title: 'Send me money', body: 'x' }), 201).id;
    assert.equal(ok(await mem.post('/reports', { type: 'post', id: post, reason: 'money' }), 201).toAdmin, true);
    assert.equal(ok(await lead.get(`/groups/${g.id}/safety`)).reports.length, 0);
    ok(await mem.get('/admin'), 403);
    const rp = ok(await admin.get('/admin')).reports.find((r) => r.excerpt.includes('Send me money'));
    ok(await lead.post(`/reports/${rp.id}/resolve`, { action: 'dismiss' }), 403);
    ok(await admin.post(`/reports/${rp.id}/resolve`, { action: 'remove' }));
    ok(await mem.get(`/posts/${post}`), 404);
    ok(await admin.post(`/reports/${rp.id}/resolve`, { action: 'remove' }), 409);
  });
  it('you can only report what you can see', async () => {
    const g = await s.group(lead, { isPrivate: true });
    const post = ok(await lead.post(`/groups/${g.id}/posts`, { kind: 'announcement', title: 'Private', body: 'x' }), 201).id;
    ok(await out.post('/reports', { type: 'post', id: post, reason: 'other' }), 404);
    ok(await out.post('/reports', { type: 'group', id: g.id, reason: 'other' }), 404);
    ok(await out.post('/reports', { type: 'user', id: lead.id, groupId: g.id, reason: 'other' }), 404);
  });
  it('admins approve, pause and suspend; a suspended person is out at once', async () => {
    const g = await s.group(lead, { name: 'Fresh Group' }, { verified: false });
    ok(await lead.post(`/admin/groups/${g.id}`, { action: 'verify' }), 403);
    ok(await admin.post(`/admin/groups/${g.id}`, { action: 'verify' })); ok(await out.get(`/groups/${g.id}`));
    ok(await admin.post(`/admin/groups/${g.id}`, { action: 'suspend' })); ok(await lead.get(`/groups/${g.id}`), 403);
    const p = await s.person('Bad Actor');
    ok(await admin.post(`/admin/users/${p.id}`, { action: 'suspend' }));
    ok(await p.get('/home'), 401);
    ok(await s.client().post('/auth/login', { phone: p.phone, password: 'three small goats' }), 403);
  });
  it('a reset code from the safety team works once', async () => {
    const p = await s.person('Lost Code');
    const { code } = ok(await admin.post(`/admin/users/${p.id}`, { action: 'reset' }));
    ok(await s.client().post('/auth/reset', { phone: p.phone, code, newPassword: 'four small goats' }));
    ok(await s.client().post('/auth/reset', { phone: p.phone, code, newPassword: 'four small goats' }), 403);
  });
});

describe('push', () => {
  it('only accepts real push services, and stops at log out', async () => {
    const g = await s.group(lead); const p = await s.person('Push Person'); await g.add(p);
    const keys = { p256dh: 'BKey', auth: 'aKey' };
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com.evil.test/x', 'https://user@fcm.googleapis.com/x']) ok(await p.post('/push', { endpoint, keys }), 400);
    ok(await p.post('/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }));
    const announce = async (title) => { ok(await lead.post(`/groups/${g.id}/posts`, { kind: 'announcement', title, body: 'x' }), 201); await new Promise((r) => setTimeout(r, 20)); return s.pushes.some((x) => x.title === title); };
    assert.equal(await announce('Push one'), true);
    ok(await p.post('/auth/logout'));
    assert.equal(await announce('Push two'), false);
  });
});
