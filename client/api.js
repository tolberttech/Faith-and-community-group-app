import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

const SLOW = 45_000; // 2G can take this long and still succeed
const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = (type, data) => [...listeners].forEach((fn) => fn(type, data));

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

let offline = false;
export const isOffline = () => offline;
function setOffline(v) { if (v !== offline) { offline = v; emit('network', v); if (!v) flush(); } }

export async function api(method, path, body, key) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SLOW);
  let res, data;
  try {
    res = await fetch('/api' + path, {
      method, signal: stop.signal, credentials: 'same-origin',
      headers: { 'X-App': '1', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    data = await res.json();
  } catch (err) {
    // A reply we cannot read (a cut connection, or a network's own login page) counts as no connection.
    setOffline(true);
    throw new ApiError('No connection. Check your network and try again.', 0);
  } finally { clearTimeout(timer); }
  setOffline(false);
  if (!res.ok) {
    if (res.status === 401 && data.code === 'login') emit('login');
    throw new ApiError(data.error || 'Something went wrong.', res.status, data.code);
  }
  return data;
}

// ---- Saved copies: show the last known page at once, then refresh it. ----
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) {
    const s = JSON.stringify(v);
    for (let i = 0; i < 6; i++) {
      try { localStorage.setItem(k, s); return true; } catch { if (!dropOldest()) return false; }
    }
    return false;
  },
};
function cacheKeys() { return Object.keys(localStorage).filter((k) => k.startsWith('c:')); }
function dropOldest() {
  const old = cacheKeys().map((k) => [store.get(k)?.t ?? 0, k]).sort((a, b) => a[0] - b[0]).slice(0, 10);
  old.forEach(([, k]) => localStorage.removeItem(k));
  return old.length;
}
export const cached = (path) => store.get('c:' + path)?.d;
export const saveCache = (path, d) => store.set('c:' + path, { t: Date.now(), d });
export function clearPrivateData() {
  cacheKeys().forEach((k) => localStorage.removeItem(k));
  ['outbox', 'me'].forEach((k) => localStorage.removeItem(k));
  outbox = [];
}

export async function load(path) {
  try {
    const d = await api('GET', path);
    saveCache(path, d);
    return d;
  } catch (err) {
    if (err.status === 403 || err.status === 404) localStorage.removeItem('c:' + path); // we may no longer see this
    throw err;
  }
}

/** Data for a screen: { data, error, reload }. Data may be a saved copy while a fresh one loads. */
export function useData(path) {
  const [s, set] = useState({ path, data: cached(path), error: null });
  const current = useRef(path);
  current.current = path;
  const reload = useCallback(() => {
    if (!path) return Promise.resolve();
    return load(path).then(
      (data) => { if (current.current === path) set({ path, data, error: null }); },
      (error) => { if (current.current === path) set((p) => ({ path, data: error.status === 403 || error.status === 404 ? undefined : p.path === path ? p.data : cached(path), error })); });
  }, [path]);
  useEffect(() => {
    set((p) => (p.path === path ? p : { path, data: cached(path), error: null }));
    reload();
    return on((type, v) => { if (type === 'network' && !v) reload(); });
  }, [path]);
  const now = s.path === path ? s : { data: cached(path), error: null };
  return { data: now.data ?? undefined, error: now.error, reload, change: (fn) => set((p) => ({ ...p, data: fn(p.data) })) };
}

// ---- Outbox: things people send while the signal is gone go out by themselves later. ----
let outbox = store.get('outbox') || [];
let flushing = false;
const saveOutbox = () => { store.set('outbox', outbox); emit('outbox'); };
export const pending = (path) => outbox.filter((o) => !path || o.path === path);

/** Sends now if possible, otherwise as soon as the network is back. Safe to repeat: each item has its own key. */
export function sendLater(path, body, replace) {
  // A newer answer to the same question (such as Going / Not going) replaces one still waiting.
  if (replace) outbox = outbox.filter((o) => o.replace !== replace || o.busy);
  outbox.push({ key: newKey(), path, body, replace, at: Date.now() });
  saveOutbox();
  flush();
}
export function unsend(key) { outbox = outbox.filter((o) => o.key !== key); saveOutbox(); }

export async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    while (outbox.length) {
      const item = outbox[0];
      item.busy = true;
      try {
        const result = await api('POST', item.path, item.body, item.key);
        outbox = outbox.filter((o) => o.key !== item.key);
        emit('sent', { item, result });
      } catch (err) {
        item.busy = false;
        if (!err.status || err.status === 401 || err.status === 429 || err.status >= 500) break; // try again later
        outbox = outbox.filter((o) => o.key !== item.key);
        emit('refused', { item, message: err.message });
      }
      saveOutbox();
    }
  } finally { flushing = false; }
}
outbox.forEach((o) => { o.busy = false; });
setInterval(() => { if (outbox.length && !document.hidden) flush(); }, 20_000);
window.addEventListener('online', () => { if (outbox.length) flush(); else if (offline) api('GET', '/me').catch(() => {}); });
window.addEventListener('offline', () => setOffline(true));

/** File upload with progress; fetch cannot report how much has been sent. */
export function upload(path, blob, key, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api' + path);
    x.setRequestHeader('X-App', '1');
    x.setRequestHeader('Idempotency-Key', key);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    x.onerror = () => reject(new ApiError('The connection dropped. Try again.', 0));
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { /* handled below */ }
      if (x.status >= 200 && x.status < 300) resolve(d);
      else reject(new ApiError(d.error || 'The file could not be sent.', x.status));
    };
    x.send(blob);
  });
}

// ---- Settings kept on this phone ----
export const dataSaver = () => {
  const v = localStorage.getItem('saver');
  return v == null ? !!navigator.connection?.saveData : v === '1';
};
export const setDataSaver = (v) => localStorage.setItem('saver', v ? '1' : '0');
export const savedMe = () => store.get('me');
export const saveMe = (me) => store.set('me', me);
