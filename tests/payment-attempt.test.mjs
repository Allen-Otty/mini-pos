import test from 'node:test';import assert from 'node:assert/strict';import {webcrypto} from 'node:crypto';import vm from 'node:vm';import fs from 'node:fs';
test('checkout keys survive retry and isolate tenants',async()=>{const ctx={TextEncoder,crypto:webcrypto};vm.runInNewContext(fs.readFileSync('assets/js/payment-attempt.js','utf8'),ctx);const m=new Map(),storage={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};const a=ctx.DogoPaymentAttempt;const key=await a.reserve(storage,'u:a',{amount:100,phone:'private'});assert.equal(await a.reserve(storage,'u:a',{amount:100,phone:'private'}),key);assert.notEqual(await a.reserve(storage,'u:b',{amount:100,phone:'private'}),key);await assert.rejects(a.reserve(storage,'u:a',{amount:200}));assert.ok(!JSON.stringify([...m]).includes('private'));a.clear(storage,'u:a');assert.notEqual(await a.reserve(storage,'u:a',{amount:100}),key);});

test('a rejection can release only its own attempt key', async () => {
  const ctx = { TextEncoder, crypto: webcrypto };
  vm.runInNewContext(fs.readFileSync('assets/js/payment-attempt.js', 'utf8'), ctx);
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const attempts = ctx.DogoPaymentAttempt;
  const key = await attempts.reserve(storage, 'cashier:business', { amount: 100 });
  attempts.clear(storage, 'cashier:business', 'another-attempt');
  assert.equal(attempts.pending(storage, 'cashier:business').key, key);
  attempts.clear(storage, 'cashier:business', key);
  assert.equal(attempts.pending(storage, 'cashier:business'), null);
  assert.notEqual(await attempts.reserve(storage, 'cashier:business', { amount: 200 }), key);
});
