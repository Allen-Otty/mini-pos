import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

const source = fs.readFileSync(new URL('../assets/js/market-ux.js', import.meta.url), 'utf8');
function load({ config = null, navigator = {} } = {}) {
  const store = new Map(), sent = [], timers = [];
  const env = {
    window: {}, navigator, crypto: { randomUUID }, addEventListener() {}, setTimeout: f => timers.push(f),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    fetch: async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: true, json: async () => url.endsWith('config') ? config : 1 }; }
  };
  vm.runInNewContext(source, env);
  return { ux: env.window.marketUx, sent, run: () => timers.splice(0).forEach(f => f()) };
}
test('category defaults pick a layout only when most products agree', () => {
  const { ux } = load();
  assert.equal(ux.layout(['Fashion', 'Shoes', 'Cleaning']), 'cards');
  assert.equal(ux.layout(['Restaurant meals']), 'list');
  assert.equal(ux.layout(['Hardware', 'Paint']), 'grid');
});
test('assignment is stable and follows the configured share', () => {
  const { ux } = load(), x = { id: 'layout-1', share: 30 };
  const arms = Array.from({ length: 2000 }, () => { const v = randomUUID(); assert.equal(ux.assign(v, x), ux.assign(v, x)); return ux.assign(v, x); });
  const share = arms.filter(a => a === 'treatment').length / arms.length;
  assert.ok(share > 0.25 && share < 0.35, String(share));
});
test('events carry the assigned arm; a saved choice leaves the experiment', async () => {
  const config = { id: 'layout-1', control: 'grid', treatment: 'list', share: 99 };
  const { ux, sent, run } = load({ config });
  await ux.ready; const layout = ux.layout(['Fashion']); assert.ok(['grid', 'list'].includes(layout));
  ux.track('add_to_cart'); run();
  const event = sent.at(-1).body.p_events[0];
  assert.equal(event.experiment, 'layout-1'); assert.equal(event.layout, layout);
  ux.save('cards'); assert.equal(ux.layout([]), 'cards'); ux.track('detail'); run();
  assert.equal(sent.at(-1).body.p_events[0].experiment, undefined);
});
test('Do Not Track and privacy control send nothing', async () => {
  for (const navigator of [{ doNotTrack: '1' }, { globalPrivacyControl: true }]) {
    const { ux, sent, run } = load({ navigator });
    await ux.ready; ux.track('view'); run();
    assert.equal(sent.length, 0);
  }
});
