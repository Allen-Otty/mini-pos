import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePaymentAmount, validateGatewayUpdate, gatewayAvailable } from '../payments/security-policy.js';
test('reject invalid, non-finite and fractional M-Pesa amounts', () => {
  for (const x of [null, true, [], {}, '', 'NaN', Infinity, NaN, -1, 0, 0.01, '1e4', 1000001, 1.001]) assert.equal(validatePaymentAmount(x, 'paystack'), false);
  assert.equal(validatePaymentAmount(10.5, 'mpesa'), false);
  assert.equal(validatePaymentAmount('10.50', 'paystack'), true);
  assert.equal(validatePaymentAmount(10, 'mpesa'), true);
});
test('gateway configuration only accepts boolean enabled', () => {
  for (const x of [null, [], {}, {enabled:'true'}, {enabled:true,is_production:false}, {shortcode:'123'}]) assert.equal(validateGatewayUpdate(x), false);
  assert.equal(validateGatewayUpdate({enabled:false}), true);
});
test('production cannot use simulated gateways or sandbox credentials', () => {
  const env = { NODE_ENV:'production', DOGO_ENABLE_PAYMENT_SIMULATOR:'1' };
  for (const gw of ['kcb','airtel','mpesa','paystack']) assert.equal(gatewayAvailable(gw,{enabled:true,is_production:false},env),false);
  assert.equal(gatewayAvailable('mpesa',{enabled:true,is_production:true},env),false);
  const mp = { ...env, MPESA_CONSUMER_KEY:'fixture', MPESA_CONSUMER_SECRET:'fixture', MPESA_PASSKEY:'fixture', MPESA_SHORTCODE:'174379' };
  assert.equal(gatewayAvailable('mpesa',{enabled:true,is_production:true},mp),false);
  assert.equal(gatewayAvailable('mpesa',{enabled:true,is_production:true},{...mp,MPESA_SHORTCODE:'123456',MPESA_CONSUMER_KEY:'mock-fixture'}),false);
  assert.equal(gatewayAvailable('mpesa',{enabled:true,is_production:true},{...mp,MPESA_SHORTCODE:'123456'}),true);
  assert.equal(gatewayAvailable('paystack',{enabled:true,is_production:true},{...env,PAYSTACK_SECRET_KEY:'sk_test_fixture'}),false);
  assert.equal(gatewayAvailable('paystack',{enabled:true,is_production:true},{...env,PAYSTACK_SECRET_KEY:'sk_live_fixture'}),true);
  assert.equal(gatewayAvailable('paystack',{enabled:false,is_production:true},{...env,PAYSTACK_SECRET_KEY:'sk_live_fixture'}),false);
});
