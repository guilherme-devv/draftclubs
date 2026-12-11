// Notificações push do PWA (Web Push / VAPID). Chaves geradas no 1º boot e guardadas no volume.
import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';
import { DATA_DIR, all, run } from './db.js';

const FILE = path.resolve(DATA_DIR, 'vapid.json');
let keys;
if (fs.existsSync(FILE)) keys = JSON.parse(fs.readFileSync(FILE, 'utf8'));
else { keys = webpush.generateVAPIDKeys(); fs.writeFileSync(FILE, JSON.stringify(keys), { mode: 0o600 }); }
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@proclubshub.invalid', keys.publicKey, keys.privateKey);

export const vapidPublicKey = keys.publicKey;

export async function sendToUsers(userIds, payload) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return 0;
  const subs = all(`SELECT * FROM push_subscriptions WHERE user_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) run('DELETE FROM push_subscriptions WHERE id=?', s.id); // inscrição morta
    }
  }));
  return sent;
}
