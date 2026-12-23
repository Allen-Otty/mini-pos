-- Run after: marketplace-fixture, phase1, admin role matrix, admin operations, checkout, reservations, storefronts.
\set ON_ERROR_STOP 1
alter table public.products add column if not exists item_type text;
grant select, update on public.products to service_role;
grant select on public.businesses, public.marketplace_stores, public.marketplace_listings, public.marketplace_moderation to service_role;
grant usage on schema marketplace_private to service_role;
update public.products set stock = 3 where id = '00000000-0000-0000-0000-000000000301';

create function public.t_order(p_tok text, p_qty int) returns public.marketplace_orders language sql as $$
  select * from public.marketplace_create_order('alpha-shop', repeat(p_tok,64), repeat(p_tok,64), 'Buyer', '254712345678', 'pickup', '',
    jsonb_build_array(jsonb_build_object('product_id','00000000-0000-0000-0000-000000000301','quantity',p_qty)));
$$;
create function public.t_stock() returns numeric language sql as $$ select stock from public.products where id='00000000-0000-0000-0000-000000000301' $$;
grant execute on function public.t_order(text,int), public.t_stock() to service_role;

insert into public.marketplace_stores(business_id,slug,name,town,whatsapp,published) values('00000000-0000-0000-0000-000000000101','alpha-shop','Alpha Shop','Luanda','254700000001',true);
insert into public.marketplace_moderation values('00000000-0000-0000-0000-000000000101',true);
insert into marketplace_private.merchant_authorizations values('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000201');
insert into public.marketplace_listings values('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000301',true);

set role service_role;
do $$ begin
  begin perform public.t_order('f',1); raise exception 'unreviewed item ordered' using errcode='XX000';
  exception when raise_exception then assert sqlerrm='Product unavailable', sqlerrm; end;
end $$;
reset role;
insert into public.marketplace_listing_reviews(business_id,product_id,approved,fingerprint)
  select business_id,id,true,marketplace_private.catalogue_fingerprint(name,category,description,photo_url) from public.products where id='00000000-0000-0000-0000-000000000301';

set role service_role;
do $$
declare a public.marketplace_orders; b public.marketplace_orders;
begin
  a := public.t_order('a',2);
  assert a.stock_state='reserved' and a.reserved_until > now(), 'reserve';
  assert public.t_stock()=3, 'reserving must not deduct';
  assert (public.t_order('a',2)).id = a.id, 'idempotent retry';
  begin perform public.t_order('b',2); raise exception 'oversold' using errcode='XX000';
  exception when raise_exception then assert sqlerrm='Insufficient stock', sqlerrm; end;
  update public.marketplace_orders set status='declined' where id=a.id;
  assert (select stock_state from public.marketplace_orders where id=a.id)='released', 'release';
  b := public.t_order('b',2);
  update public.marketplace_orders set status='awaiting_payment' where id=b.id;
  update public.marketplace_orders set status='payment_pending' where id=b.id;
  update public.marketplace_orders set status='paid' where id=b.id;
  assert public.t_stock()=1, 'paid deducts';
  update public.marketplace_orders set status='preparing' where id=b.id;
  update public.marketplace_orders set status='paid' where id=b.id;
  assert public.t_stock()=1, 'no duplicate deduction';
  -- expired hold frees stock
  a := public.t_order('c',1);
  update public.marketplace_orders set reserved_until=now()-interval '1 minute' where id=a.id;
  b := public.t_order('d',1);
  -- counter sale takes the last unit: unpaid order cannot proceed to payment
  update public.products set stock=0 where id='00000000-0000-0000-0000-000000000301';
  begin update public.marketplace_orders set status='awaiting_payment' where id=b.id; raise exception 'allowed' using errcode='XX000';
  exception when raise_exception then null; end;
  -- money already collected: settle, flag shortfall, never go negative
  update public.marketplace_orders set status='paid' where id=a.id;
  assert (select stock_state from public.marketplace_orders where id=a.id)='short' and public.t_stock()=0, 'short';
  update public.products set stock=5 where id='00000000-0000-0000-0000-000000000301';
  a := public.t_order('e',1);
  update public.marketplace_orders set status='test_paid' where id=a.id;
  assert public.t_stock()=5 and (select stock_state from public.marketplace_orders where id=a.id)='released', 'sandbox never touches stock';
end $$;
reset role;

-- Dedicated storefront entitlements
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',false);
do $$ begin
  begin perform public.storefront_activate('00000000-0000-0000-0000-000000000101','alpha',1,500,'REF-0001'); raise exception 'merchant self-activated' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  begin update public.dogo_storefront_plan set price_monthly=1; raise exception 'merchant priced' using errcode='XX000';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',false);
do $$ declare t1 timestamptz; t2 timestamptz; begin
  begin perform public.storefront_activate('00000000-0000-0000-0000-000000000101','admin',1,500,'REF-0002'); raise exception 'reserved' using errcode='XX000';
  exception when invalid_parameter_value then null; end;
  t1 := public.storefront_activate('00000000-0000-0000-0000-000000000101','alpha',1,500,'REF-0001');
  t2 := public.storefront_activate('00000000-0000-0000-0000-000000000101','alpha',1,500,'REF-0001');
  assert t1=t2 and (select count(*) from public.dogo_storefront_billing)=1, 'idempotent billing';
  perform public.storefront_set_plan(750, 3);
end $$;
reset role;
set role anon;
do $$ begin
  assert (select active and store_slug='alpha-shop' from public.storefront_resolve('ALPHA')), 'resolves';
  begin perform 1 from public.dogo_storefronts; raise exception 'anon read' using errcode='XX000';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.dogo_storefronts set paid_until = now() - interval '2 days';
set role anon;
do $$ begin assert (select active from public.storefront_resolve('alpha')), 'grace period'; end $$;
reset role;
update public.dogo_storefronts set paid_until = now() - interval '4 days';
set role anon;
do $$ begin
  assert (select not active from public.storefront_resolve('alpha')), 'expired';
  assert (select count(*) from public.marketplace_browse_stores('', 'alpha-shop'))=1, 'market profile survives expiry';
end $$;
reset role;

-- Order issues: one active request per order, history kept, buyers/merchants go through the API only
set role service_role;
do $$ declare o public.marketplace_orders; i uuid; begin
  select * into o from public.marketplace_orders limit 1;
  insert into public.marketplace_order_issues(order_id,business_id,buyer_id,kind,message) values(o.id,o.business_id,gen_random_uuid(),'refund','Item arrived damaged') returning id into i;
  begin insert into public.marketplace_order_issues(order_id,business_id,buyer_id,kind,message) values(o.id,o.business_id,gen_random_uuid(),'return','Second open request');
    raise exception 'duplicate' using errcode='XX000';
  exception when unique_violation then null; end;
  update public.marketplace_order_issues set status='escalated' where id=i;
  assert (select jsonb_array_length(history) from public.marketplace_order_issues where id=i)=2, 'history';
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000202',false);
do $$ begin
  assert (select count(*) from public.marketplace_order_issues)=0, 'other merchant sees nothing';
  begin update public.marketplace_order_issues set status='resolved'; raise exception 'direct write' using errcode='XX000';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',false);
do $$ begin assert (select count(*) from public.marketplace_order_issues)=1, 'platform sees escalation'; end $$;
reset role;
