-- Match Supabase's API role in this rolled-back, disposable fixture only.
create role fixture_api_47 bypassrls in role service_role;
insert into auth.users values ('00000000-0000-0000-0000-000000000401',now(),false),
 ('00000000-0000-0000-0000-000000000402',now(),false);
update public.products set price=100,was_price=120,offer_ends=now()+interval '2 hours' where name='Soap';
insert into marketplace_private.terms values('00000000-0000-0000-0000-000000000101',true,10,70,5,2,10,'fixture only');
do $$
declare
 shop uuid:='00000000-0000-0000-0000-000000000101';
 item uuid:='00000000-0000-0000-0000-000000000301';
 u uuid:='00000000-0000-0000-0000-000000000401';
 friend uuid:='00000000-0000-0000-0000-000000000402';
 a public.marketplace_payment_attempts; path text; code uuid; o public.marketplace_orders; x jsonb;
 cart jsonb:=jsonb_build_array(jsonb_build_object('product_id',item,'quantity',1));
begin
 assert not has_function_privilege('authenticated','public.marketplace_save_review(uuid,uuid,int,text)','execute');
 assert not has_function_privilege('authenticated','public.market_buyer_order(uuid,text,text,text,text,text,text,text,jsonb)','execute');
 assert not has_function_privilege('anon','public.market_react(uuid,text,text)','execute');
 perform set_config('request.jwt.claim.sub',friend::text,true);
 code:=(public.market_wallet()->>'code')::uuid;
 perform set_config('request.jwt.claim.sub',u::text,true);
 x:=public.market_wallet(shop,code);
 assert (x#>>'{vouchers,0,collected}')::boolean;
 perform public.market_react(item,'like');
 perform public.market_react(item,'like');
 perform public.market_react(item,'comment','Question');
 select * into strict x from public.marketplace_extras(array[item]);
 assert (x->>'verified')::boolean and x->>'likes'='1' and (x->>'was_price')::numeric=120;
 assert x#>>'{comments,0,comment}'='Question';
 begin perform public.market_video(item,null);raise exception 'foreign edit';exception when insufficient_privilege then null; end;
 set local role fixture_api_47;
 o:=public.market_buyer_order(u,'fixture-store',repeat('1',64),repeat('2',64),'Fixture','254700000001','delivery','Town',cart);
 assert o.buyer_id=u;
 assert o.id=(public.market_buyer_order(u,'fixture-store',repeat('1',64),repeat('2',64),'Fixture','254700000001','delivery','Town',cart)).id;
 assert (select count(*) from public.marketplace_orders)=1;
 o:=public.marketplace_confirm_order(o.id,shop,10,'{}');
 reset role;
 assert o.total=100 and o.voucher_discount=10;
 assert (public.market_wallet()->>'coins')::int=0;
 begin perform public.marketplace_save_review(o.id,item,5,'Early'); raise exception 'early review';exception when insufficient_privilege then null; end;

 -- Simulate settlement entirely inside this disposable transaction. No provider or checkout request.
 insert into public.marketplace_payment_destinations(business_id,enabled,account_ref,notification_id,is_live,provider)
 values(shop,true,'fixture',shop,true,'paystack');
 set local role fixture_api_47;
 a:=public.marketplace_claim_payment(o.id,repeat('1',64),'fixture',shop,true);
 assert a.provider='paystack' and a.amount=100;
 begin
  perform public.marketplace_claim_payment(o.id,repeat('1',64),'fixture',shop,true);
  raise exception 'Second charge accepted';
 exception when raise_exception then assert sqlerrm='Payment unavailable';end;
 update public.marketplace_payment_attempts set status='pending',checkout_id=a.id::text where id=a.id;
 assert not public.marketplace_settle_payment(a.id,a.id::text,'wrong',110);
 assert public.marketplace_settle_payment(a.id,a.id::text,'isolated-fixture',100);
 assert public.marketplace_settle_payment(a.id,a.id::text,'isolated-fixture',100);
 reset role;
 assert (select stock=9 from public.products where id=item);
 update public.marketplace_orders set status='out_for_delivery' where id=o.id;
 assert not exists(select from marketplace_private.coins);
 update public.marketplace_orders set status='completed' where id=o.id;
 assert (public.market_wallet()->>'coins')::int=5;
 perform public.marketplace_save_review(o.id,item,5,'My review');
 perform public.marketplace_save_review(o.id,item,4,'Updated review');
 assert (public.market_wallet()->>'coins')::int=7;
 assert (select count(*) from public.marketplace_reviews)=1;
 perform set_config('request.jwt.claim.sub',friend::text,true);
 assert (public.market_wallet()->>'coins')::int=10;
 assert public.marketplace_terminal_payment(a.id,a.id::text,'reversed');
 assert (public.market_wallet()->>'coins')::int=0;
 perform set_config('request.jwt.claim.sub',u::text,true);
 assert (public.market_wallet()->>'coins')::int=0;
 begin
  update public.products set was_price=999 where id=item;
  raise exception 'Invented price accepted';
 exception when raise_exception then assert sqlerrm like 'Use the previous%';end;
 -- In sandbox no stock moves, no referral is awarded, and a test purchase cannot earn a review.
 update public.marketplace_payment_destinations set is_live=false where business_id=shop;
 o:=public.market_buyer_order(friend,'fixture-store',repeat('3',64),repeat('4',64),'Fixture','254700000001','pickup','',cart);
 o:=public.marketplace_confirm_order(o.id,shop,0,'{}');
 a:=public.marketplace_claim_payment(o.id,repeat('3',64),'fixture',shop,false);
 update public.marketplace_payment_attempts set status='pending',checkout_id=a.id::text where id=a.id;
 assert public.marketplace_settle_payment(a.id,a.id::text,'sandbox-fixture',100);
 assert (select status='test_paid' and stock_state='released' from public.marketplace_orders where id=o.id);
 assert (select stock=9 from public.products where id=item);
 assert not exists(select from marketplace_private.coins where source=o.id);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
 path:=shop::text||'/'||item::text||'/'||gen_random_uuid()::text||'.mp4';
 begin perform public.market_video(item,path); raise exception 'phantom video'; exception when invalid_parameter_value then null; end;
 set local role authenticated;
 insert into storage.objects values('market-media',path);
 perform public.market_video(item,path);
 reset role;
 select * into strict x from public.marketplace_extras(array[item]);
 assert x->>'video' like '%.mp4';
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',true);
 perform public.market_action(shop,'Suspend','{}','Review needed');
 assert not exists(select from public.marketplace_extras(array[item]));
 assert not exists(select from public.marketplace_offers());
end $$;
