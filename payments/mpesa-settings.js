import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ledgerRequest } from './ledger-claims.js';

function encryptionKey(env) {
  const value = env.DOGO_MERCHANT_CONFIG_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error('M-Pesa credential storage is unavailable');
  return Buffer.from(value, 'hex');
}

const associatedData = business => Buffer.from('dogopos:mpesa:' + business);

export function encryptMpesaCredentials(business, config, env = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv);
  cipher.setAAD(associatedData(business));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(config)), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString('base64url')).join('.');
}

export function decryptMpesaCredentials(business, value, env = process.env) {
  const [iv, tag, encrypted] = value.split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), iv);
  decipher.setAAD(associatedData(business));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
}

export function publicMpesaSettings(config) {
  return { shortcode: config.shortcode, payment_type: config.payment_type || 'till', is_production: config.is_production === true };
}

export async function darajaToken(config, send = fetch) {
  const origin = config.is_production ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
  const auth = Buffer.from(config.consumer_key + ':' + config.consumer_secret).toString('base64');
  const response = await send(origin + '/oauth/v1/generate?grant_type=client_credentials', {
    headers: { Authorization: 'Basic ' + auth }, signal: AbortSignal.timeout(10000)
  });
  const data = await response.json();
  if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) {
    throw new Error('Safaricom rejected these credentials');
  }
  return data.access_token;
}

export async function saveMpesaSettings(business, body, { request = ledgerRequest, verify = darajaToken, env = process.env } = {}) {
  if (!business) throw new Error('Missing merchant scope');
  if (body.action === 'remove') {
    await request('payment_gateway_settings', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ business_id: business, gateway: 'mpesa', enabled: false })
    });
    return null;
  }
  const { shortcode, payment_type, is_production, consumer_key, consumer_secret, passkey } = body;
  if (!/^[0-9]{5,10}$/.test(shortcode || '') || !['till', 'paybill'].includes(payment_type) ||
      typeof is_production !== 'boolean' || (is_production && shortcode === '174379') ||
      [consumer_key, consumer_secret, passkey].some(value => typeof value !== 'string' || !value.trim() || value.length > 512)) {
    throw new Error('Invalid M-Pesa settings');
  }
  const config = { shortcode, payment_type, is_production, consumer_key, consumer_secret, passkey };
  const encrypted = encryptMpesaCredentials(business, config, env);
  await verify(config);
  await request('payment_gateway_settings', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ business_id: business, gateway: 'mpesa', enabled: true, settings: { encrypted } })
  });
  return publicMpesaSettings(config);
}
