import { useEffect, useState } from 'preact/hooks';
import { GROUP_TYPES } from '../../shared/constants.js';
import { useData } from '../api.js';
import { Cloth, Empty, Hut, Icon, Loaded, Row, Screen, ago } from '../ui.jsx';
import { EventCard } from './events.jsx';

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; window.dispatchEvent(new Event('installable')); });
export function Install() {
  const [ready, setReady] = useState(!!installPrompt);
  useEffect(() => { const f = () => setReady(true); window.addEventListener('installable', f); return () => window.removeEventListener('installable', f); }, []);
  if (!ready) return null;
  return <button class="row card" onClick={() => { installPrompt.prompt(); installPrompt = null; setReady(false); }}><span class="rowicon"><Icon name="down" /></span><span class="rowtext"><b>Put Palava Hut on your home screen</b><small>Opens faster. Takes less space than one photo.</small></span></button>;
}

export function Home({ me }) {
  const q = useData('/home');
  return (
    <Screen top title={<span class="brandline"><Hut size={30} /> Palava Hut</span>}>
      <Loaded q={q}>{(d) => (d.groups.length === 0 ? (
        <>
          <Empty icon="people">
            <h2>Welcome, {me.name.split(' ')[0]}</h2>
            <p>Join your church, mosque or community group to see its news here.</p>
            <a class="btn primary wide" href="/find">Find a group</a>
            <a class="btn wide" href="/new-group">Start a group</a>
          </Empty>
          <Requested list={d.requested} />
        </>
      ) : (
        <>
          <section><h2>My groups</h2>
            <div class="card list">{d.groups.map((g) => {
              const tasks = (g.requests ?? 0) + (g.reports ?? 0);
              return <Row key={g.id} href={g.status === 'suspended' ? undefined : `/g/${g.id}`} lead={<Cloth id={g.id} />} title={g.name}
                sub={g.status === 'suspended' ? 'Paused by the safety team' : tasks ? `${tasks} ${tasks === 1 ? 'thing' : 'things'} for leaders to check` : `${GROUP_TYPES[g.type]}, ${g.town}`}
                badge={g.unread > 99 ? '99+' : g.unread} />;
            })}</div>
            <Requested list={d.requested} />
          </section>
          {d.events.length > 0 && <section><h2>Coming up</h2><div class="stack">{d.events.map((e) => <EventCard key={`${e.id}-${e.at}`} e={e} showGroup />)}</div></section>}
          {d.news.length > 0 && <section><h2>Latest news</h2>
            <div class="card list">{d.news.map((p) => (
              <a class="post" href={`/p/${p.id}`} key={p.id}>
                {p.urgent ? <span class="tag red">Urgent</span> : null}
                <b>{p.title}</b><p class="clip">{p.body}</p><small>{p.groupName}, {ago(p.createdAt)}</small>
              </a>))}</div></section>}
          <Install />
        </>
      ))}</Loaded>
    </Screen>
  );
}
const Requested = ({ list }) => (list.length ? <p class="note">Waiting for a leader to let you in: {list.map((g) => g.name).join(', ')}</p> : null);
