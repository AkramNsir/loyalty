import './certs.js';
import express from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import cron from 'node-cron';
import { q, getCard } from './db.js';
import * as apple from './apple.js';
import * as google from './google.js';
const app = express();
app.set('trust proxy', 1);
app.use(express.json(), express.static('public'));
app.use('/apple', apple.router);
app.use(['/api/join', '/api/businesses', '/api/stats', '/api/stamp'],
  rateLimit({ windowMs: 15 * 60000, limit: 300 }));
const hasApple = fs.existsSync('certs/cert.pem');
const staff = async req => (await q('SELECT * FROM businesses WHERE api_key_hash=$1',
  [hash(req.get('x-api-key') || '')]))[0];
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
// Refresh both wallets; a wallet failure never cancels a saved stamp
const sync = async (c, message) => (await Promise.allSettled(
  [apple.push(c.id), google.update(c), message && google.notify(c)]))
  .forEach(r => r.status === 'rejected' && console.error(r.reason.message));

// You (platform owner) register a business and receive its staff key
app.post('/api/businesses', async (req, res) => {
  if (req.get('x-admin-key') !== process.env.ADMIN_KEY) return res.sendStatus(401);
  const { name, required, reward, lat, lng, inactiveDays } = req.body;
  const apiKey = crypto.randomBytes(24).toString('hex');
  const [b] = await q(`INSERT INTO businesses(name,api_key_hash,required,reward,lat,lng,inactive_days)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [name, hash(apiKey), required, reward, lat, lng, inactiveDays || 30]);
  await google.createClass(b).catch(e => console.error('Google class:', e.message));
  res.json({ apiKey, joinUrl: `${process.env.BASE_URL}/join.html?b=${b.id}` });
});

app.post('/api/join/:business', async (req, res) => {
  const { name, phone, consent } = req.body;
  if (!name || !phone) return res.status(400).json({ error: 'Name and phone are required' });
  const [c] = await q(`INSERT INTO cards(business_id,name,phone,consent) VALUES($1,$2,$3,$4)
    ON CONFLICT DO NOTHING RETURNING id`, [req.params.business, name, phone, !!consent]);
  if (!c) return res.status(409).json({ error: 'This number already has a card. Ask the staff.' });
  const link = google.enabled && await google.saveLink(await getCard(c.id))
    .catch(e => console.error('Google link:', e.message));
  res.json({ web: `/card.html?id=${c.id}`, google: link || null,
    apple: hasApple ? `/cards/${c.id}/apple.pkpass` : null });
});
app.get('/api/shop/:id', async (req, res) => {
  const [b] = await q('SELECT name FROM businesses WHERE id=$1', [req.params.id]);
  b ? res.json(b) : res.sendStatus(404);
});
app.get('/', (req, res) => res.redirect('/owner.html'));
app.get('/api/card/:id', async (req, res) => {
  const c = await getCard(req.params.id);
  const google_ = c && google.enabled ? await google.saveLink(c).catch(() => null) : null;
  c ? res.json({ google: google_, apple: hasApple ? `/cards/${c.id}/apple.pkpass` : null, shop: c.shop, name: c.name, stamps: c.stamps, required: c.required, reward: c.reward })
    : res.sendStatus(404);
});
app.get('/api/stats', async (req, res) => {
  const b = await staff(req);
  if (!b) return res.status(401).json({ error: 'Wrong staff key' });
  const [totals] = await q(`SELECT count(*)::int AS customers,
    count(*) FILTER (WHERE last_visit < now() - make_interval(days => $2))::int AS inactive
    FROM cards WHERE business_id=$1`, [b.id, b.inactive_days]);
  const history = await q(`SELECT c.name, v.redeemed, v.at FROM visits v JOIN cards c ON c.id=v.card_id
    WHERE c.business_id=$1 ORDER BY v.at DESC LIMIT 50`, [b.id]);
  res.json({ ...totals, joinUrl: `${process.env.BASE_URL}/join.html?b=${b.id}`, history });
});
app.get('/cards/:id/apple.pkpass', async (req, res) => {
  const c = await getCard(req.params.id);
  c ? await apple.sendPass(res, c) : res.sendStatus(404);
});

// Staff scans the customer's card. Atomic, with a 60 minute double-scan guard
app.post('/api/stamp', async (req, res) => {
  const b = await staff(req);
  if (!b) return res.status(401).json({ error: 'Wrong staff key' });
  const [done] = await q(`WITH u AS (
      UPDATE cards c SET stamps = CASE WHEN c.stamps >= b.required THEN 0 ELSE c.stamps+1 END,
        last_visit=now(), updated_at=now(), message='Thanks for your visit!'
      FROM businesses b WHERE c.id=$1 AND b.id=$2 AND c.business_id=b.id
        AND (c.last_visit IS NULL OR c.last_visit < now() - interval '60 minutes')
      RETURNING c.id, c.stamps)
    INSERT INTO visits(card_id,redeemed) SELECT id, stamps=0 FROM u RETURNING redeemed`,
    [req.body.cardId, b.id]);
  if (!done) return res.status(409).json({ error: 'Unknown card, or already stamped this hour' });
  const c = await getCard(req.body.cardId);
  await sync(c);
  res.json({ name: c.name, stamps: c.stamps, required: c.required, redeemed: done.redeemed });
});

// Daily at 11:00: one "we miss you" per absence, only with consent
cron.schedule('0 11 * * *', async () => {
  const rows = await q(`UPDATE cards c SET reminded_at=now(), updated_at=now(),
      message='We miss you, ' || c.name || '! Come and see us at ' || b.name || '.'
    FROM businesses b WHERE b.id=c.business_id AND c.consent
      AND c.last_visit < now() - make_interval(days => b.inactive_days)
      AND (c.reminded_at IS NULL OR c.reminded_at < c.last_visit) RETURNING c.id`);
  for (const r of rows) await sync(await getCard(r.id), true);
}, { timezone: 'Africa/Tunis' });
app.listen(process.env.PORT || 3000);
