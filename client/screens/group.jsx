import { useState } from 'preact/hooks';
import { GROUP_TYPES, NOTIFY_KINDS, PRAYER_WORDS, REPORT_REASONS } from '../../shared/constants.js';
import { api, useData } from '../api.js';
import { go } from '../router.js';
import { Check, Cloth, Empty, Form, Icon, Loaded, Row, Screen, ago, ask, attempt, near, phoneText, reportLink, sure, time, toast } from '../ui.jsx';
import { GroupFacts, GroupFields, readGroup } from './find.jsx';

export function Group({ id }) {
  const q = useData(`/groups/${id}`);
  const d = q.data;
  const menu = async () => {
    const v = await ask({ title: d.group.name, actions: [d.member && { value: 'leave', label: 'Leave this group', icon: 'close', danger: true }, { value: 'report', label: 'Report this group', icon: 'flag', danger: true }].filter(Boolean) });
    if (v === 'report') go(reportLink('group', id));
    if (v === 'leave' && (await sure('Leave this group?', 'You will stop getting its news.', 'Leave')) && (await attempt('POST', `/groups/${id}/leave`, {}, 'You left the group'))) go('/', true);
  };
  return (
    <Screen title={d?.group.name ?? 'Group'} sub={d && GROUP_TYPES[d.group.type]} action={d && <button class="iconbtn" onClick={menu} aria-label="Group options"><Icon name="more" /></button>}>
      <Loaded q={q}>{(x) => <><Cloth id={x.group.id} band />{x.member ? <Hub d={x} id={id} /> : <Outside d={x} id={id} reload={q.reload} />}</>}</Loaded>
    </Screen>
  );
}

function Outside({ d: { group: g, mine }, id, reload }) {
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    const r = await attempt('POST', `/groups/${id}/join`, {});
    if (r?.status === 'requested') toast('Request sent. A leader will answer.');
    await reload(); setBusy(false);
  };
  const cancel = async () => { await attempt('POST', `/groups/${id}/leave`, {}, 'Request cancelled'); reload(); };
  return (
    <div class="stack"><GroupFacts g={g} />
      {mine === 'requested' ? <><p class="note">Waiting for a leader to let you in.</p><button class="btn wide" onClick={cancel}>Cancel request</button></>
        : mine === 'banned' ? <p class="note">You cannot join this group.</p>
          : <button class="btn primary wide" disabled={busy} onClick={join}>{g.approveJoins ? 'Ask to join' : 'Join this group'}</button>}
    </div>
  );
}

export async function shareInvite(g) {
  const url = `${location.origin}/join/${g.inviteCode}`;
  const text = `Join ${g.name} on Palava Hut: ${url}`;
  const v = await ask({ title: 'Invite people', body: 'Anyone with this link can join. Share it only with people you trust.', actions: [{ value: 'wa', label: 'Send on WhatsApp', icon: 'chat' }, { value: 'sms', label: 'Send by SMS', icon: 'send' }, { value: 'copy', label: 'Copy link', icon: 'notes' }] });
  if (v === 'wa') window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  if (v === 'sms') location.href = `sms:?body=${encodeURIComponent(text)}`;
  if (v === 'copy') navigator.clipboard?.writeText(url).then(() => toast('Link copied'), () => toast(url)) ?? toast(url);
}

function Hub({ d: { group: g, role, now, mutedUntil }, id }) {
  const leader = role === 'leader';
  const words = PRAYER_WORDS[g.type];
  const base = `/g/${id}`;
  return (
    <>
      {g.status === 'pending' && leader && <p class="note">{g.isPrivate ? 'The safety team is checking this group. You can use it now.' : 'The safety team is checking this group. You can use it now, and it will show in search once approved.'}</p>}
      {mutedUntil > 0 && <p class="note">A leader muted you until {near(mutedUntil)}, {time(mutedUntil)}. You can still read everything.</p>}
      {leader && <div class="quick lead">
        <a class="btn primary" href={`${base}/post/announcement`}><Icon name="horn" size={20} /> Announce</a>
        <a class="btn" href={`${base}/new-event`}><Icon name="calendar" size={20} /> Add event</a>
        <button class="btn" onClick={() => shareInvite(g)}><Icon name="share" size={20} /> Invite</button>
      </div>}
      <div class="card list">
        <Row href={`${base}/news`} icon="horn" title="Announcements" sub={now.announcement ? `${now.announcement.title}, ${ago(now.announcement.at)}` : 'Nothing yet'} />
        <Row href={`${base}/events`} icon="calendar" title="Events" sub={now.event ? `${now.event.title}, ${near(now.event.at)} ${time(now.event.at)}` : 'Nothing planned'} />
        <Row href={`${base}/chat`} icon="chat" title="Chat" sub={now.unread ? 'New messages' : 'Talk with the group'} badge={now.unread > 99 ? '99+' : now.unread} />
        <Row href={`${base}/prayers`} icon="hands" title={words.title} sub={now.prayers ? `${now.prayers} open` : 'None open'} />
        <Row href={`${base}/meetings`} icon="notes" title="Meeting updates" sub={now.meeting ? `${now.meeting.title}, ${ago(now.meeting.at)}` : 'Nothing yet'} />
        <Row href={`${base}/files`} icon="folder" title="Files" sub={now.files ? `${now.files} ${now.files === 1 ? 'file' : 'files'}` : 'None yet'} />
        <Row href={`${base}/members`} icon="people" title="Members" sub={now.requests ? `${now.requests} asking to join` : `${g.members} ${g.members === 1 ? 'person' : 'people'}`} badge={now.requests} urgent />
      </div>
      <div class="card list">
        {leader && <Row href={`${base}/safety`} icon="shield" title="Safety" sub={now.reports ? 'Reports to check' : 'Reports and record of actions'} badge={now.reports} urgent />}
        <Row href={`${base}/settings`} icon="gear" title={leader ? 'Alerts and group settings' : 'Alerts for this group'} />
      </div>
      <section><h2>About</h2><GroupFacts g={g} /></section>
    </>
  );
}

export function GroupSettings({ id }) {
  const q = useData(`/groups/${id}`);
  return (
    <Screen title="Settings" sub={q.data?.group.name} parent={`/g/${id}`}><Loaded q={q}>{({ group: g, role, notify }) => (
      <>
        <section><h2>Alerts I want</h2><div class="card pad">
          {Object.entries(NOTIFY_KINDS).map(([k, l]) => <Check key={k} label={l} defaultChecked={notify[k]} onChange={async (e) => { const box = e.currentTarget; if (!(await attempt('PATCH', `/groups/${id}/notify`, { [k]: box.checked }))) box.checked = !box.checked; }} />)}
        </div><p class="note">Urgent announcements and cancelled events always reach you.</p></section>
        {role === 'leader' && <>
          <section><h2>Group details</h2>
            <Form button="Save changes" onSubmit={async (v, _, form) => { const r = await api('PATCH', `/groups/${id}`, readGroup(v, form)); toast(r.status !== g.status ? 'Saved. The safety team will check the new details.' : 'Saved'); go(`/g/${id}`, true); }}><GroupFields g={g} /></Form></section>
          <section><h2>Invite link</h2><button class="btn wide" onClick={async () => { if (await sure('Make a new link?', 'The old link will stop working.', 'Make new link', false) && (await attempt('POST', `/groups/${id}/invite`, {}, 'New link ready'))) q.reload(); }}>Replace invite link</button></section>
        </>}
      </>)}</Loaded></Screen>
  );
}

export function Members({ id, me }) {
  const q = useData(`/groups/${id}/members`);
  const g = useData(`/groups/${id}`);
  const leader = g.data?.role === 'leader';
  const [find, setFind] = useState('');
  const act = async (u, action, done, extra) => { if (await attempt('POST', `/groups/${id}/members/${u.id}`, { action, ...extra }, done)) q.reload(); };
  const open = async (u) => {
    const own = u.id === me.id;
    const v = await ask({ title: u.name, body: (u.phone && phoneText(u.phone)) ?? (own ? null : 'Phone number is private'), close: 'Close', actions: [
      u.phone && !own && { value: 'call', label: 'Call', icon: 'phone' },
      leader && u.role === 'member' && { value: 'promote', label: 'Make leader', icon: 'shield' },
      leader && u.role === 'leader' && { value: 'demote', label: own ? 'Stop being a leader' : 'Change to member', icon: 'user' },
      leader && !own && u.role === 'member' && (u.mutedUntil ? { value: 'unmute', label: 'Unmute', icon: 'chat' } : { value: 'mute', label: 'Mute for 24 hours', icon: 'chat' }),
      leader && !own && u.role === 'member' && { value: 'remove', label: 'Remove from group', icon: 'close', danger: true },
      leader && !own && u.role === 'member' && { value: 'ban', label: 'Remove and block', icon: 'lock', danger: true },
      !own && { value: 'report', label: 'Report', icon: 'flag', danger: true },
    ].filter(Boolean) });
    if (!v) return;
    if (v === 'call') location.href = `tel:${u.phone}`;
    else if (v === 'report') go(reportLink('user', u.id, id));
    else if (v === 'mute') act(u, 'mute', `${u.name} is muted for 24 hours`, { hours: 24 });
    else if (v === 'unmute') act(u, v, `${u.name} can write again`);
    else {
      const [t, b, l] = {
        promote: [`Make ${u.name} a leader?`, 'Leaders can post, manage members and see private requests to leaders.', 'Make leader'],
        demote: [`Change ${own ? 'yourself' : u.name} to member?`, 'They will no longer manage the group.', 'Change to member'],
        remove: [`Remove ${u.name}?`, 'They can ask to join again.', 'Remove'], ban: [`Block ${u.name}?`, 'They will be removed and cannot join again.', 'Block'],
      }[v];
      if (await sure(t, b, l, v !== 'promote')) { await act(u, v, 'Done'); if (v === 'demote') g.reload(); }
    }
  };
  return (
    <Screen title="Members" sub={g.data?.group.name} parent={`/g/${id}`} action={leader && <button class="iconbtn" aria-label="Invite people" onClick={() => shareInvite(g.data.group)}><Icon name="plus" /></button>}>
      <Loaded q={q}>{({ members }) => {
        const by = (s) => members.filter((m) => m.status === s);
        const shown = by('active').filter((m) => m.name.toLowerCase().includes(find.trim().toLowerCase()));
        return (
          <>
            {by('requested').length > 0 && <section><h2>Asking to join</h2><div class="card list">{by('requested').map((u) => (
              <div class="request" key={u.id}><b>{u.name}</b>{u.phone && <small>{phoneText(u.phone)}</small>}<div class="quick"><button class="btn primary" onClick={() => act(u, 'approve', `${u.name} is in`)}>Let in</button><button class="btn" onClick={() => act(u, 'decline', 'Declined')}>Decline</button></div></div>))}</div></section>}
            {by('active').length > 10 && <label class="searchbox"><Icon name="search" /><span class="sr">Find a member</span><input type="search" value={find} onInput={(e) => setFind(e.currentTarget.value)} placeholder="Find a member" /></label>}
            <div class="card list">{shown.map((u) => <Row key={u.id} onClick={() => open(u)} lead={<span class="face" aria-hidden="true">{u.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>} title={u.id === me.id ? `${u.name} (you)` : u.name} sub={u.role === 'leader' ? 'Leader' : u.mutedUntil ? 'Muted' : 'Member'} />)}</div>
            {by('banned').length > 0 && <section><h2>Blocked</h2><div class="card list">{by('banned').map((u) => <Row key={u.id} title={u.name}><button class="btn small" onClick={() => act(u, 'unban', `${u.name} is unblocked`)}>Unblock</button></Row>)}</div></section>}
          </>
        );
      }}</Loaded>
    </Screen>
  );
}

export function ReportCard({ r, act, admin }) {
  return (
    <article class="card pad report">
      <span class={r.reason === 'danger' ? 'tag red' : 'tag'}>{REPORT_REASONS[r.reason]}</span>
      <blockquote>{r.excerpt}</blockquote>
      <small>{{ post: 'Post', event: 'Event', prayer: 'Request', document: 'File', message: 'Chat message', user: 'Person', group: 'Group' }[r.type]}{r.person ? ` by ${r.person}` : r.type === 'prayer' ? ' by someone anonymous' : ''}, {ago(r.createdAt)}{admin && `. ${r.groupName}. Reported by ${r.reporter}`}</small>
      {r.note && <p>Note: {r.note}</p>}
      <div class="quick">
        {!['user', 'group'].includes(r.type) && <button class="btn danger" onClick={() => act('remove')}>Remove it</button>}
        <button class="btn" onClick={() => act('dismiss')}>{['user', 'group'].includes(r.type) ? 'Close report' : 'Keep it'}</button>
        {!admin && <button class="btn" onClick={() => act('escalate')}>Send to safety team</button>}
      </div>
    </article>
  );
}

export function Safety({ id }) {
  const q = useData(`/groups/${id}/safety`);
  const act = (r) => async (action) => { if (await attempt('POST', `/reports/${r.id}/resolve`, { action }, 'Done')) q.reload(); };
  return (
    <Screen title="Safety" sub={q.data?.groupName} parent={`/g/${id}`}><Loaded q={q}>{(d) => (
      <>
        <section><h2>Reports to check</h2>{d.reports.length ? <div class="stack">{d.reports.map((r) => <ReportCard key={r.id} r={r} act={act(r)} />)}</div> : <Empty icon="shield"><p>No reports to check.</p></Empty>}
          <p class="note">To mute or block someone, open Members. Reports about a leader go straight to the safety team.</p></section>
        <section><h2>Record of actions</h2>{!d.log.length && <p class="note">Nothing yet. What leaders remove, mute or change is listed here.</p>}{d.log.length > 0 && <div class="card list">{d.log.map((a) => <div class="log" key={a.id}><span>{a.actor} {a.action} {a.detail}</span><small>{ago(a.at)}</small></div>)}</div>}</section>
      </>)}</Loaded></Screen>
  );
}
