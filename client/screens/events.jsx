import { ACTIVITIES, LIMITS, REPEATS } from '../../shared/constants.js';
import { api, sendLater, useData } from '../api.js';
import { back, go } from '../router.js';
import { Body, Empty, Field, Form, Icon, Loaded, Options, Screen, ask, attempt, day, dayNumber, fromInput, month, near, reportLink, sure, time, toInput, toast } from '../ui.jsx';

export const EventCard = ({ e, showGroup }) => (
  <a class={e.cancelled ? 'card event off' : 'card event'} href={`/e/${e.id}/${e.at}`}>
    <span class="date"><small>{month(e.at)}</small><b>{dayNumber(e.at)}</b></span>
    <span class="rowtext"><b>{e.title}</b><small>{near(e.at)}, {time(e.at)}</small><small>{showGroup ? e.groupName : e.place}</small></span>
    {e.cancelled ? <span class="tag red">Cancelled</span> : e.mine === 'yes' ? <span class="tag green">Going</span> : null}
  </a>
);
const Days = ({ events, showGroup }) => <div class="stack">{events.map((e) => <EventCard key={`${e.id}-${e.at}`} e={e} showGroup={showGroup} />)}</div>;

export function Calendar() {
  const q = useData('/events');
  return <Screen top title="Events"><Loaded q={q}>{(d) => (d.events.length ? <Days events={d.events} showGroup /> : <Empty icon="calendar"><p>Nothing is planned in your groups for the next 60 days.</p></Empty>)}</Loaded></Screen>;
}
export function GroupEvents({ id }) {
  const q = useData(`/groups/${id}/events`);
  return (
    <Screen title="Events" sub={q.data?.groupName} parent={`/g/${id}`} action={q.data?.isLeader && <a class="iconbtn" href={`/g/${id}/new-event`} aria-label="Add event"><Icon name="plus" /></a>}>
      <Loaded q={q}>{(d) => (d.events.length ? <Days events={d.events} /> : <Empty icon="calendar"><p>Nothing is planned yet.</p>{d.isLeader && <a class="btn primary" href={`/g/${id}/new-event`}>Add an event</a>}</Empty>)}</Loaded>
    </Screen>
  );
}

const length = (m) => (m < 60 ? `${m} minutes` : m % 1440 === 0 ? `${m / 1440} ${m === 1440 ? 'day' : 'days'}` : `${m / 60} ${m === 60 ? 'hour' : 'hours'}`);

export function Event({ id, at }) {
  const q = useData(`/events/${id}/${at}`);
  const e = q.data?.event;
  const parent = e ? `/g/${e.groupId}/events` : '/events';
  const menu = async () => {
    const lead = q.data.isLeader;
    const v = await ask({ title: e.title, actions: [
      lead && { value: 'edit', label: 'Edit', icon: 'edit' },
      lead && !e.cancelled && { value: 'one', label: e.repeat === 'none' ? 'Cancel event' : 'Cancel this date only', icon: 'close', danger: true },
      lead && !e.allCancelled && e.repeat !== 'none' && { value: 'all', label: 'Cancel all dates', icon: 'close', danger: true },
      lead && { value: 'remove', label: 'Delete without telling anyone', icon: 'close', danger: true },
      { value: 'report', label: 'Report', icon: 'flag', danger: true }].filter(Boolean) });
    if (v === 'edit') go(`/e/${id}/${at}/edit`);
    if (v === 'report') go(reportLink('event', id));
    if ((v === 'one' || v === 'all') && (await sure('Cancel this event?', 'Everyone in the group will get an alert.', 'Cancel event')) && (await attempt('POST', `/events/${id}/cancel`, { at: +at, all: v === 'all' }, 'Cancelled. The group has been told.'))) q.reload();
    if (v === 'remove' && (await sure('Delete this event?', e.repeat === 'none' ? 'It will disappear from the calendar.' : 'All its dates will disappear from the calendar.', 'Delete')) && (await attempt('DELETE', `/events/${id}`, null, 'Deleted'))) back(parent);
  };
  const answer = (a) => {
    if (e.mine === a) return;
    sendLater(`/events/${id}/rsvp`, { at: +at, answer: a }, `rsvp:${id}:${at}`);
    q.change((d) => ({ ...d, event: { ...d.event, mine: a, going: d.event.going + (a === 'yes') - (d.event.mine === 'yes') } }));
  };
  return (
    <Screen title="Event" sub={e?.groupName} parent={parent} action={e && <button class="iconbtn" onClick={menu} aria-label="Options"><Icon name="more" /></button>}>
      <Loaded q={q}>{({ event: x, people }) => (
        <article class="article">
          {x.cancelled && <p class="error">This event is cancelled.</p>}
          <h2 class="big">{x.title}</h2>
          <p class="facts"><Icon name="calendar" size={20} /><span><b>{day(x.at)}</b><br />{time(x.at)}, {length(x.minutes)}{x.repeat !== 'none' && `. ${REPEATS[x.repeat]}`}</span></p>
          <p class="facts"><Icon name="place" size={20} /> {x.place}</p>
          {x.activity && <p class="tags"><span class="tag">{ACTIVITIES[x.activity]}</span></p>}
          {x.about && <Body text={x.about} />}
          {!x.cancelled && x.at + x.minutes * 60_000 > Date.now() && <section><h2>Are you coming?</h2>
            <div class="answers" role="group" aria-label="Are you coming?">{[['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']].map(([v, l]) => <button key={v} class="btn" aria-pressed={x.mine === v} onClick={() => answer(v)}>{x.mine === v && <Icon name="check" size={18} />}{l}</button>)}</div>
            <p>{x.going === 0 ? 'No one has said yes so far.' : `${x.going} ${x.going === 1 ? 'person is' : 'people are'} coming.`}</p></section>}
          {people?.length > 0 && <section><h2>Answers</h2><p class="note">Only leaders see names.</p><div class="card list">{people.map((p) => <div class="log" key={p.name + p.answer}><span>{p.name}</span><small>{{ yes: 'Yes', maybe: 'Maybe', no: 'No' }[p.answer]}</small></div>)}</div></section>}
        </article>)}</Loaded>
    </Screen>
  );
}

export function EditEvent({ id, at }) {
  const q = useData(at ? `/events/${id}/${at}` : null);
  const e = q.data?.event;
  if (at && !e) return <Screen title="Edit event"><Loaded q={q}>{() => null}</Loaded></Screen>;
  const start = new Date(Date.now() + 86_400_000); start.setUTCHours(9, 0, 0, 0);
  const lengths = { 30: '30 minutes', 60: '1 hour', 90: '1 hour 30 minutes', 120: '2 hours', 180: '3 hours', 240: '4 hours', 480: 'All day', 1440: '1 day and night', 2880: '2 days', 4320: '3 days' };
  if (e && !lengths[e.minutes]) lengths[e.minutes] = length(e.minutes);
  const save = async (v, key) => {
    const body = { ...v, startsAt: fromInput(v.startsAt), minutes: Number(v.minutes) };
    if (e) { const r = await api('PATCH', `/events/${id}`, body); toast('Saved'); go(`/e/${id}/${r.at}`, true); return; }
    const r = await api('POST', `/groups/${id}/events`, body, key);
    toast('The group has been told');
    go(`/e/${r.id}/${r.at}`, true);
  };
  return (
    <Screen title={e ? 'Edit event' : 'New event'} parent={e ? `/e/${id}/${at}` : `/g/${id}/events`}>
      <Form button={e ? 'Save changes' : 'Add event'} onSubmit={save}>
        {e && e.repeat !== 'none' && <p class="note">Changes apply to every date of this event.</p>}
        <Field label="Event name"><input name="title" required minLength={2} maxLength={LIMITS.title} value={e?.title} placeholder="Sunday service" /></Field>
        <Field label={e && e.repeat !== 'none' ? 'First date and time' : 'Date and time'} hint="Liberia time"><input name="startsAt" type="datetime-local" required value={toInput(e?.startsAt ?? start.getTime())} /></Field>
        <Field label="How long"><select name="minutes" value={String(e?.minutes ?? 120)}><Options from={lengths} /></select></Field>
        <Field label="Repeats"><select name="repeat" value={e?.repeat ?? 'none'}><Options from={REPEATS} /></select></Field>
        <Field label="Place"><input name="place" required minLength={2} maxLength={120} value={e?.place} /></Field>
        <Field label="Activity (optional)"><select name="activity" value={e?.activity ?? ''}><Options from={ACTIVITIES} empty="Choose one" /></select></Field>
        <Field label="Details (optional)"><textarea name="about" rows={4} maxLength={LIMITS.body} value={e?.about} /></Field>
      </Form>
    </Screen>
  );
}
