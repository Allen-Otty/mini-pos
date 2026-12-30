import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const env = { setTimeout: () => 0, window: {}, document: {}, navigator: { userAgent: '' }, localStorage: { getItem: () => null, setItem() {} }, location: { pathname: '/', hash: '' } };
vm.runInNewContext(fs.readFileSync(new URL('../assets/js/app-shell.js', import.meta.url), 'utf8'), env);
const { menuFor } = env.window.DogoShell;
const links = tree => tree.flatMap(n => n.children || [n]).map(n => n.href);
const types = ['Retail Shop', 'Pharmacy', 'Hotel / Restaurant', 'Kiosk', 'Wholesale', 'Supermarket', 'Agrovet', 'Boutique', 'Hardware', 'Wines', 'SME'];

test('no business type gets more than seven workspaces, and every link exists', () => {
  for (const type of types) {
    const tree = menuFor(type, false, { platform: true, admin: true });
    assert.ok(tree.length <= 7, type + ' has ' + tree.length);
    for (const href of links(tree)) assert.ok(fs.existsSync(new URL('../' + href.split(/[?#]/)[0], import.meta.url)), href);
    assert.equal(new Set(links(tree)).size, links(tree).length, 'duplicate link for ' + type);
  }
});
test('owners keep every capability that had a menu entry before consolidation', () => {
  const all = new Set(types.flatMap(t => links(menuFor(t, false, { platform: true, admin: true }))));
  for (const page of ['dashboard', 'reports', 'sell', 'orders', 'kitchen', 'tables', 'bills', 'catalog', 'inventory', 'customers', 'expenses', 'fixedassets', 'loans', 'equity', 'team', 'marketplace-admin', 'marketplace-orders', 'operations', 'b2b', 'b2b-orders', 'b2b-sell', 'b2b-intelligence', 'b2b-finance', 'b2b-global'])
    assert.ok(all.has(page + '.html'), page);
  assert.ok(all.has('my-dogo.html?account=1'));
  for (const href of ['purchases.html#orders', 'purchases.html#receipts', 'purchases.html#payments', 'purchases.html#suppliers', 'invoices.html#quote', 'settings.html#tab-etims']) assert.ok(all.has(href), href);
});
test('platform administration is outside the merchant sections',()=>{
 const tree=menuFor('Retail Shop',false,{admin:true,platform:true});
 assert.deepEqual(Array.from(tree,n=>n.label),['Overview','Sales','Inventory','My Store','Customers','Finance','Settings']);
 assert.ok(!links(tree).includes('admin/index.html'));
});
test('staff see no admin, store, settings or console links', () => {
  const tree = menuFor('Retail Shop', false, { admin: false });
  assert.ok(!tree.some(n => ['My Store', 'Settings'].includes(n.label)));
  for (const href of links(tree)) assert.doesNotMatch(href, /team|settings|marketplace|b2b|admin\/|operations/);
});
test('restaurants sell through orders, not the retail register', () => {
  const all = links(menuFor('Hotel', false, { admin: true }));
  assert.ok(all.includes('orders.html') && !all.includes('sell.html'));
});

test('loading or unknown merchant role does not expose owner-only navigation', () => {
  for (const flags of [undefined, {}, { admin: null }, { admin: 'true' }]) {
    const all = links(menuFor('Retail Shop', false, flags));
    assert.ok(all.includes('sell.html'));
    for (const href of all) assert.doesNotMatch(href, /team|settings|marketplace|b2b|admin\/|operations/);
  }
});

test('tellers keep checkout and stock access but not manager finance and purchasing menus', () => {
  const all=links(menuFor('Retail Shop',false,{admin:false,role:'teller'}));
  for(const page of ['sell.html','catalog.html','inventory.html','customers.html'])assert.ok(all.includes(page));
  for(const href of all)assert.doesNotMatch(href,/reports|purchases|expenses|fixedassets|loans|equity/);
  assert.ok(links(menuFor('Retail Shop',false,{admin:false,role:'manager'})).includes('reports.html'));
});
