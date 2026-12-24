import { useState } from 'preact/hooks';
import { GROUP_TYPES } from '../../shared/constants.js';
import { api, useData } from '../api.js';
import { Cloth, Empty, Icon, Loaded, Row, Screen, ago, ask, attempt, phoneText, sure, toast } from '../ui.jsx';
import { ReportCard } from './group.jsx';

export function Admin() {
  const q = useData('/admin');
  const group = async (g, action, title, body) => { if ((action !== 'suspend' || (await sure(title, body, 'Pause group'))) && (await attempt('POST', `/admin/groups/${g.id}`, { action }, 'Done'))) q.reload(); };
  const resolve = (r) => async (action) => { if (await attempt('POST', `/reports/${r.id}/resolve`, { action }, 'Done')) q.reload(); };
  const pause = (g) => group(g, 'suspend', `Pause ${g.name}?`, 'Members cannot open it until you turn it back on.');
  return (
    <Screen title="Safety team" parent="/me"><Loaded q={q}>{(d) => (
      <>
        <p class="note">{d.totals.groups} approved groups, {d.totals.people} people. You see what people report, not their private chats.</p>
        <section><h2>Reports</h2>{d.reports.length ? <div class="stack">{d.reports.map((r) => (
          <div key={r.id}><ReportCard r={r} act={resolve(r)} admin />
            <div class="quick under"><button class="btn small" onClick={() => pause({ id: r.groupId, name: r.groupName })}>Pause group</button>{r.personId && r.personStatus === 'active' && <button class="btn small" onClick={async () => { if (await sure(`Suspend ${r.person}?`, 'They will be logged out and cannot use the app.', 'Suspend') && (await attempt('POST', `/admin/users/${r.personId}`, { action: 'suspend' }, 'Suspended'))) q.reload(); }}>Suspend person</button>}</div></div>))}</div> : <Empty icon="shield"><p>No reports to check.</p></Empty>}</section>
        <section><h2>New groups to approve</h2>{d.pending.length ? <div class="stack">{d.pending.map((g) => (
          <article class="card pad" key={g.id}><div class="brandline"><Cloth id={g.id} /><b>{g.name}</b></div>
            <p>{GROUP_TYPES[g.type]}, {g.town}, {g.county}{g.isPrivate ? '. Private' : ''}</p>{g.about && <p>{g.about}</p>}
            <p class="note">Started by {g.leader}, {g.leaderPhone ? <a href={`tel:${g.leaderPhone}`}>{phoneText(g.leaderPhone)}</a> : 'account deleted'}, {ago(g.createdAt)}. Call to check they speak for this group.</p>
            <div class="quick"><button class="btn primary" onClick={() => group(g, 'verify')}>Approve</button><button class="btn" onClick={() => pause(g)}>Pause</button></div></article>))}</div> : <p class="note">All groups are checked.</p>}</section>
        {d.suspended.length > 0 && <section><h2>Paused groups</h2><div class="card list">{d.suspended.map((g) => <Row key={g.id} lead={<Cloth id={g.id} />} title={g.name} sub={`${g.town}, ${g.county}`}><button class="btn small" onClick={() => group(g, 'restore')}>Turn on</button></Row>)}</div></section>}
        <People />
      </>)}</Loaded></Screen>
  );
}

function People() {
  const [users, setUsers] = useState(null);
  const [words, setWords] = useState('');
  const search = async (e) => { e?.preventDefault(); try { setUsers((await api('GET', `/admin/users?q=${encodeURIComponent(words)}`)).users); } catch (err) { toast(err.message); } };
  const open = async (u) => {
    const v = await ask({ title: u.name, body: phoneText(u.phone), actions: [
      { value: 'reset', label: 'Make a password reset code', icon: 'lock' },
      u.isAdmin ? { value: 'remove-admin', label: 'Remove admin role', icon: 'user' } : { value: 'make-admin', label: 'Make admin', icon: 'shield' },
      u.status === 'active' ? { value: 'suspend', label: 'Suspend account', icon: 'close', danger: true } : { value: 'restore', label: 'Restore account', icon: 'check' }] });
    if (!v) return;
    const body = { reset: 'First make sure you are speaking to the real owner of this number. The code works once, for 24 hours.', suspend: 'They will be logged out and cannot use the app.', 'make-admin': 'Admins can approve groups, handle reports and suspend accounts.' }[v];
    if (body && !(await sure(u.name, body, 'Continue', v === 'suspend'))) return;
    const r = await attempt('POST', `/admin/users/${u.id}`, { action: v }, v === 'reset' ? undefined : 'Done');
    if (r?.code) await ask({ title: `Code: ${r.code.slice(0, 4)} ${r.code.slice(4)}`, body: `Tell ${u.name} to open “I forgot my password” and type this code.`, actions: [], close: 'Done' });
    if (r) search();
  };
  return (
    <section><h2>Find a person</h2>
      <form onSubmit={search} class="inline"><label class="searchbox"><Icon name="search" /><span class="sr">Name or phone</span><input type="search" minLength={3} required value={words} onInput={(e) => setWords(e.currentTarget.value)} placeholder="Name or phone" /></label><button class="btn">Search</button></form>
      {users && (users.length ? <div class="card list">{users.map((u) => <Row key={u.id} onClick={() => open(u)} title={u.name} sub={`${phoneText(u.phone)}${u.isAdmin ? ', admin' : ''}${u.status === 'suspended' ? ', suspended' : ''}`} />)}</div> : <p class="note">Nobody found.</p>)}
    </section>
  );
}
