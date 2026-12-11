import test from 'node:test';import assert from 'node:assert/strict';import {tenantConfig} from '../payments/tenant-config.js';
test('merchant credentials never fall back across tenants',async()=>{const request=async()=>[{enabled:true,settings:{secret_key:'untrusted'}}];const env={DOGO_MERCHANT_CREDENTIALS:JSON.stringify({a:{paystack:{secret_key:'a-secret'}}})};assert.equal((await tenantConfig('paystack','a',request,env)).secret_key,'a-secret');await assert.rejects(tenantConfig('paystack','b',request,env));await assert.rejects(tenantConfig('paystack','a',async()=>[{enabled:false}],env));});

test('existing M-Pesa settings are read by tenant until an explicit override or disable', async () => {
  const config = { shortcode: '123456', consumer_key: 'test-key', consumer_secret: 'test-secret', passkey: 'test-passkey', is_production: true };
  const request = async path => {
    if (path.startsWith('payment_gateway_settings?')) {
      return path.includes('business_id=eq.disabled') ? [{ enabled: false }] : [];
    }
    assert.match(path, /^mpesa_settings[?]/);
    return path.includes('business_id=eq.active') ? [config] : [];
  };
  assert.equal((await tenantConfig('mpesa', 'active', request, {})).shortcode, '123456');
  await assert.rejects(tenantConfig('mpesa', 'foreign', request, {}), /disabled/);
  await assert.rejects(tenantConfig('mpesa', 'disabled', request, {}), /disabled/);
});
