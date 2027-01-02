import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const env = { window: {} };
vm.runInNewContext(fs.readFileSync(new URL('../assets/js/pos-extras.js', import.meta.url), 'utf8'), env);
const products = [{ name: 'Sugar 1kg', code: '616001' }, { name: 'Salt', code: '616002' }];
test('price check matches name or barcode and never lists everything for an empty query', () => {
  const { matches } = env.window.DogoPosExtras;
  assert.equal(matches(products, 'sug')[0].name, 'Sugar 1kg');
  assert.equal(matches(products, '616002')[0].name, 'Salt');
  assert.equal(matches(products, '  ').length, 0);
});
test('the register loads the helpers and caches them for offline use', () => {
  const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.match(read('sell.html'), /assets\/js\/pos-extras\.js/);
  assert.match(read('service-worker.js'), /pos-extras\.js/);
});

test('measured quantities respect precision, stock, maximum and serial constraints', () => {
  const { quantity, measured, byCode } = env.window.DogoPosExtras;
  const p = { unit: 'kg', stock: 1.25, barcode: '0123456789012', code: 'SKU' };
  assert.equal(measured(p), true);
  const { amountQuantity } = env.window.DogoPosExtras;
  const rice = {...p,price:333};
  assert.equal(amountQuantity(rice, '100'), 0.3);
  assert.equal(amountQuantity({...rice,price:400}, '1.00'), 0.003);
  assert.equal(quantity({...rice,track_lots:true}, '0.125'), 0.125);
  for (const extra of [{track_lots:true},{track_serials:true},{price_breaks:[{}]},{portion_size:2}])
    assert.equal(amountQuantity({...rice,...extra}, '100'), null);
  for (const v of ['0.33', '1.003', '500', '-1', '1e2']) assert.equal(amountQuantity(rice, v), null);
  assert.equal(quantity(p, '0.125'), 0.125);
  assert.equal(quantity(p, 1.25), 1.25);
  for (const v of [0, -1, '0.0001', 1.251, Infinity, '1e-1']) assert.equal(quantity(p, v), null);
  assert.equal(quantity({ ...p, track_serials: true }, 0.5), null);
  assert.equal(quantity({ unit: 'piece', stock: 0.5 }, 1), null);
  assert.equal(quantity({ unit: 'kg', stock: 30000 }, 20001), null);
  assert.equal(byCode([p], '123456789012'), p);
  assert.equal(byCode([p], p.barcode), p);
  assert.equal(env.window.DogoPosExtras.matches([p], p.barcode)[0], p);
});

test('register pricing applies wholesale or existing bundles, then discount; split tender balances exactly', () => {
  const { registerTotal, splitTender } = env.window.DogoPosExtras;
  const p = { price: 100, wholesale_price: 80 };
  const bundle = (q, amount) => q * amount;
  assert.equal(registerTotal(p, 2, 'wholesale', 10, bundle), 144);
  assert.equal(registerTotal(p, 2, 'retail', 10, bundle), 180);
  assert.equal(registerTotal({price:100}, 2, 'wholesale', 0, bundle), 200);
  assert.equal(splitTender(160, 60)[1].amount, 100);
  assert.equal(splitTender(160, 160), null);
  assert.equal(splitTender(160, 0.001), null);
});

test('flags packets sold by weight or volume, not loose goods', () => {
  const { looksPackaged } = env.window.DogoPosExtras;
  for (const [name, unit] of [['Biscuits 109g', 'g'], ['Cooking Oil 1L', 'litre'], ['Flour 2 kg', 'kg'], ['Juice 500ml', 'ml']]) assert.equal(looksPackaged({ name, unit }), true, name);
  for (const [name, unit] of [['Sugar', 'kg'], ['Biscuits 109g', 'piece'], ['Cable 2m', 'metre'], ['Omo 2 lots', 'g']]) assert.equal(looksPackaged({ name, unit }), false, name);
  assert.equal(looksPackaged({ name: 'Biscuits 109g', unit: 'g', archived: true }), false);
});
