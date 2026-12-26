import express from 'express';
import crypto from 'node:crypto';
import { q, getCard } from './db.js';
import * as apple from './apple.js';
import * as google from './google.js';
export const router = express.Router();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (p, salt) => crypto.scryptSync(p, salt, 32).toString('hex');
const sign = async s => crypto.createHmac('sha256', (await q("SELECT v FROM settings WHERE k='secret'"))[0].v).update(s).digest('hex');
const login = async (res, id) => {
  const data = `${id}.${Date.now() + 30 * 864e5}`;
  res.cookie('sid', `${data}.${await sign(data)}`, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 864e5,
    secure: (process.env.BASE_URL || '').startsWith('https') }).json({ ok: true });
};
router.post('/signup', async (req, res) => {
  const { shop, email, password, required, reward } = req.body;
  if (!shop || !email || !reward || !(required > 0) || String(password).length < 8)
    return res.status(400).json({ error: 'Fill every field. Password: 8 characters or more.' });
  const salt = crypto.randomBytes(16).toString('hex');
  const [b] = await q(`INSERT INTO businesses(name,email,password,required,reward,api_key_hash)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(email) DO NOTHING RETURNING *`,
    [shop, email.trim().toLowerCase(), `${salt}:${scrypt(password, salt)}`, required, reward, sha(crypto.randomUUID())]);
  if (!b) return res.status(409).json({ error: 'This email already has an account.' });
  await google.createClass(b).catch(e => console.error(e.message));
  await login(res, b.id);
});
router.post('/login', async (req, res) => {
  const [b] = await q('SELECT id,password FROM businesses WHERE email=$1', [String(req.body.email).trim().toLowerCase()]);
  const [salt, h] = b?.password.split(':') ?? [];
  if (!b || scrypt(String(req.body.password), salt) !== h) return res.status(401).json({ error: 'Wrong email or password.' });
  await login(res, b.id);
});
router.post('/logout', (req, res) => res.clearCookie('sid').json({ ok: true }));

router.use(async (req, res, next) => {
  const [id, exp, mac] = (/(?:^|; )sid=([^;]+)/.exec(req.headers.cookie || '')?.[1] || '').split('.');
  if (!mac || Number(exp) < Date.now() || mac !== await sign(`${id}.${exp}`)) return res.sendStatus(401);
  [req.b] = await q('SELECT * FROM businesses WHERE id=$1', [id]);
  req.b ? next() : res.sendStatus(401);
});
router.get('/data', async (req, res) => {
  const b = req.b;
  const clients = await q(`SELECT c.name, c.phone, c.stamps, c.consent, c.last_visit, c.created_at,
      count(v.id)::int AS visits, count(v.id) FILTER (WHERE v.redeemed)::int AS rewards,
      COALESCE(c.last_visit,c.created_at) < now() - make_interval(days => $2) AS risk
    FROM cards c LEFT JOIN visits v ON v.card_id=c.id WHERE c.business_id=$1
    GROUP BY c.id ORDER BY c.created_at DESC`, [b.id, b.inactive_days]);
  const days = await q(`SELECT to_char(d,'DD/MM') AS day, count(v.id)::int AS n
    FROM generate_series(current_date-13, current_date, '1 day') d
    LEFT JOIN (visits v JOIN cards c ON c.id=v.card_id AND c.business_id=$1) ON v.at::date=d::date
    GROUP BY d ORDER BY d`, [b.id]);
  res.json({ shop: b.name, required: b.required, reward: b.reward, inactiveDays: b.inactive_days,
    joinUrl: `${process.env.BASE_URL}/join.html?b=${b.id}`, clients, days });
});
router.post('/settings', async (req, res) => {
  const { required, reward, inactiveDays } = req.body;
  if (!(required > 0 && inactiveDays > 0 && reward)) return res.sendStatus(400);
  await q('UPDATE businesses SET required=$2,reward=$3,inactive_days=$4 WHERE id=$1', [req.b.id, required, reward, inactiveDays]);
  res.json({ ok: true });
});
// A new staff link replaces the old one, so a lost phone can be cut off
router.post('/staff-link', async (req, res) => {
  const key = crypto.randomBytes(24).toString('hex');
  await q('UPDATE businesses SET api_key_hash=$2 WHERE id=$1', [req.b.id, sha(key)]);
  res.json({ url: `${process.env.BASE_URL}/staff.html#${key}` });
});
router.post('/message', async (req, res) => {
  const text = String(req.body.text || '').slice(0, 200);
  if (!text) return res.sendStatus(400);
  const rows = await q(`UPDATE cards SET message=$3, updated_at=now() WHERE business_id=$1 AND consent
    AND COALESCE(last_visit,created_at) < now() - make_interval(days => $2) RETURNING id`,
    [req.b.id, req.b.inactive_days, text]);
  for (const r of rows) await Promise.allSettled([apple.push(r.id), google.notify(await getCard(r.id))]);
  res.json({ count: rows.length });
});
