import express from 'express';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.js';
import { createAccess } from './access.js';
import { createNotifier } from './notify.js';
import { sendReminders } from './calendar.js';
import { HttpError, createLimiter, sha256 } from './util.js';
import authRoutes, { loadSession } from './routes/auth.js';
import groupRoutes from './routes/groups.js';
import postRoutes from './routes/posts.js';
import eventRoutes from './routes/events.js';
import prayerRoutes from './routes/prayers.js';
import chatRoutes from './routes/chat.js';
import documentRoutes from './routes/documents.js';
import moderationRoutes from './routes/moderation.js';

const DIST = path.resolve(import.meta.dirname, '../dist');

export function createApp(config) {
  const db = openDb(config.dataDir);
  const filesDir = config.filesDir ?? path.join(config.dataDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  const limiter = createLimiter();
  const notify = createNotifier(db, { contact: config.contact, send: config.sendPush });
  const ctx = { db, config: { ...config, filesDir }, limiter, notify, access: createAccess(db) };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ?? false);

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer', // invite links carry a secret code
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (config.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.get('/healthz', (req, res) => { db.one('SELECT 1'); res.json({ ok: true }); });

  app.use(compression({ threshold: 512, filter: (req, res) => !req.path.endsWith('/stream') && compression.filter(req, res) }));

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-cache');
    // Browsers cannot send this header across sites without permission, which we never give. Stops CSRF.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('X-App') !== '1') throw new HttpError(403, 'Please open the app again.');
    // Mobile networks here share addresses between many phones, so per-address limits stay generous.
    limiter.hit(`ip:${req.ip}`, 1200, 60_000, 'Too many requests. Please wait a minute.');
    next();
  });
  api.use(express.json({ limit: '32kb' }));
  api.use((req, res, next) => { req.body ??= {}; next(); });
  api.use(loadSession(ctx));
  api.use(authRoutes(ctx));
  api.use((req, res, next) => {
    if (!req.user) throw new HttpError(401, 'Please log in.', 'login');
    next();
  });
  api.use(idempotent(ctx));
  for (const routes of [groupRoutes, postRoutes, eventRoutes, prayerRoutes, chatRoutes, documentRoutes, moderationRoutes]) api.use(routes(ctx));
  api.use(() => { throw new HttpError(404, 'Not found.'); });
  app.use('/api', api);

  // File names under /assets contain a content hash, so phones never download the same version twice.
  app.use('/assets', express.static(path.join(DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(DIST, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  app.get('/{*any}', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST, 'index.html'));
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let { status = err.statusCode, message, code } = err;
    if (!(err instanceof HttpError)) {
      if (status === 413) message = 'That is too large to send.';
      else if (status >= 400 && status < 500) message = 'That request was not valid.';
      else {
        status = 500;
        message = 'Something went wrong on our side. Please try again.';
        console.error(err);
      }
    }
    res.status(status).json({ error: message, code });
  });

  const housekeeping = () => {
    try {
      const now = Date.now();
      sendReminders(db, notify, now);
      db.run('DELETE FROM sessions WHERE expires_at < ?', now);
      db.run('DELETE FROM idempotency WHERE created_at < ?', now - 7 * 86_400_000);
      db.run('DELETE FROM notifications WHERE created_at < ?', now - 90 * 86_400_000);
    } catch (err) { console.error('housekeeping', err); }
  };
  const timer = config.jobs === false ? null : setInterval(housekeeping, 60_000);

  return { app, ctx, close() { clearInterval(timer); limiter.stop(); chatRoutes.closeAll(ctx); db.close(); } };
}

/**
 * On weak networks a request can succeed while its reply is lost, and the phone tries again.
 * The client sends one key per action, and a repeat gets the first answer instead of posting twice.
 */
function idempotent({ db }) {
  return (req, res, next) => {
    const raw = req.get('Idempotency-Key');
    if (!raw || req.method !== 'POST') return next();
    const key = sha256(`${req.path}\n${raw}`);
    const seen = db.one('SELECT * FROM idempotency WHERE user_id = ? AND key = ?', req.user.id, key);
    if (seen) return res.status(seen.status).type('json').send(seen.response);
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 400) db.run('INSERT OR IGNORE INTO idempotency VALUES (?,?,?,?,?)', req.user.id, key, res.statusCode, JSON.stringify(body), Date.now());
      return json(body);
    };
    next();
  };
}
