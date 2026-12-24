import { createApp } from './app.js';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
const env = process.env;
const production = env.NODE_ENV === 'production';
const proxy = env.TRUST_PROXY;

const { app, close } = createApp({
  dataDir: env.DATA_DIR || './data',
  secure: env.INSECURE_COOKIES === '1' ? false : production,
  trustProxy: proxy ? (/^\d+$/.test(proxy) ? Number(proxy) : proxy) : false,
  contact: env.CONTACT || 'mailto:admin@example.org',
});
const port = Number(env.PORT) || 3000;
const server = app.listen(port, (err) => {
  if (err) { console.error(err); process.exit(1); }
  console.log(`Listening on http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close();
    close();
    server.closeAllConnections();
    process.exit(0);
  });
}
