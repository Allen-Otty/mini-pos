import test from 'node:test';import assert from 'node:assert/strict';import {claim,fingerprint,validKey,complete,ledgerRequest} from '../payments/ledger-claims.js';
test('canonical fingerprints and key validation',()=>{assert.equal(fingerprint({a:1,b:2}),fingerprint({b:2,a:1}));assert.notEqual(fingerprint({a:1}),fingerprint({a:2}));assert.equal(validKey('short'),false);});
test('claim is tenant scoped and completion cannot overwrite',async()=>{const calls=[];const request=async(p,o)=>{calls.push([p,o]);return {state:'new'};};await claim('tenant-a','abcdefghijklmnop',{amount:20},request);await complete('tenant-a','abcdefghijklmnop',{success:true},request);assert.equal(JSON.parse(calls[0][1].body).p_business,'tenant-a');assert.match(calls[1][0],/response=is.null/);});

test('PostgREST minimal inserts can return 201 without a response body', async () => {
  const env = { SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'unit-test' };
  assert.equal(await ledgerRequest('payment_ledger', { method: 'POST' }, env,
    async () => new Response(null, { status: 201 })), null);
  assert.deepEqual(await ledgerRequest('rpc/claim_quoted_payment', {}, env,
    async () => Response.json({ state: 'new' })), { state: 'new' });
});

test('ledger errors retain the database code and omit provider detail', async () => {
  const env = { SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'unit-test' };
  await assert.rejects(ledgerRequest('rpc/claim_quoted_payment', {}, env, async () =>
    Response.json({ code: 'P0001', message: 'private database detail' }, { status: 400 })
  ), error => error.code === 'P0001' && error.message === 'Financial storage unavailable');
});
