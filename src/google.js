import fs from 'node:fs';
import jwt from 'jsonwebtoken';
import { GoogleAuth } from 'google-auth-library';
export const enabled = fs.existsSync('certs/google.json');
const key = enabled ? JSON.parse(fs.readFileSync('certs/google.json')) : null;
const auth = enabled && new GoogleAuth({ credentials: key, scopes: ['https://www.googleapis.com/auth/wallet_object.issuer'] });
const api = async (method, path, data) => enabled && (await auth.getClient()).request(
  { method, url: `https://walletobjects.googleapis.com/walletobjects/v1/${path}`, data });
const id = x => `${process.env.GOOGLE_ISSUER_ID}.${x}`;
const points = c => ({ label: 'Stamps', balance: { string: `${c.stamps}/${c.required}` } });

// One "class" per business: its branding and location
export const createClass = b => api('POST', 'loyaltyClass', {
  id: id(b.id), issuerName: b.name, programName: `${b.name} rewards`, reviewStatus: 'UNDER_REVIEW',
  programLogo: { sourceUri: { uri: process.env.LOGO_URL } },
  merchantLocations: b.lat == null ? [] : [{ latitude: b.lat, longitude: b.lng }] });

// One "object" per customer. The signed link adds it to their wallet
export async function saveLink(c) {
  const object = { id: id(c.id), classId: id(c.business_id), state: 'ACTIVE',
    accountName: c.name, accountId: c.id, loyaltyPoints: points(c),
    barcode: { type: 'QR_CODE', value: c.id } };
  await api('POST', 'loyaltyObject', object).catch(e => { if (e.response?.status !== 409) throw e; });
  const token = jwt.sign({ iss: key.client_email, aud: 'google', typ: 'savetowallet',
    payload: { loyaltyObjects: [{ id: object.id }] } }, key.private_key, { algorithm: 'RS256' });
  return `https://pay.google.com/gp/v/save/${token}`;
}
export const update = c => api('PATCH', `loyaltyObject/${id(c.id)}`, { loyaltyPoints: points(c) });
export const notify = c => api('POST', `loyaltyObject/${id(c.id)}/addMessage`,
  { message: { header: c.shop, body: c.message, messageType: 'TEXT_AND_NOTIFY' } });
