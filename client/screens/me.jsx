import { useEffect, useState } from 'preact/hooks';
import { COUNTIES } from '../../shared/constants.js';
import { api, clearPrivateData, dataSaver, pending, setDataSaver, useData } from '../api.js';
import { disablePush, pushOn } from '../push.js';
import { go } from '../router.js';
import { Check, Field, Form, Loaded, Options, Row, Screen, ago, attempt, phoneText, sure, toast } from '../ui.jsx';
import { Password, RecoveryCode } from './auth.jsx';
import { PushCard } from './alerts.jsx';
import { Install } from './home.jsx';

export function Me({ me, setMe }) {
  const [saver, setSaver] = useState(dataSaver());
  const [push, setPush] = useState(false);
  useEffect(() => { pushOn().then(setPush, () => {}); }, []);
  const logout = async () => {
    const n = pending().length;
    if (!(await sure('Log out?', n ? `${n} unsent ${n === 1 ? 'message' : 'messages'} will be lost. Everything saved on this phone will be cleared.` : 'Everything saved on this phone will be cleared.', 'Log out'))) return;
    await disablePush().catch(() => {});
    try { await api('POST', '/auth/logout', {}); } catch (err) { return toast(err.message); }
    clearPrivateData(); setMe(null); go('/', true);
  };
  return (
    <Screen top title="Me">
      <p class="who-am-i"><b>{me.name}</b><br />{phoneText(me.phone)}</p>
      {me.isAdmin && <div class="card list"><Row href="/admin" icon="shield" title="Safety team" sub="Groups to approve and reports to check" /></div>}
      <PushCard me={me} /><Install />
      <section><h2>Profile and privacy</h2><div class="card pad">
        <Form button="Save" onSubmit={async (v) => { setMe((await api('PATCH', '/me', v)).me); toast('Saved'); }}>
          <Field label="Your name"><input name="name" required minLength={2} maxLength={60} value={me.name} /></Field>
          <Field label="County"><select name="county" value={me.county ?? ''}><Options from={COUNTIES} empty="Not set" /></select></Field>
          <Field label="Who can see my phone number"><select name="phoneVisibility" value={me.phoneVisibility}><Options from={{ nobody: 'Nobody', leaders: 'Leaders of my groups', members: 'Everyone in my groups' }} /></select></Field>
        </Form></div></section>
      <section><h2>This phone</h2><div class="card pad">
        <Check label="Save data" hint="Chat updates every 30 seconds, not live. Asks before big downloads." checked={saver} onChange={(e) => { setDataSaver(e.currentTarget.checked); setSaver(e.currentTarget.checked); }} />
        {push && <button class="btn wide" onClick={async () => { await disablePush(); setPush(false); toast('Alerts are off on this phone'); }}>Turn off alerts on this phone</button>}
      </div></section>
      <div class="card list"><Row href="/me/security" icon="lock" title="Password and security" sub="Devices, recovery code, delete account" /></div>
      <button class="btn wide" onClick={logout}>Log out</button>
    </Screen>
  );
}

export function Security({ setMe }) {
  const q = useData('/me/sessions');
  const [code, setCode] = useState(null);
  if (code) return <Screen title="Recovery code" top><RecoveryCode code={code} done={() => setCode(null)} /></Screen>;
  return (
    <Screen title="Password and security" parent="/me">
      <section><h2>Where you are logged in</h2><Loaded q={q}>{(d) => <div class="card list">{d.sessions.map((s) => <Row key={s.id} title={s.current ? `${s.device} (this one)` : s.device} sub={`Last used ${ago(s.lastSeen)}`}>{!s.current && <button class="btn small" onClick={async () => { if (await attempt('DELETE', `/me/sessions/${s.id}`, null, 'Logged out there')) q.reload(); }}>Log out</button>}</Row>)}</div>}</Loaded></section>
      <div class="card list"><details><summary>Change password</summary><div><Form button="Change password" onSubmit={async (v, _, form) => { await api('POST', '/me/password', v); form.reset(); q.reload(); toast('Changed. Other devices were logged out.'); }}>
        <Password label="Password now" /><Password name="newPassword" label="New password" isNew /></Form></div></details>
      <details><summary>Get a new recovery code</summary><div><p>Lost the code you wrote down? Get a new one. The old one will stop working.</p><Form button="Get new code" onSubmit={async (v) => setCode((await api('POST', '/me/recovery', v)).recoveryCode)}><Password /></Form></div></details>
      <details><summary>Delete account</summary><div><p>This removes your name, phone number, chat messages and requests. Announcements and files you shared stay with the group. You cannot undo it.</p>
        <Form danger button="Delete my account" onSubmit={async (v) => { if (!(await sure('Delete your account?', 'You cannot undo this.', 'Delete'))) return; await api('POST', '/me/delete', v); clearPrivateData(); setMe(null); go('/', true); }}><Password /></Form></div></details></div>
    </Screen>
  );
}
