import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUser } from './auth.js';
import { api } from './api.js';
import { startWorker, startCrawler, startLive } from './sync.js';
import { initPsn } from './psn.js';
import { run } from './db.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true); // atrás do Cloudflare Tunnel / NPM

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.get('/healthz', (_req, res) => res.send('ok'));
app.use('/api', express.json({ limit: '50kb' }), loadUser, api);
app.use(express.static(PUBLIC, {
  index: false,
  setHeaders: (res, file) => {
    if (/(sw\.js|\.html|\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=3600');
  },
}));
// SPA: qualquer rota fora de /api devolve o app
app.get(/^\/(?!api\/).*/, (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC, 'index.html'));
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => console.log(`ProClubs Hub ouvindo em :${PORT}`));
if (process.env.DISABLE_WORKER !== '1') { startWorker(); startCrawler(); startLive(); }
initPsn();
setInterval(() => run('DELETE FROM sessions WHERE expires_at < unixepoch()'), 6 * 3600e3).unref();
