import { useState } from 'preact/hooks';
import { COUNTIES } from '../../shared/constants.js';
import { api } from '../api.js';
import { Check, Field, Form, Hut, Options, Screen, toast } from '../ui.jsx';

export function Welcome() {
  const invited = sessionStorage.getItem('after');
  return (
    <main class="welcome">
      <div class="brand"><Hut size={72} /><h1>Palava Hut</h1></div>
      <p class="lead">{invited ? 'You are invited to a group. Make an account or log in to see it.' : 'Where your church, mosque or community group keeps in touch.'}</p>
      <ul><li>Announcements, events and meeting updates</li><li>Prayer and dua requests, group chat and files</li><li>Works on small phones and slow internet</li></ul>
      <a class="btn gold wide" href="/signup">Make an account</a>
      <a class="btn clear wide" href="/login">Log in</a>
    </main>
  );
}

function Password({ name = 'password', label = 'Password', hint, isNew }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <Field label={label} hint={hint}><input name={name} type={show ? 'text' : 'password'} required minLength={isNew ? 8 : 1} maxLength={200} autocomplete={isNew ? 'new-password' : 'current-password'} autocapitalize="none" /></Field>
      <Check label="Show password" checked={show} onChange={(e) => setShow(e.currentTarget.checked)} />
    </>
  );
}
const Phone = () => <Field label="Phone number" hint="Outside Liberia? Start with + and your country code."><input name="phone" type="tel" required autocomplete="username" placeholder="0770 123 456" /></Field>;

export function RecoveryCode({ code, done }) {
  const pretty = code.match(/.{1,4}/g).join(' ');
  return (
    <div class="stack">
      <h2>Write down this code</h2>
      <p>If you forget your password, this code is how you get back in. Keep it on paper, and do not share it.</p>
      <p class="code">{pretty}</p>
      {navigator.clipboard && <button class="btn wide" onClick={() => navigator.clipboard.writeText(pretty).then(() => toast('Code copied'), () => {})}>Copy code</button>}
      <button class="btn primary wide" onClick={done}>I have saved it</button>
    </div>
  );
}

export function Signup({ signedIn }) {
  const [made, setMade] = useState(null);
  if (made) return <Screen title="Your account is ready" top><RecoveryCode code={made.recoveryCode} done={() => signedIn(made.me)} /></Screen>;
  return (
    <Screen title="Make an account">
      <Form button="Make account" onSubmit={async (v) => setMade(await api('POST', '/auth/signup', v))}>
        <Field label="Your name" hint="People in your groups will see this."><input name="name" required minLength={2} maxLength={60} autocomplete="name" /></Field>
        <Phone />
        <Password isNew hint="At least 8 characters. Three words together are strong and easy to remember." />
        <Field label="County (optional)" hint="Shows groups near you first."><select name="county"><Options from={COUNTIES} empty="Choose a county" /></select></Field>
        <p class="note">Only group leaders can see your phone number. You can change this at any time.</p>
      </Form>
      <p class="center">Have an account? <a href="/login">Log in</a></p>
    </Screen>
  );
}

export function Login({ signedIn }) {
  return (
    <Screen title="Log in">
      <Form button="Log in" onSubmit={async (v) => signedIn((await api('POST', '/auth/login', v)).me)}><Phone /><Password /></Form>
      <p class="center"><a href="/reset">I forgot my password</a></p>
      <p class="center">New here? <a href="/signup">Make an account</a></p>
    </Screen>
  );
}

export function Reset({ signedIn }) {
  const [made, setMade] = useState(null);
  if (made) return <Screen title="Password changed" top><p>Your old code no longer works. Here is your new one.</p><RecoveryCode code={made.recoveryCode} done={() => signedIn(made.me)} /></Screen>;
  return (
    <Screen title="Set a new password" parent="/login">
      <Form button="Change password" onSubmit={async (v) => setMade(await api('POST', '/auth/reset', v))}>
        <Phone />
        <Field label="Recovery code" hint="The code you wrote down when you made your account. Lost it? The safety team can give you a new one."><input name="code" required autocapitalize="characters" autocomplete="one-time-code" /></Field>
        <Password name="newPassword" label="New password" isNew />
      </Form>
    </Screen>
  );
}
export { Password };
