import './styles.css';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, clearPrivateData, isOffline, on, pending, savedMe, saveMe } from './api.js';
import { go, match, useLocation } from './router.js';
import { Icon, Overlays } from './ui.jsx';
import { Welcome, Login, Signup, Reset } from './screens/auth.jsx';
import { Home } from './screens/home.jsx';
import { Find, Invite, NewGroup } from './screens/find.jsx';
import { Group, GroupSettings, Members, Safety } from './screens/group.jsx';
import { Posts, Post, EditPost } from './screens/posts.jsx';
import { Calendar, GroupEvents, Event, EditEvent } from './screens/events.jsx';
import { Prayers } from './screens/prayers.jsx';
import { Rooms, Room } from './screens/chat.jsx';
import { Files } from './screens/files.jsx';
import { Alerts, Report } from './screens/alerts.jsx';
import { Me, Security } from './screens/me.jsx';
import { Admin } from './screens/admin.jsx';

const ROUTES = [
  ['/', Home, 'home'], ['/events', Calendar, 'events'], ['/find', Find, 'find'], ['/alerts', Alerts, 'alerts'], ['/me', Me, 'me'],
  ['/new-group', NewGroup], ['/join/:code', Invite], ['/me/security', Security], ['/admin', Admin], ['/report', Report],
  ['/g/:id', Group], ['/g/:id/settings', GroupSettings], ['/g/:id/members', Members], ['/g/:id/safety', Safety],
  ['/g/:id/news', Posts], ['/g/:id/meetings', Posts], ['/g/:id/post/:kind', EditPost], ['/p/:id', Post], ['/p/:id/edit', EditPost],
  ['/g/:id/events', GroupEvents], ['/g/:id/new-event', EditEvent], ['/e/:id/:at', Event], ['/e/:id/:at/edit', EditEvent],
  ['/g/:id/prayers', Prayers], ['/g/:id/chat', Rooms], ['/r/:id', Room], ['/g/:id/files', Files],
];
const TABS = [['/', 'home', 'Home'], ['/events', 'calendar', 'Events'], ['/find', 'search', 'Find'], ['/alerts', 'bell', 'Alerts'], ['/me', 'user', 'Me']];

function App() {
  const url = useLocation();
  const path = url.split('?')[0];
  // The saved profile lets the app open without a connection; the server still checks every request.
  const [me, setMeState] = useState(savedMe() ?? undefined);
  const [, tick] = useState(0);
  const setMe = (m) => { if (m) saveMe(m); setMeState(m); };

  useEffect(() => {
    const check = () => api('GET', '/me').then((r) => {
      const old = savedMe();
      if (old && old.id !== r.me?.id) clearPrivateData();
      setMe(r.me);
    }).catch(() => setMeState((m) => m ?? null));
    check();
    const wake = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', wake);
    const stop = on((type) => {
      if (type === 'network' || type === 'outbox') tick((n) => n + 1);
      if (type === 'login') { clearPrivateData(); setMeState(null); }
    });
    return () => { stop(); document.removeEventListener('visibilitychange', wake); };
  }, []);

  if (me === undefined) return <p class="boot">Opening Palava Hut…</p>;
  if (!me) {
    // Remember an invite link while the person signs up or logs in.
    if (path.startsWith('/join/')) sessionStorage.setItem('after', path);
    const signedIn = (m) => {
      setMe(m);
      const after = sessionStorage.getItem('after');
      sessionStorage.removeItem('after');
      go(after || '/', true);
    };
    const S = path === '/login' ? Login : path === '/signup' ? Signup : path === '/reset' ? Reset : Welcome;
    return <div class="shell out"><Offline /><S signedIn={signedIn} /><Overlays /></div>;
  }

  return <Main me={me} setMe={setMe} url={url} path={path} />;
}

function Main({ me, setMe, url, path }) {
  let screen = null, tab = null;
  for (const [pattern, S, t] of ROUTES) {
    const params = match(pattern, path);
    if (params) { screen = <S key={path} {...params} path={path} query={new URLSearchParams(url.split('?')[1] ?? '')} me={me} setMe={setMe} />; tab = t; break; }
  }
  const lost = !screen;
  useEffect(() => { if (lost) go('/', true); }, [lost]);

  return (
    <div class={tab ? 'shell tabs' : path.startsWith('/r/') ? 'shell chat' : 'shell'}>
      <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.querySelector('main')?.querySelector('a,button,input')?.focus(); }}>Skip to content</a>
      <div class="column"><Offline />{screen}</div>
      <nav class="nav" aria-label="Main">
        {TABS.map(([href, icon, label]) => (
          <a key={href} href={href} aria-current={path === href ? 'page' : undefined}>
            <span class="navicon"><Icon name={icon} />{icon === 'bell' && me.unread > 0 && <span class="dot">{me.unread > 99 ? '99+' : me.unread}<span class="sr"> new</span></span>}</span>{label}
          </a>
        ))}
      </nav>
      <Overlays />
    </div>
  );
}

function Offline() {
  if (!isOffline()) return null;
  const n = pending().length;
  return <p class="offline" role="status"><Icon name="off" size={18} /> No connection. Showing what is saved on this phone.{n > 0 && ` ${n} waiting to send.`}</p>;
}

const root = document.getElementById('app');
root.textContent = '';
render(<App />, root);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  navigator.serviceWorker.addEventListener('message', (e) => { if (typeof e.data?.go === 'string' && e.data.go[0] === '/') go(e.data.go); });
}
