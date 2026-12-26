import fs from 'node:fs';
import http2 from 'node:http2';
import express from 'express';
import { PKPass } from 'passkit-generator';
import { q, getCard } from './db.js';
const env = process.env, read = f => fs.readFileSync(f);
const certs = () => ({ wwdr: read('certs/wwdr.pem'), signerCert: read('certs/cert.pem'),
  signerKey: read('certs/key.pem'), signerKeyPassphrase: env.APPLE_KEY_PASSPHRASE || undefined });

export function buildPass(c) {
  const images = Object.fromEntries(['icon.png','icon@2x.png','logo.png'].map(f => [f, read(`assets/${f}`)]));
  const pass = new PKPass(images, certs(), {
    formatVersion: 1, passTypeIdentifier: env.APPLE_PASS_TYPE_ID, teamIdentifier: env.APPLE_TEAM_ID,
    organizationName: c.shop, description: `${c.shop} loyalty card`, logoText: c.shop,
    serialNumber: c.id, authenticationToken: c.auth_token, webServiceURL: `${env.BASE_URL}/apple` });
  pass.type = 'storeCard';
  pass.primaryFields.push({ key: 'stamps', label: 'STAMPS', value: `${c.stamps} / ${c.required}` });
  pass.secondaryFields.push({ key: 'reward', label: 'REWARD',
    value: c.stamps >= c.required ? `Your next one is free: ${c.reward}` : c.reward });
  // A changed value with changeMessage shows a lock-screen notification
  pass.backFields.push({ key: 'news', label: 'Message', value: c.message, changeMessage: '%@' });
  pass.setBarcodes(c.id);
  if (c.lat != null) pass.setLocations({ latitude: c.lat, longitude: c.lng,
    relevantText: `Hey ${c.name}, how are you? ${c.shop} is right here.` });
  return pass.getAsBuffer();
}

// Empty APNs push: the iPhone then calls our web service for the new pass
export async function push(cardId) {
  const rows = await q('SELECT push_token FROM devices WHERE card_id=$1', [cardId]);
  if (!rows.length) return;
  const { signerCert: cert, signerKey: key, signerKeyPassphrase: passphrase } = certs();
  const client = http2.connect('https://api.push.apple.com', { cert, key, passphrase });
  client.on('error', console.error);
  await Promise.all(rows.map(r => new Promise(done => {
    const req = client.request({ ':method': 'POST', ':path': `/3/device/${r.push_token}`,
      'apns-topic': env.APPLE_PASS_TYPE_ID });
    req.on('response', h => h[':status'] !== 200 && console.error('APNs', h[':status']));
    req.on('close', done); req.on('error', console.error); req.resume(); req.end('{}');
  })));
  client.close();
}

export const sendPass = async (res, c) => res.type('application/vnd.apple.pkpass')
  .set('Last-Modified', c.updated_at.toUTCString()).send(await buildPass(c));

// Endpoints Apple Wallet itself calls
export const router = express.Router();
const authed = async (req, res, next) => {
  const c = await getCard(req.params.serial);
  if (!c || req.get('authorization') !== `ApplePass ${c.auth_token}`) return res.sendStatus(401);
  req.card = c; next();
};
const reg = '/v1/devices/:device/registrations/:type/:serial';
router.post(reg, authed, async (req, res) => {
  await q(`INSERT INTO devices VALUES($1,$2,$3) ON CONFLICT(device_id,card_id) DO UPDATE SET push_token=$3`,
    [req.params.device, req.card.id, req.body.pushToken]);
  res.sendStatus(201);
});
router.delete(reg, authed, async (req, res) => {
  await q('DELETE FROM devices WHERE device_id=$1 AND card_id=$2', [req.params.device, req.card.id]);
  res.sendStatus(200);
});
router.get('/v1/devices/:device/registrations/:type', async (req, res) => {
  const rows = await q(`SELECT c.id, c.updated_at FROM devices d JOIN cards c ON c.id=d.card_id
    WHERE d.device_id=$1 AND c.updated_at > $2`,
    [req.params.device, new Date(Number(req.query.passesUpdatedSince) || 0)]);
  if (!rows.length) return res.sendStatus(204);
  res.json({ serialNumbers: rows.map(r => r.id),
    lastUpdated: String(Math.max(...rows.map(r => r.updated_at.getTime()))) });
});
router.get('/v1/passes/:type/:serial', authed, (req, res) => sendPass(res, req.card));
