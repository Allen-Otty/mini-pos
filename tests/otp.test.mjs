import test from 'node:test';
import assert from 'node:assert/strict';
import { createOtpService } from '../otp/service.js';
import { createWhatsAppOtpDelivery } from '../otp/whatsapp.js';

const owner = { tenantId: '00000000-0000-0000-0000-000000000001', phone: '+254712345678', purpose: 'internal-check' };
const pepper = 'a1'.repeat(32);
const expiresAt = '2026-12-12T16:00:00.000Z';

test('OTP delivery is independent of the store and only a scoped digest is persisted', async () => {
  let message, persisted;
  const delivery = { send: async input => { message = input; } };
  const request = async (path, options) => {
    const payload = JSON.parse(options.body);
    if (path.endsWith('/issue_internal_otp')) { persisted = payload; return expiresAt; }
    assert.equal(path, 'rpc/consume_internal_otp');
    return JSON.stringify(payload) === JSON.stringify(persisted);
  };
  const service = createOtpService({ delivery, request, pepper });
  const issued = await service.issue(owner);
  assert.equal(issued.status, 'sent');
  assert.match(message.code, /^\d{6}$/);
  assert.equal(message.to, '254712345678');
  assert.deepEqual(Object.keys(persisted).sort(), ['p_digest','p_id','p_purpose','p_recipient','p_tenant']);
  assert.match(persisted.p_digest, /^[0-9a-f]{64}$/);
  assert.match(persisted.p_recipient, /^[0-9a-f]{64}$/);
  assert.equal(Object.values(persisted).includes(message.code), false);
  assert.equal(Object.values(persisted).includes(message.to), false);
  assert.equal(await service.verify({ ...owner, phone: '0712345678', challengeId: issued.challengeId, code: message.code }), true);
  assert.equal(await service.verify({ ...owner, purpose: 'different', challengeId: issued.challengeId, code: message.code }), false);
});

test('a rejected delivery invalidates the challenge and throttled requests never send', async () => {
  let sent = 0;
  const endpoints = [];
  let result = expiresAt;
  const service = createOtpService({ pepper,
    request: async path => { endpoints.push(path); return result; },
    delivery: { send: async () => { sent++; throw new Error('provider timeout'); } }
  });
  assert.deepEqual(await service.issue(owner), { status: 'delivery_failed' });
  assert.deepEqual(endpoints, ['rpc/issue_internal_otp', 'rpc/cancel_internal_otp']);
  result = null;
  assert.deepEqual(await service.issue(owner), { status: 'rate_limited' });
  assert.equal(sent, 1);
});

test('WhatsApp uses the configured business sender and approved authentication template', async () => {
  const provider = createWhatsAppOtpDelivery({
    phoneNumberId: '1234567890', accessToken: 'fake-for-test', graphVersion: 'v25.0', templateName: 'dogo_otp',
    send: async (url, options) => {
      assert.equal(url, 'https://graph.facebook.com/v25.0/1234567890/messages');
      assert.equal(options.redirect, 'error');
      const message = JSON.parse(options.body);
      assert.equal(message.to, '254712345678');
      assert.equal(message.template.name, 'dogo_otp');
      assert.equal(message.template.components[0].parameters[0].text, '012345');
      assert.equal(message.template.components[1].parameters[0].text, '012345');
      return Response.json({ messages: [{ id: 'test-message' }] });
    }
  });
  await provider.send({ to: '254712345678', code: '012345' });
});
