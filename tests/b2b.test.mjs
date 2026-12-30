import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const sql = read('supabase/b2b-phase1.sql');

test('every B2B table has row level security and no direct client write on orders, events, payments or seller status', () => {
  const tables = [...sql.matchAll(/create table public\.(b2b_\w+)/g)].map(m => m[1]);
  assert.ok(tables.length >= 10);
  for (const t of tables) assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`), t);
  assert.doesNotMatch(sql, /grant[^;]*(insert|update|delete)[^;]*on public\.b2b_(orders|order_items|order_events|payments|seller_members)/);
  assert.match(sql, /grant update \(name, phone, town, about, min_order_value, delivery_fee\) on public\.b2b_sellers/);
  assert.doesNotMatch(sql, /grant update \([^)]*status[^)]*\)/);
});

test('orders are priced on the server from tiers, with minimums, stock and credit limits enforced', () => {
  const fn = sql.slice(sql.indexOf('create function b2b_private.b2b_place_order'), sql.indexOf('create function b2b_private.b2b_update_order'));
  assert.match(fn, /from public\.b2b_price_tiers where item_id = v_item\.id and min_qty <= v_qty order by min_qty desc limit 1/);
  assert.match(fn, /v_qty < v_item\.moq/);
  assert.match(fn, /v_qty > v_item\.available_qty/);
  assert.match(fn, /exceeds your credit limit/);
  assert.match(fn, /b2b_private\.seller_available\(id\)/);
  assert.match(fn, /b2b_credit_terms[\s\S]*?for update/);
  assert.match(fn, /pg_advisory_xact_lock/);
  assert.doesNotMatch(fn, /->>'price'\)::numeric\s*from p_items/);
});

test('security definer functions pin search_path and are not executable by anon', () => {
  const defs = sql.match(/create function [^;]*?security definer set search_path = ''/gs) || [];
  assert.ok(defs.length >= 9);
  assert.doesNotMatch(sql, /security definer(?! set search_path)/);
  assert.match(sql, /revoke all on function public\.b2b_register_seller[^;]*from public,\s*anon/);
  assert.doesNotMatch(sql, /grant execute[^;]*to anon/);
});

test('payments only count after the seller confirms them and cannot exceed the balance', () => {
  assert.match(sql, /confirmed boolean not null default false/);
  assert.match(sql, /o\.paid_amount \+ pay\.amount > o\.total/);
  assert.match(sql, /p_amount > o\.total - o\.paid_amount/);
});

test('receiving a delivered order reuses receive_stock and purchase orders exactly once', () => {
  const fn = sql.slice(sql.indexOf('create function b2b_private.b2b_receive_order'));
  assert.match(fn, /o\.status not in \('dispatched','delivered'\)/);
  assert.match(fn, /v_previous\.purchase_order_id/);
  assert.match(fn, /received_qty=received_qty\+q/);
  assert.match(fn, /perform public\.receive_stock\(/);
  assert.match(fn, /business_id\s*=\s*o\.buyer_business_id/);
});

test('order status changes follow the allowed transitions only', () => {
  assert.match(sql, /\('placed','accepted'\),\('placed','rejected'\),\('accepted','packed'\),\('packed','dispatched'\),\('dispatched','delivered'\)/);
});

test('B2B pages use the POS shell, avoid innerHTML and are registered for build and private paths', () => {
  for (const n of ['b2b', 'b2b-orders', 'b2b-sell', 'b2b-admin', 'b2b-intelligence', 'b2b-finance', 'b2b-global']) {
    const html = read(n + '.html');
    assert.match(html, /id="dogoHeaderRoot"/);
    assert.match(html, /name="robots" content="noindex,nofollow"/);
    assert.match(read('scripts/build-public.mjs'), new RegExp(`'${n}'`));
    assert.match(read('worker.js'), new RegExp(`"/${n}\\.html"`));
    assert.doesNotMatch(read('assets/js/' + (['b2b-finance','b2b-global'].includes(n)?'b2b-partners':n) + '.js'), /innerHTML|insertAdjacentHTML|document\.write/);
  }
});

test('buyer page sends only item ids and quantities to the order function', () => {
  const js = read('assets/js/b2b.js');
  assert.match(js, /const lines=\[\.\.\.cart\]\.map\(\(\[item_id,qty\]\)=>\(\{item_id,qty\}\)\)/);
  assert.doesNotMatch(js, /unit_price\s*:/);
});
