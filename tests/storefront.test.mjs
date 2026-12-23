import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../worker.js';
import { proxyApi } from '../api-proxy.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const env = seen => ({ ASSETS: { fetch: async r => { seen.push(new URL(r.url).pathname); return new Response('ok', { headers: { 'content-type': 'text/plain' } }); } } });
const get = async (url) => { const seen = []; const res = await worker.fetch(new Request(url), env(seen)); return { res, seen }; };

test('merchant subdomains and /s/ paths serve the single storefront template', async () => {
  assert.deepEqual((await get('https://celpas.dogopos.co.ke/')).seen, ['/store']);
  assert.deepEqual((await get('https://dogopos.co.ke/s/celpas')).seen, ['/store']);
  assert.deepEqual((await get('https://celpas.dogopos.co.ke/assets/js/store.js')).seen, ['/assets/js/store.js']);
  assert.deepEqual((await get('https://dogopos.co.ke/sell.html')).seen, ['/sell.html']);
});
test('a merchant subdomain never serves signed-in pages', async () => {
  const { res, seen } = await get('https://celpas.dogopos.co.ke/dashboard.html?x=1');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://dogopos.co.ke/dashboard.html?x=1');
  assert.equal(seen.length, 0);
});
test('order history is reachable through the fixed proxy', async () => {
  let target;
  await proxyApi(new Request('https://dogopos.co.ke/api/marketplace/orders/mine', { headers: { authorization: 'Bearer t' } }),
    { API_PROXY_SECRET: 'x'.repeat(32) }, async u => { target = u; return Response.json({}); });
  assert.equal(target, 'https://dogo-pos-api.onrender.com/api/marketplace/orders/mine');
});
test('order history is scoped to the authenticated buyer', () => {
  const src = read('payments/marketplace-router.js');
  assert.match(src, /api\.get\('\/orders\/mine',requireBuyer/);
  assert.match(src, /buyer_id:'eq\.'\+req\.buyerId/);
});
test('storefront renders merchant text without HTML injection sinks', () => {
  assert.doesNotMatch(read('assets/js/store.js'), /innerHTML|insertAdjacentHTML|document\.write/);
});
test('order requests are bound to the buyer and merchant, and never move money', () => {
  const src = read('payments/marketplace-router.js');
  assert.match(src, /first\('marketplace_orders',\{id:'eq\.'\+order_id,buyer_id:'eq\.'\+req\.buyerId\}\)/);
  assert.match(src, /business_id:'eq\.'\+req\.admin\.business_id,status:'in\.\(open,accepted\)'/);
});
