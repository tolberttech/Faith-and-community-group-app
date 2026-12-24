import { useEffect, useRef, useState } from 'preact/hooks';
import { api, emit, newKey, on } from './api.js';
import { back } from './router.js';

const PATHS = {
  home: 'M4 11 12 4l8 7M6 10v9h12v-9', calendar: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.500 16.500 21 21',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 3.500-6 8-6s8 2 8 6', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  horn: 'M4 10v4h3l9 5V5l-9 5zM19.500 9.500a4 4 0 0 1 0 5M7 14l1.500 6', notes: 'M6 4h12v17H6zM9 9h6M9 13h6M9 17h3', chat: 'M4 5h16v11H10l-5 4v-4H4z',
  hands: 'M12 21c-4 0-7-2-7-6V8.500a1.500 1.500 0 0 1 3 0V12V5.500a1.500 1.500 0 0 1 3 0V13M12 21c4 0 7-2 7-6V8.500a1.500 1.500 0 0 0-3 0V12V5.500a1.500 1.500 0 0 0-3 0V13', folder: 'M3 6h6l2 2h10v11H3z',
  people: 'M9 5a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM2.500 20c0-3.500 2.500-5 6.500-5s6.500 1.500 6.500 5M16 5.500a3.500 3.500 0 0 1 0 6.500M18 15.500c2.200.6 3.500 2 3.500 4.500', shield: 'M12 3l8 3v6c0 4.500-3.500 7.500-8 9-4.500-1.500-8-4.500-8-9V6zM9 12l2 2 4-4',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5', plus: 'M12 5v14M5 12h14', check: 'M5 13l4 4L19 7', close: 'M6 6l12 12M18 6L6 18', more: 'M12 5.500v.01M12 12v.01M12 18.500v.01',
  phone: 'M6 4h4l1.500 4.500L9 10.500a11 11 0 0 0 4.500 4.500l2-2.500L20 14v4a2 2 0 0 1-2 2A14 14 0 0 1 4 6a2 2 0 0 1 2-2z', send: 'M4 12l16-8-6 16-3-7z', flag: 'M6 21V4h12l-3 4 3 4H6', down: 'M12 4v11M7 11l5 5 5-5M5 20h14', share: 'M12 15V4M8 7.500 12 4l4 3.500M6 12v8h12v-8', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', place: 'M12 21c4-4.500 7-7.500 7-11a7 7 0 0 0-14 0c0 3.500 3 6.500 7 11zM12 8v4', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v8', off: 'M4 4l16 16M5 12a10 10 0 0 1 4-2.500M19 12a10 10 0 0 0-6-3M9 16a4 4 0 0 1 6 0M12 19.500v.01', edit: 'M5 19l1-4L16 5l3 3L9 18z',
};
export const Icon = ({ name, size = 24 }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Hut = ({ size = 40 }) => (
  <svg width={size} height={size} viewBox="6 9 52 46" aria-hidden="true"><path d="M32 13 10 34q22 8 44 0Z" fill="#f2b632" /><path d="M17.500 39v11M32 41v10M46.500 39v11" stroke="currentColor" stroke-width="4" stroke-linecap="round" /></svg>
);

/**
 * Every group gets its own pattern, after Liberian country cloth: narrow woven strips sewn side by side.
 * It is drawn from the group's number, so it needs no picture upload and no data.
 */
const DYES = [['#26337a', '#f4f1e6', '#7b86c9'], ['#6b3a1f', '#f4f1e6', '#26337a'], ['#1b6b4a', '#f4f1e6', '#f2b632'], ['#26337a', '#f2b632', '#f4f1e6'], ['#8f2a26', '#f4f1e6', '#26337a'], ['#22233b', '#f4f1e6', '#c98a2b']];
function weave(id) {
  let n = (id * 2654435761) >>> 0;
  const next = (max) => { n = (n ^ (n << 13)) >>> 0; n = (n ^ (n >>> 17)) >>> 0; n = (n ^ (n << 5)) >>> 0; return n % max; };
  const [base, light, accent] = DYES[next(DYES.length)];
  const widths = [8 + next(8), 2 + next(3), 3 + next(6), 2 + next(3), 6 + next(6), 1 + next(3)];
  const colors = [base, light, base, accent, base, light];
  let at = 0;
  const stops = widths.map((w, i) => `${colors[i]} ${at}px ${(at += w)}px`);
  return `repeating-linear-gradient(90deg, ${stops.join(', ')})`;
}
export const Cloth = ({ id, band }) => <span class={band ? 'cloth band' : 'cloth'} style={{ backgroundImage: weave(id) }} aria-hidden="true" />;

export function Screen({ title, sub, parent, action, children, foot, top, wide }) {
  useEffect(() => { document.title = typeof title === 'string' ? `${title} · Palava Hut` : 'Palava Hut'; }, [title]);
  return (
    <>
      <header class={top ? 'bar top' : 'bar'}>
        {!top && <button class="iconbtn" onClick={() => back(parent)} aria-label="Back"><Icon name="back" /></button>}
        <div class="bartitle"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
        {action}
      </header>
      <main class={wide ? 'page flush' : 'page'}>{children}</main>
      {foot}
    </>
  );
}

/** Shows waiting, error and saved-copy states the same way on every screen. */
export function Loaded({ q, children }) {
  if (q.data) return children(q.data);
  if (q.error) return (
    <div class="empty"><Icon name={q.error.status ? 'lock' : 'off'} size={36} /><p>{q.error.message}</p>
      {!q.error.status && <button class="btn" onClick={q.reload}>Try again</button>}</div>
  );
  return <div class="skeleton" role="status" aria-label="Loading"><i /><i /><i /></div>;
}
export const Empty = ({ icon, children }) => <div class="empty"><Icon name={icon} size={36} />{children}</div>;

export const Row = ({ href, icon, lead, title, sub, badge, urgent, onClick, children }) => {
  const inner = (
    <>
      {lead ?? (icon && <span class="rowicon"><Icon name={icon} /></span>)}
      <span class="rowtext"><b>{title}</b>{sub && <small>{sub}</small>}</span>
      {badge ? <span class={urgent ? 'badge red' : 'badge'}>{badge}</span> : null}
      {children}{(href || onClick) && !children && <Icon name="next" size={18} />}
    </>
  );
  return href ? <a class="row" href={href}>{inner}</a> : onClick ? <button class="row" onClick={onClick}>{inner}</button> : <div class="row">{inner}</div>;
};

export const Field = ({ label, hint, children }) => <label class="field"><span>{label}</span>{hint && <small>{hint}</small>}{children}</label>;
export const Check = ({ label, hint, ...p }) => <label class="check"><input type="checkbox" {...p} /><span>{label}{hint && <small>{hint}</small>}</span></label>;
export const Options = ({ from, empty }) => <>{empty && <option value="">{empty}</option>}{(Array.isArray(from) ? from.map((v) => [v, v]) : Object.entries(from)).map(([v, l]) => <option value={v} key={v}>{l}</option>)}</>;

/** A form that cannot be sent twice, keeps what was typed after an error, and reads values by field name. */
export function Form({ onSubmit, button, children, danger }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = useRef({});
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const v = Object.fromEntries(new FormData(form));
    for (const c of form.querySelectorAll('input[type=checkbox][name]')) if (!c.dataset.list) v[c.name] = c.checked;
    // The same content keeps the same key, so trying again after a lost reply cannot post twice.
    const print = JSON.stringify(v);
    if (last.current.print !== print) last.current = { print, key: newKey() };
    setBusy(true); setError('');
    try { await onSubmit(v, last.current.key, form); } catch (err) { if (live.current) setError(err.message); }
    if (live.current) setBusy(false);
  };
  return (
    <form onSubmit={submit} class="form">
      {children}
      {error && <p class="error" role="alert">{error}</p>}
      <button class={danger ? 'btn danger wide' : 'btn primary wide'} disabled={busy}>{busy ? 'Please wait…' : button}</button>
    </form>
  );
}

// ---- Toasts and choice sheets, usable from any code ----
export const toast = (message) => emit('toast', message);
/** Opens a sheet and resolves to the chosen value, or null. actions: [{ value, label, icon, danger }] */
export const ask = (options) => new Promise((resolve) => emit('ask', { ...options, resolve }));
export const sure = (title, body, label, danger = true) => ask({ title, body, actions: [{ value: true, label, danger, main: true }] });

export function Overlays() {
  const [note, setNote] = useState(null);
  const [sheet, setSheet] = useState(null);
  const ref = useRef();
  useEffect(() => on((type, d) => {
    if (type === 'toast') setNote({ text: d, id: Date.now() });
    if (type === 'refused') setNote({ text: `Not sent: ${d.message}`, id: Date.now() });
    if (type === 'ask') setSheet(d);
  }), []);
  useEffect(() => { if (note) { const t = setTimeout(() => setNote(null), 5000); return () => clearTimeout(t); } }, [note]);
  useEffect(() => { if (sheet && !ref.current.open) ref.current.showModal(); }, [sheet]);
  const done = (v) => { sheet.resolve(v); setSheet(null); };
  return (
    <>
      <div class="toasts" role="status">{note && <p class="toast" key={note.id}>{note.text}</p>}</div>
      {sheet && (
        <dialog ref={ref} class="sheet" onCancel={(e) => { e.preventDefault(); done(null); }} onClick={(e) => e.target === ref.current && done(null)} aria-labelledby="sheet-title">
          <div>
            <h2 id="sheet-title">{sheet.title}</h2>
            {sheet.body && <p>{sheet.body}</p>}
            {sheet.actions.map((a) => <button key={a.label} class={a.main ? `btn wide ${a.danger ? 'danger' : 'primary'}` : `sheetbtn ${a.danger ? 'reddish' : ''}`} onClick={() => done(a.value)}>{a.icon && <Icon name={a.icon} />}{a.label}</button>)}
            <button class="btn wide" onClick={() => done(null)}>{sheet.close ?? 'Cancel'}</button>
          </div>
        </dialog>
      )}
    </>
  );
}
/** Runs a request and says so when it fails. Resolves to the result, or undefined. */
export async function attempt(method, path, body, done) {
  try { const r = await api(method, path, body); if (done) toast(done); return r; } catch (err) { toast(err.message); }
}

// ---- Dates. Liberia is on GMT all year; everyone sees event times as they are in Liberia. ----
const fmt = (o) => { const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }); return (t) => f.format(t); };
export const time = fmt({ hour: 'numeric', minute: '2-digit', hour12: true });
export const day = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
export const shortDay = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
export const dateYear = fmt({ day: 'numeric', month: 'long', year: 'numeric' });
export const dayNumber = fmt({ day: 'numeric' });
export const month = fmt({ month: 'short' });
const dayIndex = (t) => Math.floor(t / 86_400_000);
export function near(t) {
  const d = dayIndex(t) - dayIndex(Date.now());
  return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : shortDay(t);
}
export function ago(t) {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : dayIndex(t) === dayIndex(Date.now()) ? time(t) : near(t);
}
export const toInput = (t) => new Date(t).toISOString().slice(0, 16);
export const fromInput = (v) => Date.parse(v.length === 10 ? `${v}T00:00Z` : `${v}Z`);
export const size = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Liberian numbers the way people say them: 0770 123 456 */
export const phoneText = (p) => (/^\+231\d{9}$/.test(p) ? `0${p.slice(4, 7)} ${p.slice(7, 10)} ${p.slice(10)}` : p);

/** User text as text: web links become links, everything else stays exactly as typed. */
export function Body({ text }) {
  return <div class="bodytext">{text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,!?)])/g).map((p, i) => (i % 2 ? <a href={p} target="_blank" rel="noopener noreferrer nofollow" key={i}>{p}</a> : p))}</div>;
}
export const reportLink = (type, id, groupId) => `/report?type=${type}&id=${id}${groupId ? `&group=${groupId}` : ''}`;
