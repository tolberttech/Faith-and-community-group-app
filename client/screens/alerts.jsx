import { useEffect, useState } from 'preact/hooks';
import { REPORT_REASONS } from '../../shared/constants.js';
import { api, load, useData } from '../api.js';
import { enablePush, pushOn, pushSupported } from '../push.js';
import { back } from '../router.js';
import { Check, Empty, Field, Form, Icon, Loaded, Screen, ago, toast } from '../ui.jsx';

export function PushCard({ me }) {
  const [state, setState] = useState(null);
  useEffect(() => { pushOn().then(setState, () => setState(false)); }, []);
  if (state !== false || !pushSupported()) return null;
  return (
    <div class="card pad"><b>Get alerts when the app is closed</b><p>Your phone will tell you about announcements, events and changes.</p>
      <button class="btn primary wide" onClick={async () => { try { await enablePush(me.pushKey); setState(true); toast('Alerts are on'); } catch (err) { toast(err.message); } }}>Turn on alerts</button></div>
  );
}

const ICONS = { announcements: 'horn', events: 'calendar', meetings: 'notes', prayers: 'hands', requests: 'people', reports: 'shield', admin: 'shield', account: 'lock', group: 'people' };
export function Alerts({ me, setMe }) {
  const q = useData('/notifications');
  const [older, setOlder] = useState(null);
  const top = q.data?.items[0]?.id;
  useEffect(() => { if (top && me.unread) api('POST', '/notifications/read', { upTo: top }).then(() => setMe({ ...me, unread: 0 }), () => {}); }, [top]);
  return (
    <Screen top title="Alerts">
      <PushCard me={me} />
      <Loaded q={q}>{(d) => {
        const items = [...d.items, ...(older?.items ?? [])];
        const last = older ?? d;
        return items.length ? <><div class="card list">{items.map((n) => (
          <a class={n.read ? 'row' : 'row new'} href={n.url} key={n.id}><span class="rowicon"><Icon name={ICONS[n.kind] ?? 'bell'} /></span><span class="rowtext"><b>{n.title}</b><small>{n.body}</small><small>{ago(n.createdAt)}</small></span>{!n.read && <span class="sr">New</span>}</a>))}</div>
          {last.more && <button class="btn wide" onClick={async () => { try { const r = await load(`/notifications?before=${items[items.length - 1].id}`); setOlder({ ...r, items: [...(older?.items ?? []), ...r.items] }); } catch (err) { toast(err.message); } }}>Show older</button>}</>
          : <Empty icon="bell"><p>No alerts yet. News from your groups will show here.</p></Empty>;
      }}</Loaded>
    </Screen>
  );
}

export function Report({ query }) {
  const type = query.get('type');
  const done = async (v, key) => {
    const r = await api('POST', '/reports', { ...v, type, id: Number(query.get('id')), groupId: Number(query.get('group')) || undefined }, key);
    toast(r.toAdmin ? 'Thank you. The safety team will check it.' : 'Thank you. A group leader will check it.');
    back('/');
  };
  return (
    <Screen title="Report">
      <Form button="Send report" onSubmit={done}>
        <fieldset><legend>What is wrong?</legend>{Object.entries(REPORT_REASONS).map(([k, l]) => <label class="check" key={k}><input type="radio" name="reason" value={k} required /><span>{l}</span></label>)}</fieldset>
        <Field label="Add details (optional)"><textarea name="note" rows={3} maxLength={500} /></Field>
        {type !== 'group' && <Check name="toAdmin" label="Send to the safety team, not group leaders" />}
        <p class="note">Group leaders will not see your name. If someone is in danger now, call the police on 911.</p>
      </Form>
    </Screen>
  );
}
