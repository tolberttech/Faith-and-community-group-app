import { generateVAPIDKeys, sendNotification } from 'web-push';

// Browsers hand us the push URL, and we then call it from our server. Only talk to real push services.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function isPushEndpoint(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

export function createNotifier(db, { contact, send = sendNotification }) {
  let keys = db.one("SELECT value FROM settings WHERE key = 'vapid'");
  if (!keys) {
    keys = { value: JSON.stringify(generateVAPIDKeys()) };
    db.run("INSERT INTO settings (key, value) VALUES ('vapid', ?)", keys.value);
  }
  const vapid = JSON.parse(keys.value);
  const options = { TTL: 12 * 3600, timeout: 15_000, vapidDetails: { subject: contact, publicKey: vapid.publicKey, privateKey: vapid.privateKey } };

  const queue = [];
  let active = 0;
  function pump() {
    while (active < 20 && queue.length) {
      const { sub, payload } = queue.shift();
      active++;
      Promise.resolve()
        .then(() => send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, options))
        .catch((err) => {
          if (err.statusCode === 404 || err.statusCode === 410) db.run('DELETE FROM push_subs WHERE endpoint = ?', sub.endpoint);
          else console.warn('push failed:', err.statusCode ?? err.code ?? err.message);
        })
        .catch(() => {}) // the database may already be closed during shutdown
        .finally(() => { active--; pump(); });
    }
  }
  function push(userId, message) {
    const payload = JSON.stringify(message);
    for (const sub of db.all('SELECT * FROM push_subs WHERE user_id = ?', userId)) queue.push({ sub, payload });
    pump();
  }

  /** In-app notice plus push, for one person. */
  function user(userId, { groupId = null, kind, title, body, url }) {
    db.run('INSERT INTO notifications (user_id, group_id, kind, title, body, url, created_at) VALUES (?,?,?,?,?,?,?)', userId, groupId, kind, title, body, url, Date.now());
    push(userId, { title, body, url, tag: `${kind}:${url}` });
  }

  /** Everyone in a group who has not switched this kind off. `kind` is a fixed key, never user input. */
  function group(groupId, kind, note, { except, leadersOnly = false, force = false } = {}) {
    if (!/^[a-z]+$/.test(kind)) throw new Error('bad kind');
    const people = db.all(
      `SELECT m.user_id AS id FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.group_id = ? AND m.status = 'active' AND u.status = 'active'
       ${force ? '' : `AND m.n_${kind} = 1`} ${leadersOnly ? "AND m.role = 'leader'" : ''}`, groupId);
    db.tx(() => { for (const p of people) if (p.id !== except) user(p.id, { groupId, kind, ...note }); });
  }

  /** Chat is push-only: unread counts already show it inside the app. */
  function chat(room, title, body, except) {
    const people = db.all(
      `SELECT m.user_id AS id FROM memberships m WHERE m.group_id = ? AND m.status = 'active' AND m.n_chat = 1 ${room.leaders_only ? "AND m.role = 'leader'" : ''}`, room.group_id);
    for (const p of people) if (p.id !== except) push(p.id, { title, body, url: `/r/${room.id}`, tag: `chat:${room.id}` });
  }

  const admins = (note) => {
    for (const a of db.all("SELECT id FROM users WHERE is_admin = 1 AND status = 'active'")) user(a.id, { kind: 'admin', ...note });
  };

  return { publicKey: vapid.publicKey, user, group, chat, admins };
}
