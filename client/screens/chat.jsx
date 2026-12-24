import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LIMITS } from '../../shared/constants.js';
import { api, cached, dataSaver, load, newKey, on, pending, saveCache, sendLater, unsend, useData } from '../api.js';
import { back, go } from '../router.js';
import { Check, Field, Form, Icon, Loaded, Row, Screen, ask, attempt, near, reportLink, sure, time, toast } from '../ui.jsx';

export function Rooms({ id }) {
  const q = useData(`/groups/${id}/rooms`);
  const [adding, setAdding] = useState(false);
  return (
    <Screen title="Chat" sub={q.data?.groupName} parent={`/g/${id}`}>
      <Loaded q={q}>{(d) => (
        <>
          <div class="card list">{d.rooms.map((r) => <Row key={r.id} href={`/r/${r.id}`} icon={r.leadersOnly ? 'lock' : 'chat'} title={r.name} sub={r.last ? `${r.last.text}` : r.leadersOnly ? 'Only leaders can read this' : 'No messages yet'} badge={r.unread > 99 ? '99+' : r.unread} />)}</div>
          {d.isLeader && (adding ? (
            <div class="card pad"><Form button="Open chat" onSubmit={async (v, key) => { const r = await api('POST', `/groups/${id}/rooms`, v, key); go(`/r/${r.id}`); }}>
              <Field label="Chat name" hint="For example: Choir, Youth, Ushers"><input name="name" required minLength={2} maxLength={40} autofocus /></Field><Check name="leadersOnly" label="Leaders only" /></Form></div>
          ) : <button class="btn wide" onClick={() => setAdding(true)}><Icon name="plus" size={20} /> New chat</button>)}
        </>)}</Loaded>
    </Screen>
  );
}

const merge = (old, add) => {
  const all = new Map(old.map((m) => [m.id, m]));
  add.forEach((m) => all.set(m.id, m));
  return [...all.values()].sort((a, b) => a.id - b.id);
};

export function Room({ id, me }) {
  const path = `/rooms/${id}/messages`;
  const [d, setD] = useState(() => cached(path) ?? null);
  const [error, setError] = useState(null);
  const [text, setText] = useState('');
  const [, tick] = useState(0);
  const lastId = useRef(0);
  const readId = useRef(0);
  const box = useRef();
  const stick = useRef(true); // stay at the newest message unless the reader scrolled up
  const grow = useRef(0);

  const messages = d?.messages ?? [];
  lastId.current = messages.length ? messages[messages.length - 1].id : 0;

  const refresh = async () => {
    try {
      const r = await load(path);
      setError(null);
      // If we missed more than one page, start from the newest page rather than leave a hole.
      setD((o) => (o && r.messages[0]?.id <= (o.messages[o.messages.length - 1]?.id ?? 0) ? { ...r, more: o.more, messages: merge(o.messages, r.messages) } : r));
    } catch (err) { setError(err); if (err.status) setD(null); }
  };
  const poll = async () => {
    try { const r = await api('GET', `${path}?after=${lastId.current}`); if (r.messages.length) setD((o) => ({ ...(o ?? r), messages: merge(o?.messages ?? [], r.messages) })); } catch { /* the banner shows it */ }
  };

  useEffect(() => {
    let source, timer;
    const start = () => {
      refresh();
      if (dataSaver() || !window.EventSource) { timer = setInterval(poll, 30_000); return; }
      let first = true;
      source = new EventSource(`/api/rooms/${id}/stream`);
      source.onopen = () => { if (!first) refresh(); first = false; };
      source.onmessage = (e) => {
        const x = JSON.parse(e.data);
        setD((o) => o && { ...o, messages: x.message ? merge(o.messages, [x.message]) : o.messages.map((m) => (m.id === x.removed ? { ...m, removed: true, body: '' } : m)) });
      };
      source.onerror = () => { if (source.readyState === 2) { clearInterval(timer); timer = setInterval(poll, 30_000); } };
    };
    const stop = () => { source?.close(); source = null; clearInterval(timer); };
    // No live connection while the phone is in a pocket: it would use battery and data.
    const vis = () => (document.hidden ? stop() : (stop(), start()));
    start();
    document.addEventListener('visibilitychange', vis);
    const off = on((type, x) => {
      if (type === 'outbox') tick((n) => n + 1);
      if (type === 'sent' && x.item.path === path) setD((o) => o && { ...o, messages: merge(o.messages, [x.result.message]) });
      if (type === 'refused' && x.item.path === path) setText((t) => t || x.item.body.body);
    });
    return () => { stop(); off(); document.removeEventListener('visibilitychange', vis); };
  }, [id]);

  useEffect(() => {
    if (!d) return;
    saveCache(path, { ...d, more: d.more || d.messages.length > 30, messages: d.messages.slice(-30) });
    if (lastId.current > readId.current && !document.hidden) { readId.current = lastId.current; api('POST', `/rooms/${id}/read`, { lastId: lastId.current }).catch(() => {}); }
  }, [d]);

  const waiting = pending(path).filter((o) => !messages.some((m) => m.cid === o.body.cid));
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (grow.current) { el.scrollTop += el.scrollHeight - grow.current; grow.current = 0; } else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [d, waiting.length]);

  const older = async () => {
    try {
      const r = await api('GET', `${path}?before=${messages[0].id}`);
      grow.current = box.current.scrollHeight;
      setD((o) => ({ ...o, more: r.more, messages: merge(r.messages, o.messages) }));
    } catch (err) { toast(err.message); }
  };
  const send = (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    stick.current = true;
    sendLater(path, { body, cid: newKey() });
    setText('');
  };
  const menu = async (m) => {
    const mine = m.authorId === me.id;
    const v = await ask({ title: mine ? 'Your message' : m.author, actions: [
      navigator.clipboard && { value: 'copy', label: 'Copy text', icon: 'notes' },
      (mine || d.isLeader) && { value: 'remove', label: 'Remove for everyone', icon: 'close', danger: true },
      !mine && { value: 'report', label: 'Report', icon: 'flag', danger: true }].filter(Boolean) });
    if (v === 'copy') navigator.clipboard.writeText(m.body).then(() => toast('Copied'), () => {});
    if (v === 'report') go(reportLink('message', m.id));
    if (v === 'remove' && (await attempt('DELETE', `/messages/${m.id}`))) setD((o) => ({ ...o, messages: o.messages.map((x) => (x.id === m.id ? { ...x, removed: true, body: '' } : x)) }));
  };
  const closeRoom = async () => { if (await sure('Close this chat?', 'Nobody will be able to read or write in it.', 'Close chat') && (await attempt('DELETE', `/rooms/${id}`, null, 'Chat closed'))) back(`/g/${d.room.groupId}/chat`); };

  let lastDay, lastAuthor;
  return (
    <Screen wide title={d?.room.name ?? 'Chat'} sub={d?.room.groupName} parent={d ? `/g/${d.room.groupId}/chat` : '/'}
      action={d?.isLeader && !d.room.isMain && <button class="iconbtn" aria-label="Close this chat" onClick={closeRoom}><Icon name="close" /></button>}
      foot={d && (d.mutedUntil > Date.now() ? <p class="composer note">A leader muted you until {near(d.mutedUntil)}, {time(d.mutedUntil)}.</p> : (
        <form class="composer" onSubmit={send}>
          <label class="sr" for="msg">Message</label>
          <textarea id="msg" rows={Math.min(5, Math.max(text.split('\n').length, Math.ceil(text.length / 34) || 1))} value={text} maxLength={LIMITS.message} onInput={(e) => setText(e.currentTarget.value)} placeholder="Write a message"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) send(e); }} />
          <button class="sendbtn" aria-label="Send" disabled={!text.trim()}><Icon name="send" /></button>
        </form>))}>
      {!d ? <Loaded q={{ error, reload: refresh }} /> : (
        <div class="messages" ref={box} tabIndex={0} aria-label="Messages" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
          {d.more && <button class="btn small older" onClick={older}>Show older messages</button>}
          {!messages.length && !waiting.length && <p class="hello">{d.room.leadersOnly ? 'Only leaders can read this chat.' : 'Say hello to the group.'}</p>}
          {messages.map((m) => {
            const dayLabel = near(m.at);
            const newDay = dayLabel !== lastDay;
            const mine = m.authorId === me.id;
            const named = !mine && (newDay || lastAuthor !== m.authorId);
            lastDay = dayLabel; lastAuthor = m.authorId;
            return (
              <div key={m.id} class={mine ? 'msg mine' : 'msg'}>
                {newDay && <p class="dayline"><span>{dayLabel}</span></p>}
                {named && <span class="who">{m.author}</span>}
                {m.removed ? <p class="bubble gone">Message removed</p> : <button class="bubble" onClick={() => menu(m)}><span>{m.body}</span><time>{time(m.at)}</time></button>}
              </div>);
          })}
          {waiting.map((o) => <div key={o.key} class="msg mine"><button class="bubble waiting" onClick={async () => { if (!o.busy && (await sure('Not sent yet', 'It will go out when you have signal.', 'Do not send it'))) unsend(o.key); }}><span>{o.body.body}</span><time>Sending…</time></button></div>)}
        </div>)}
    </Screen>
  );
}
