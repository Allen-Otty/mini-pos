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
 code uuid; o public.marketplace_orders; x jsonb;
 cart jsonb:=jsonb_build_array(jsonb_build_object('product_id',item,'quantity',1));
begin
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
 o:=public.market_buyer_order(u,'fixture-store',repeat('1',64),repeat('2',64),'Fixture','254700000001','delivery','Town',cart);
 assert o.buyer_id=u;
 assert o.id=(public.market_buyer_order(u,'fixture-store',repeat('1',64),repeat('2',64),'Fixture','254700000001','delivery','Town',cart)).id;
 assert (select count(*) from public.marketplace_orders)=1;
 update public.marketplace_orders set status='awaiting_payment',subtotal=100,total=110,delivery_fee=10 where id=o.id returning * into o;
 assert o.total=100 and o.voucher_discount=10;
 assert (public.market_wallet()->>'coins')::int=0;
 begin perform public.marketplace_save_review(o.id,item,5,'Early'); raise exception 'early review';exception when insufficient_privilege then null; end;

 -- Simulate settlement entirely inside this disposable transaction. No provider or checkout request.
 insert into public.marketplace_payment_destinations(business_id,enabled,account_ref,notification_id,is_live,provider)
 values(shop,true,'fixture',shop,true,'paystack');
 insert into public.marketplace_payment_attempts(order_id,business_id,amount,account_ref,notification_id,is_live,status)
 values(o.id,shop,o.total,'fixture',shop,true,'success');
 update public.marketplace_orders set status='paid' where id=o.id;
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
 update public.marketplace_orders set status='payment_reversed' where id=o.id;
 assert (public.market_wallet()->>'coins')::int=0;
 perform set_config('request.jwt.claim.sub',u::text,true);
 assert (public.market_wallet()->>'coins')::int=0;
 begin
  update public.products set was_price=999 where id=item;
  raise exception 'Invented price accepted';
 exception when raise_exception then assert sqlerrm like 'Use the previous%';end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
 perform public.market_video(item,shop::text||'/'||item::text||'/'||gen_random_uuid()::text||'.mp4');
 select * into strict x from public.marketplace_extras(array[item]);
 assert x->>'video' like '%.mp4';
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',true);
 perform public.market_action(shop,'Suspend','{}','Review needed');
 assert not exists(select from public.marketplace_extras(array[item]));
 assert not exists(select from public.marketplace_offers());
end $$;
