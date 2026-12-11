import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { confirmAndProcessMpesaCallback, formatDarajaTimestamp, matchedMpesaCallback, queryDarajaStkStatus } from '../payments/mpesa.js';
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

test('durable callbacks survive early delivery, check the amount, and cannot advance a paid record twice', async t => {
  const id = '00000000-0000-0000-0000-000000000099';
  const env = {
    NODE_ENV: 'production', API_PROXY_SECRET: 's'.repeat(32), SUPABASE_URL: 'https://ledger.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
    DOGO_MERCHANT_CREDENTIALS: JSON.stringify({ tenant: { mpesa: {
      consumer_key: 'consumer', consumer_secret: 'secret', passkey: 'passkey', shortcode: '123456'
    } } })
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let record = {
    id, gateway: 'mpesa', status: 'pending', amount: 100, metadata: { business_id: 'tenant', callback_proof_required: true }
  };
  let checks = 0;
  let successes = 0;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'api.safaricom.co.ke') {
      if (url.pathname.startsWith('/oauth/')) return Response.json({ access_token: 'provider-token' });
      checks++;
      assert.equal(JSON.parse(options.body).CheckoutRequestID, 'checkout');
      return Response.json({ ResultCode: '0', CheckoutRequestID: 'checkout', MerchantRequestID: 'merchant' });
    }
    assert.equal(url.hostname, 'ledger.example.test');
    if (url.pathname.endsWith('/payment_ledger')) return Response.json([{ details: record }]);
    if (url.pathname.endsWith('/payment_gateway_settings')) return Response.json([{ enabled: true, settings: {} }]);
    assert.ok(url.pathname.endsWith('/rpc/update_payment_record'));
    const { p_patch: patch } = JSON.parse(options.body);
    if (patch.status === 'success') successes++;
    record = { ...record, ...patch };
    return Response.json(record);
  });
  const proof = createHmac('sha256', env.API_PROXY_SECRET).update('daraja-stk-callback:' + id).digest('hex');
  const payload = amount => ({ Body: { stkCallback: {
    CheckoutRequestID: 'checkout', MerchantRequestID: 'merchant', ResultCode: 0,
    CallbackMetadata: { Item: [{ Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: 'ABCDE12345' }] }
  } } });
  assert.equal((await confirmAndProcessMpesaCallback(payload(100), {}, { payment: id, proof: '0'.repeat(64) })).statusCode, 403);
  assert.equal((await confirmAndProcessMpesaCallback(payload(99), {}, { payment: id, proof })).verified, false);
  assert.equal(checks, 0);
  record = { ...record, provider_acknowledged: true, checkout_request_id: 'checkout', merchant_request_id: 'merchant' };
  assert.equal((await queryDarajaStkStatus(id)).status, 'pending');
  assert.equal(checks, 1);
  assert.equal(successes, 0);
  assert.equal((await confirmAndProcessMpesaCallback(payload(100), {}, { payment: id, proof })).verified, true);
  assert.equal((await confirmAndProcessMpesaCallback(payload(100), {}, { payment: id, proof })).response.ResultDesc, 'Already processed');
  assert.equal(record.receipt_reference, 'ABCDE12345');
  assert.equal(successes, 1);
});
