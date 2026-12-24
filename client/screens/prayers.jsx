import { useEffect, useState } from 'preact/hooks';
import { PRAYER_WORDS } from '../../shared/constants.js';
import { load, on, pending, sendLater, useData } from '../api.js';
import { go } from '../router.js';
import { Check, Empty, Field, Form, Icon, Loaded, Screen, ago, ask, attempt, reportLink, sure, toast } from '../ui.jsx';

export function Prayers({ id }) {
  const path = `/groups/${id}/prayers`;
  const q = useData(path);
  const [open, setOpen] = useState(false);
  const [older, setOlder] = useState(null);
  const [, tick] = useState(0);
  useEffect(() => on((type, d) => {
    if (type === 'outbox') tick((n) => n + 1);
    if (type === 'sent' && d.item.path === path) q.reload();
  }), [path]);
  const w = PRAYER_WORDS[q.data?.type ?? 'prayer'];
  const change = (pid, fn) => { q.change((d) => ({ ...d, prayers: d.prayers.map((p) => (p.id === pid ? fn(p) : p)) })); setOlder((o) => o && { ...o, prayers: o.prayers.map((p) => (p.id === pid ? fn(p) : p)) }); };
  const mark = (p) => {
    sendLater(`/prayers/${p.id}/mark`, { on: !p.marked }, `mark:${p.id}`);
    change(p.id, (x) => ({ ...x, marked: !x.marked, marks: x.marks + (x.marked ? -1 : 1) }));
  };
  const menu = async (p) => {
    const v = await ask({ title: w.one, actions: [
      p.mine && { value: 'answered', label: p.answered ? 'Open it again' : 'Mark as answered', icon: 'check' },
      (p.mine || q.data.isLeader) && { value: 'remove', label: 'Remove', icon: 'close', danger: true },
      !p.mine && { value: 'report', label: 'Report', icon: 'flag', danger: true }].filter(Boolean) });
    if (v === 'answered' && (await attempt('POST', `/prayers/${p.id}/answered`, { on: !p.answered }))) change(p.id, (x) => ({ ...x, answered: !x.answered }));
    if (v === 'report') go(reportLink('prayer', p.id));
    if (v === 'remove' && (await sure('Remove this request?', 'Nobody will be able to read it.', 'Remove')) && (await attempt('DELETE', `/prayers/${p.id}`, null, 'Removed'))) { setOlder(null); q.reload(); }
  };
  return (
    <Screen title={w.title} sub={q.data?.groupName} parent={`/g/${id}`}>
      {open ? (
        <div class="card pad"><Form button="Share request" onSubmit={(v) => { sendLater(path, v); setOpen(false); toast('Shared'); }}>
          <Field label={w.one}><textarea name="body" rows={4} required minLength={3} maxLength={1000} placeholder={w.placeholder} autofocus /></Field>
          <Check name="anonymous" label="Hide my name" hint="Nobody in the group can see who wrote it, not even leaders. The safety team can, only if it is reported." />
          <Check name="leadersOnly" label="Only leaders can read it" />
        </Form><button class="btn wide" onClick={() => setOpen(false)}>Cancel</button></div>
      ) : <button class="btn primary wide" onClick={() => setOpen(true)}><Icon name="plus" size={20} /> Share a request</button>}
      {pending(path).map((o) => <article class="card pad waiting" key={o.key}><p class="bodytext">{o.body.body}</p><small>Waiting to send</small></article>)}
      <Loaded q={q}>{(d) => {
        const list = [...d.prayers, ...(older?.prayers ?? [])];
        const last = older ?? d;
        return list.length ? (
          <div class="stack">{list.map((p) => (
            <article class={p.answered ? 'card pad prayer answered' : 'card pad prayer'} key={p.id}>
              <header><span><b>{p.mine ? (p.author ? 'You' : 'You (name hidden)') : p.author ?? 'Name hidden'}</b> <small>{ago(p.createdAt)}</small></span>
                <button class="iconbtn" aria-label="Options" onClick={() => menu(p)}><Icon name="more" size={20} /></button></header>
              {(p.answered || p.leadersOnly) && <p class="tags">{p.answered && <span class="tag green">Answered</span>}{p.leadersOnly && <span class="tag"><Icon name="lock" size={14} /> Leaders only</span>}</p>}
              <p class="bodytext">{p.body}</p>
              <footer>{!p.mine && !p.answered && <button class="btn small" aria-pressed={p.marked} onClick={() => mark(p)}><Icon name={p.marked ? 'check' : 'hands'} size={18} /> {w.did}</button>}{p.marks > 0 && <small>{p.marks} {w.count}</small>}</footer>
            </article>))}
            {last.more && <button class="btn wide" onClick={async () => { try { const r = await load(`${path}?before=${list[list.length - 1].id}`); setOlder({ ...r, prayers: [...(older?.prayers ?? []), ...r.prayers] }); } catch (err) { toast(err.message); } }}>Show older</button>}
          </div>
        ) : <Empty icon="hands"><p>No requests yet. You can share the first one.</p></Empty>;
      }}</Loaded>
    </Screen>
  );
}
