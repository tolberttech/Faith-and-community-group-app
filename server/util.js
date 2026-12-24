import crypto from 'node:crypto';
import { promisify } from 'node:util';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const bad = (m) => new HttpError(400, m);
export const forbidden = (m = 'You do not have permission to do that.') => new HttpError(403, m);
export const notFound = (m = 'We could not find that.') => new HttpError(404, m);

export function text(value, label, { min = 1, max = 200 } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw bad(`${label} is not valid.`);
  // Strip control characters (keep newline and tab) and invisible direction overrides used for spoofing.
  const v = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (v.length < min) throw bad(min <= 1 ? `${label} is needed.` : `${label} must have at least ${min} characters.`);
  if (v.length > max) throw bad(`${label} is too long. Keep it under ${max} characters.`);
  return v;
}

export function choice(value, allowed, label) {
  const ok = Array.isArray(allowed) ? allowed.includes(value) : typeof value === 'string' && Object.hasOwn(allowed, value);
  if (!ok) throw bad(`Choose a valid ${label}.`);
  return value;
}

export function int(value, label = 'Number') {
  const n = typeof value === 'number' ? value : /^\d{1,16}$/.test(String(value)) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw bad(`${label} is not valid.`);
  return n;
}

export const flag = (v) => (v === true || v === 1 || v === '1' ? 1 : 0);

/** Liberian numbers can be typed the local way (0770 123 456); others need a + and country code. */
export function normalizePhone(input) {
  let v = String(input ?? '').replace(/[\s().-]/g, '');
  if (v.startsWith('00')) v = '+' + v.slice(2);
  if (/^231\d{7,9}$/.test(v)) v = '+' + v;
  if (/^0\d{7,9}$/.test(v)) v = '+231' + v.slice(1);
  if (/^\d{8,9}$/.test(v)) v = '+231' + v;
  if (/^\+2310/.test(v)) v = '+231' + v.slice(5);
  if (/^\+231/.test(v) ? /^\+231\d{7,9}$/.test(v) : /^\+[1-9]\d{7,14}$/.test(v)) return v;
  throw bad('Check the phone number. Example: 0770 123 456');
}

const scrypt = promisify(crypto.scrypt);
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(secret.normalize('NFKC'), salt, 32, COST);
  return `${salt.toString('base64')}.${key.toString('base64')}`;
}
export async function checkSecret(secret, stored) {
  // Always do the work, so timing does not reveal whether an account exists.
  const [salt, key] = (stored ?? 'AAAAAAAAAAAAAAAAAAAAAA==.' + 'A'.repeat(43) + '=').split('.').map((x) => Buffer.from(x, 'base64'));
  const got = await scrypt(String(secret ?? '').slice(0, 200).normalize('NFKC'), salt, 32, COST);
  return crypto.timingSafeEqual(got, key) && stored != null;
}

export const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
export const token = () => crypto.randomBytes(32).toString('base64url');

/** Codes people read aloud or copy by hand: no 0/O/1/I/L. */
export function readableCode(length) {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => abc[crypto.randomInt(abc.length)]).join('');
}
export const cleanCode = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Fixed-window limiter, in memory: enough for the single-process deployment this app targets. */
export function createLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.until < t) hits.delete(k);
  }, 60_000);
  timer.unref();
  const hit = (key, max, ms, message = 'Too many tries. Please wait a while and try again.') => {
    const t = Date.now();
    let h = hits.get(key);
    if (!h || h.until < t) hits.set(key, (h = { n: 0, until: t + ms }));
    if (++h.n > max) throw new HttpError(429, message);
  };
  return { hit, clear: (key) => hits.delete(key), stop: () => clearInterval(timer) };
}

// Liberia is on GMT all year, so UTC is local time.
export const formatWhen = (ms) =>
  new Date(ms).toLocaleString('en-GB', { timeZone: 'Africa/Monrovia', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
