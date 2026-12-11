import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { formatDarajaTimestamp, matchedMpesaCallback } from '../payments/mpesa.js';
import { darajaToken, decryptMpesaCredentials, saveMpesaSettings } from '../payments/mpesa-settings.js';
import { tenantConfig } from '../payments/tenant-config.js';

test('Daraja timestamp uses Nairobi time across the UTC date boundary', () => {
  assert.equal(formatDarajaTimestamp(new Date('2026-12-11T22:03:04Z')), '20261212010304');
});

test('callback authorization binds the payment and both provider references', () => {
  const secret = 's'.repeat(32);
  const payment = { id: 'payment-1', gateway: 'mpesa', checkout_request_id: 'checkout-1', merchant_request_id: 'merchant-1' };
  const callback = { CheckoutRequestID: 'checkout-1', MerchantRequestID: 'merchant-1' };
  const token = createHmac('sha256', secret).update('daraja-stk-callback:payment-1').digest('hex');
  assert.equal(matchedMpesaCallback(payment, callback, token, secret), true);
  assert.equal(matchedMpesaCallback(payment, { ...callback, CheckoutRequestID: 'other' }, token, secret), false);
  assert.equal(matchedMpesaCallback(payment, { ...callback, MerchantRequestID: 'other' }, token, secret), false);
  assert.equal(matchedMpesaCallback({ ...payment, id: 'payment-2' }, callback, token, secret), false);
  assert.equal(matchedMpesaCallback(payment, callback, 'a'.repeat(64), secret), false);
  assert.equal(matchedMpesaCallback(payment, callback, [token], secret), false);
});

test('tenant M-Pesa settings verify credentials and persist authenticated ciphertext', async () => {
  const env = { DOGO_MERCHANT_CONFIG_KEY: 'a1'.repeat(32) };
  const input = { action: 'save', shortcode: '123456', payment_type: 'paybill', is_production: true,
    consumer_key: 'tenant-consumer', consumer_secret: 'tenant-secret', passkey: 'tenant-passkey' };
  let stored;
  const settings = await saveMpesaSettings('tenant-a', input, {
    env,
    verify: config => assert.equal(config.consumer_secret, 'tenant-secret'),
    request: async (path, options) => {
      assert.equal(path, 'payment_gateway_settings');
      stored = JSON.parse(options.body);
    }
  });
  assert.deepEqual(settings, { shortcode: '123456', payment_type: 'paybill', is_production: true });
  assert.equal(stored.business_id, 'tenant-a');
  assert.equal(stored.enabled, true);
  assert.doesNotMatch(JSON.stringify(stored), /tenant-secret|tenant-passkey/);
  const request = async () => [stored];
  assert.equal((await tenantConfig('mpesa', 'tenant-a', request, env)).consumer_secret, 'tenant-secret');
  await assert.rejects(tenantConfig('mpesa', 'tenant-b', request, env));
  const [iv, tag, encrypted] = stored.settings.encrypted.split('.');
  const corrupt = (encrypted[0] === 'A' ? 'B' : 'A') + encrypted.slice(1);
  assert.throws(() => decryptMpesaCredentials('tenant-a', [iv, tag, corrupt].join('.'), env));
  await assert.rejects(saveMpesaSettings('tenant-a', { ...input, shortcode: '174379' }, { env }), /Invalid/);
  await assert.rejects(saveMpesaSettings('tenant-a', input, {
    env, verify: async () => { throw new Error('Safaricom rejected these credentials'); },
    request: async () => assert.fail('Rejected credentials must not be persisted')
  }), /rejected/);
});

test('Daraja credential verification uses the correct fixed provider and rejects provider failures', async () => {
  const config = { consumer_key: 'key', consumer_secret: 'secret', is_production: false };
  const token = await darajaToken(config, async (url, options) => {
    assert.equal(new URL(url).hostname, 'sandbox.safaricom.co.ke');
    assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('key:secret').toString('base64'));
    return Response.json({ access_token: 'provider-token' });
  });
  assert.equal(token, 'provider-token');
  await assert.rejects(darajaToken({ ...config, is_production: true }, async url => {
    assert.equal(new URL(url).hostname, 'api.safaricom.co.ke');
    return Response.json({ access_token: 'irrelevant' }, { status: 401 });
  }), /rejected/);
});
