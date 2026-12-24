import { useState } from 'preact/hooks';
import { LIMITS } from '../../shared/constants.js';
import { api, load, useData } from '../api.js';
import { back, go } from '../router.js';
import { Body, Check, Empty, Field, Form, Icon, Loaded, Screen, ago, ask, attempt, dateYear, day, fromInput, reportLink, sure, time, toInput, toast } from '../ui.jsx';

export function Posts({ id, path }) {
  const meeting = path.endsWith('/meetings');
  const kind = meeting ? 'meeting' : 'announcement';
  const url = `/groups/${id}/posts?kind=${kind}`;
  const q = useData(url);
  const [older, setOlder] = useState(null);
  return (
    <Screen title={meeting ? 'Meeting updates' : 'Announcements'} sub={q.data?.groupName} parent={`/g/${id}`}
      action={q.data?.isLeader && <a class="iconbtn" href={`/g/${id}/post/${kind}`} aria-label="Write new"><Icon name="plus" /></a>}>
      <Loaded q={q}>{(d) => {
        const posts = [...d.posts, ...(older?.posts ?? [])];
        const last = older ?? d;
        if (!posts.length) return <Empty icon={meeting ? 'notes' : 'horn'}><p>{meeting ? 'No meeting updates yet.' : 'No announcements yet.'}</p>{d.isLeader && <a class="btn primary" href={`/g/${id}/post/${kind}`}>Write the first one</a>}</Empty>;
        return (
          <>
            <div class="card list">{posts.map((p) => (
              <a class="post" href={`/p/${p.id}`} key={p.id}>
                {p.urgent ? <span class="tag red">Urgent</span> : null}{p.pinned ? <span class="tag"><Icon name="pin" size={14} /> Pinned</span> : null}
                <b>{p.title}</b><p class="clip">{p.body}</p><small>{meeting ? `Met ${dateYear(p.metAt)}` : `${p.author}, ${ago(p.createdAt)}`}</small>
              </a>))}</div>
            {last.more && <button class="btn wide" onClick={async () => { try { const r = await load(`${url}&before=${last.next}`); setOlder({ ...r, posts: [...(older?.posts ?? []), ...r.posts] }); } catch (err) { toast(err.message); } }}>Show older</button>}
          </>
        );
      }}</Loaded>
    </Screen>
  );
}

export function Post({ id }) {
  const q = useData(`/posts/${id}`);
  const p = q.data?.post;
  const parent = p ? `/g/${p.groupId}` : '/';
  const menu = async () => {
    const v = await ask({ title: p.title, actions: [
      ...(q.data.isLeader ? [{ value: 'edit', label: 'Edit', icon: 'edit' }, { value: 'remove', label: 'Remove', icon: 'close', danger: true }] : []),
      { value: 'report', label: 'Report', icon: 'flag', danger: true }] });
    if (v === 'edit') go(`/p/${id}/edit`);
    if (v === 'report') go(reportLink('post', id));
    if (v === 'remove' && (await sure('Remove this?', 'Nobody will be able to read it.', 'Remove')) && (await attempt('DELETE', `/posts/${id}`, null, 'Removed'))) back(parent);
  };
  return (
    <Screen title={p?.kind === 'meeting' ? 'Meeting update' : 'Announcement'} sub={q.data?.groupName} parent={parent} action={p && <button class="iconbtn" onClick={menu} aria-label="Options"><Icon name="more" /></button>}>
      <Loaded q={q}>{({ post }) => (
        <article class="article">
          {post.urgent ? <span class="tag red">Urgent</span> : null}
          <h2 class="big">{post.title}</h2>
          <p class="byline">{post.author}, {ago(post.createdAt)}{post.editedAt ? ' (edited)' : ''}</p>
          {post.metAt && <p class="facts"><Icon name="calendar" size={18} /> Met {dateYear(post.metAt)}</p>}
          <Body text={post.body} />
          {post.nextAt && <p class="next"><b>Next meeting</b>{day(post.nextAt)}, {time(post.nextAt)}</p>}
        </article>)}</Loaded>
    </Screen>
  );
}

export function EditPost({ id, kind: newKind }) {
  const q = useData(newKind ? null : `/posts/${id}`);
  if (newKind) return <PostForm kind={newKind === 'meeting' ? 'meeting' : 'announcement'} groupId={id} />;
  return q.data ? <PostForm kind={q.data.post.kind} post={q.data.post} /> : <Screen title="Edit"><Loaded q={q}>{() => null}</Loaded></Screen>;
}
function PostForm({ kind, groupId, post: p }) {
  const meeting = kind === 'meeting';
  const save = async (v, key) => {
    const body = { ...v, kind, metAt: v.metAt ? fromInput(v.metAt) : null, nextAt: v.nextAt ? fromInput(v.nextAt) : null };
    if (p) { await api('PATCH', `/posts/${p.id}`, body); toast('Saved'); back(`/p/${p.id}`); return; }
    const r = await api('POST', `/groups/${groupId}/posts`, body, key);
    toast('Sent to the group');
    go(`/p/${r.id}`, true);
  };
  return (
    <Screen title={p ? 'Edit' : meeting ? 'New meeting update' : 'New announcement'} parent={p ? `/p/${p.id}` : `/g/${groupId}`}>
      <Form button={p ? 'Save changes' : 'Send to group'} onSubmit={save}>
        <Field label="Title"><input name="title" required minLength={2} maxLength={LIMITS.title} value={p?.title} /></Field>
        {meeting && <Field label="Meeting date"><input name="metAt" type="date" required value={toInput(p?.metAt ?? Date.now()).slice(0, 10)} /></Field>}
        <Field label={meeting ? 'What was discussed and decided' : 'Message'}><textarea name="body" required rows={8} maxLength={LIMITS.body} value={p?.body} /></Field>
        {meeting && <Field label="Next meeting (optional)"><input name="nextAt" type="datetime-local" value={p?.nextAt ? toInput(p.nextAt) : ''} /></Field>}
        <Check name="pinned" label="Keep at the top" defaultChecked={!!p?.pinned} />
        {!meeting && <Check name="urgent" label="Urgent" hint="Alerts everyone, even people who turned announcements off." defaultChecked={!!p?.urgent} />}
      </Form>
    </Screen>
  );
}
