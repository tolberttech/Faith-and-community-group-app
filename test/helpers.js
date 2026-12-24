import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

export async function start(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hut-'));
  const pushes = [];
  const made = createApp({ dataDir: dir, secure: false, contact: 'mailto:test@example.org', jobs: false, sendPush: async (sub, payload) => { pushes.push({ sub, ...JSON.parse(payload) }); }, ...extra });
  const server = await new Promise((ok) => { const s = made.app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { db } = made.ctx;

  /** A phone: keeps its own cookie. */
  function client() {
    let cookie = '';
    const call = async (method, url, body, headers = {}) => {
      const raw = Buffer.isBuffer(body);
      const res = await fetch(`${base}/api${url}`, {
        method, headers: { 'X-App': '1', cookie, ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}), ...headers }, body: raw ? body : body && JSON.stringify(body),
      });
      const set = res.headers.getSetCookie()[0];
      if (set) cookie = set.split(';')[0];
      const text = await res.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data, headers: res.headers };
    };
    return { get: (u, h) => call('GET', u, null, h), post: (u, b = {}, h) => call('POST', u, b, h), patch: (u, b) => call('PATCH', u, b), del: (u) => call('DELETE', u), call, get cookie() { return cookie; }, base };
  }
  let n = 100;
  async function person(name, { admin } = {}) {
    const c = client();
    const phone = `0770123${n++}`;
    const r = await c.post('/auth/signup', { name, phone, password: 'three small goats' });
    if (r.status !== 201) throw new Error(JSON.stringify(r.data));
    if (admin) db.run('UPDATE users SET is_admin = 1 WHERE id = ?', r.data.me.id);
    return Object.assign(c, { id: r.data.me.id, phone, recovery: r.data.recoveryCode });
  }
  async function group(leader, fields = {}, { verified = true } = {}) {
    made.ctx.limiter.clear(`newgroup:${leader.id}`); // tests start more groups than one person may in a day
    const r = await leader.post('/groups', { name: 'New Hope Church', type: 'church', county: 'Lofa', town: 'Voinjama', activities: ['worship'], ...fields });
    if (r.status !== 201) throw new Error(JSON.stringify(r.data));
    if (verified) db.run("UPDATE groups SET status = 'verified' WHERE id = ?", r.data.id);
    const code = (await leader.get(`/groups/${r.data.id}`)).data.group.inviteCode;
    return { id: r.data.id, code, add: (p) => p.post(`/invites/${code}/join`) };
  }
  return { db, ctx: made.ctx, client, person, group, pushes, base, async stop() { server.closeAllConnections(); await new Promise((ok) => server.close(ok)); made.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
