import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(readFileSync(new URL('../assets/js/pos-extras.js', import.meta.url), 'utf8'), { window, document: {} });
const x = window.DogoPosExtras;
const oil = { unit: 'litre', price: 130, stock: 50 };
const plain = v => v && { ...v };

test('a typed amount is charged exactly', () => {
  for (const amount of [10, 12.5, 12.31]) {
    const line = x.fromAmount(oil, String(amount));
    assert.equal(line.amount, amount);
    const l = { p: oil, qty: line.qty, amount: line.amount, amountQty: line.qty };
    assert.equal(x.registerTotal(oil, line.qty, 'retail', 0, () => 0, x.exactAmount(l)), amount);
  }
  assert.deepEqual(plain(x.fromAmount(oil, '10')), { qty: 0.077, amount: 10 });
});

test('amount entry is refused where it cannot be exact or safe', () => {
  for (const value of ['0', '-1', '10.001', '1e3', '999999']) assert.equal(x.fromAmount(oil, value), null);
  assert.equal(x.fromAmount({ ...oil, unit: 'piece' }, '10'), null);
  assert.equal(x.fromAmount({ ...oil, price_breaks: [{ qty: 2, price: 200 }] }, '10'), null);
  assert.equal(x.exactAmount({ p: oil, qty: 1, amount: 10, amountQty: 0.077 }), null);
});

test('M-Pesa collects whole shillings, rounded up', () => {
  assert.equal(x.mpesaCharge(12.31), 13);
  assert.equal(x.mpesaCharge(12.5), 13);
  assert.equal(x.mpesaCharge(12), 12);
  assert.equal(x.mpesaCharge(0.1 + 0.2 + 11.7), 12);
});
