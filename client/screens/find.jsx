import { useEffect, useState } from 'preact/hooks';
import { ACTIVITIES, COUNTIES, GROUP_TYPES } from '../../shared/constants.js';
import { api, load, useData } from '../api.js';
import { go } from '../router.js';
import { Check, Cloth, Empty, Field, Form, Icon, Loaded, Options, Row, Screen, attempt, toast } from '../ui.jsx';

const keep = { q: '', county: '', activity: '', type: '' }; // survives going into a group and back

export function Find() {
  const [f, setF] = useState({ ...keep });
  const [words, setWords] = useState(keep.q);
  const set = (k) => (e) => { keep[k] = e.currentTarget.value; setF({ ...keep }); };
  // Wait for a pause in typing, so slow networks get one search and not ten.
  useEffect(() => { const t = setTimeout(() => { keep.q = words.trim(); setF({ ...keep }); }, 500); return () => clearTimeout(t); }, [words]);
  const path = '/search?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v));
  const q = useData(path);
  const [extra, setExtra] = useState({ path, groups: [], page: 0, more: null });
  const x = extra.path === path ? extra : { path, groups: [], page: 0, more: null };
  const more = async () => {
    try { const d = await load(`${path}&page=${x.page + 1}`); setExtra({ path, groups: [...x.groups, ...d.groups], page: x.page + 1, more: d.more }); } catch (err) { toast(err.message); }
  };
  return (
    <Screen top title="Find a group">
      <form class="search" role="search" onSubmit={(e) => { e.preventDefault(); document.activeElement.blur(); }}>
        <label class="searchbox"><Icon name="search" /><span class="sr">Group name or town</span><input type="search" value={words} onInput={(e) => setWords(e.currentTarget.value)} placeholder="Group name or town" enterkeyhint="search" /></label>
        <div class="filters">
          <label><span>County</span><select value={f.county} onChange={set('county')}><Options from={COUNTIES} empty="All counties" /></select></label>
          <label><span>Activity</span><select value={f.activity} onChange={set('activity')}><Options from={ACTIVITIES} empty="All activities" /></select></label>
          <label><span>Kind of group</span><select value={f.type} onChange={set('type')}><Options from={GROUP_TYPES} empty="All kinds" /></select></label>
        </div>
      </form>
      <Loaded q={q}>{(d) => {
        const groups = [...d.groups, ...x.groups];
        return groups.length ? (
          <>
            <div class="card list">{groups.map((g) => <Row key={g.id} href={`/g/${g.id}`} lead={<Cloth id={g.id} />} title={g.name}
              sub={`${GROUP_TYPES[g.type]}, ${g.town}, ${g.county}. ${g.members} ${g.members === 1 ? 'member' : 'members'}${g.mine === 'active' ? '. You are in this group' : g.mine === 'requested' ? '. Waiting for a leader' : ''}`} />)}</div>
            {(x.more ?? d.more) && <button class="btn wide" onClick={more}>Show more</button>}
          </>
        ) : <Empty icon="search"><p>No group matches. Try fewer words, or choose all counties.</p></Empty>;
      }}</Loaded>
      <a class="btn wide" href="/new-group"><Icon name="plus" size={20} /> Start a new group</a>
      <p class="note">Private groups do not show here. Ask a leader for an invite link.</p>
    </Screen>
  );
}

export function GroupFacts({ g }) {
  return (
    <>
      <p class="facts"><Icon name="place" size={18} /> {g.town}, {g.county}</p>
      <p class="facts"><Icon name="people" size={18} /> {g.members} {g.members === 1 ? 'member' : 'members'}</p>
      {g.about && <p>{g.about}</p>}
      {g.activities.length > 0 && <p class="tags">{g.activities.map((a) => <span class="tag" key={a}>{ACTIVITIES[a]}</span>)}</p>}
    </>
  );
}

export function Invite({ code }) {
  const q = useData(`/invites/${encodeURIComponent(code)}`);
  const [busy, setBusy] = useState(false);
  const join = async () => { setBusy(true); const r = await attempt('POST', `/invites/${encodeURIComponent(code)}/join`, {}); setBusy(false); if (r) go(`/g/${r.id}`, true); };
  return (
    <Screen title="You are invited"><Loaded q={q}>{({ group: g, mine }) => (
      <div class="stack"><Cloth id={g.id} band /><h2 class="big">{g.name}</h2><p>{GROUP_TYPES[g.type]}</p><GroupFacts g={g} />
        {mine === 'active' ? <a class="btn primary wide" href={`/g/${g.id}`}>Open group</a> : <button class="btn primary wide" onClick={join} disabled={busy}>Join this group</button>}
      </div>)}</Loaded></Screen>
  );
}

export function GroupFields({ g = {} }) {
  return (
    <>
      <Field label="Group name"><input name="name" required minLength={3} maxLength={80} value={g.name} /></Field>
      <Field label="Kind of group"><select name="type" required value={g.type ?? ''}><Options from={GROUP_TYPES} empty="Choose one" /></select></Field>
      <Field label="County"><select name="county" required value={g.county ?? ''}><Options from={COUNTIES} empty="Choose a county" /></select></Field>
      <Field label="Town or community" hint="For example: Paynesville, Red Light"><input name="town" required minLength={2} maxLength={80} value={g.town} /></Field>
      <Field label="About (optional)" hint="Who you are and when you meet"><textarea name="about" rows={3} maxLength={600} value={g.about} /></Field>
      <fieldset><legend>Activities</legend><div class="two">{Object.entries(ACTIVITIES).map(([k, l]) => <Check key={k} name="activities" value={k} data-list="1" label={l} defaultChecked={g.activities?.includes(k)} />)}</div></fieldset>
      <fieldset><legend>Privacy</legend>
        <Check name="isPrivate" label="Private group" hint="Hidden from search. People join only with your invite link." defaultChecked={g.isPrivate} />
        <Check name="approveJoins" label="A leader must accept new people" hint="For people who find the group in search." defaultChecked={g.approveJoins ?? true} />
        <Check name="membersShareFiles" label="Members can share files" hint="When off, only leaders can." defaultChecked={g.membersShareFiles} />
      </fieldset>
    </>
  );
}
export const readGroup = (v, form) => ({ ...v, activities: new FormData(form).getAll('activities') });

export function NewGroup() {
  return (
    <Screen title="Start a group">
      <Form button="Start group" onSubmit={async (v, key, form) => { const r = await api('POST', '/groups', readGroup(v, form), key); go(`/g/${r.id}`, true); }}>
        <GroupFields />
        <p class="note">You can invite people right away. The safety team checks each new group before it shows in search.</p>
      </Form>
    </Screen>
  );
}
