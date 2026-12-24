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
