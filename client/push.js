import { api } from './api.js';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export async function pushOn() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  return !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription());
}
export async function enablePush(key) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Alerts are blocked. Allow them in your browser settings for this site.');
  const reg = await navigator.serviceWorker.ready;
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  let sub;
  try { sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw })); } catch { throw new Error('This phone could not turn on alerts. Check your connection and try again.'); }
  await api('POST', '/push', sub.toJSON());
}
export async function disablePush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api('POST', '/push/off', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}
