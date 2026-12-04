begin;
-- Simulate a configured Free plan that allows digital payments (admin authority).
update public.plan_definitions set flags=flags||'{"mpesaStk":true,"restaurantKitchen":true}'::jsonb where plan='Free';
insert into auth.users values('00000000-0000-0000-0000-000000000061'),('00000000-0000-0000-0000-000000000062'),('00000000-0000-0000-0000-000000000063');
insert into public.businesses(id,owner_id) values('00000000-0000-0000-0000-000000000071','00000000-0000-0000-0000-000000000061'),('00000000-0000-0000-0000-000000000072','00000000-0000-0000-0000-000000000062');
insert into public.profiles(id,business_id,role,active) values('00000000-0000-0000-0000-000000000061','00000000-0000-0000-0000-000000000071','admin',true),('00000000-0000-0000-0000-000000000062','00000000-0000-0000-0000-000000000072','admin',true);
insert into public.products(id,business_id,code,name,price,vat_rate,stock,cost,unit,price_breaks) values('00000000-0000-0000-0000-000000000081','00000000-0000-0000-0000-000000000071','P','Fixture product',116,0.16,20,60,'piece','[{"qty":2,"price":220}]');
select set_config('fixture.uid','00000000-0000-0000-0000-000000000061',true);
do $$
declare b uuid:='00000000-0000-0000-0000-000000000071'; u uuid:='00000000-0000-0000-0000-000000000061';
 p uuid:='00000000-0000-0000-0000-000000000081'; i uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); c public.finance_checkouts;
 cart jsonb:=jsonb_build_array(jsonb_build_object('product_id',p,'qty',2,'price',1,'vat_rate',0)); ticket uuid:=gen_random_uuid(); sid uuid; mode text;
begin
 if public.finance_bundle_total(3,116,'[{"qty":2,"price":220}]')<>336 then raise exception 'Bundle mismatch';end if;
 perform public.set_finance_destination('pochi','0712345678',null,true);
 perform public.set_finance_destination('till','123456',null,true);
 perform public.set_finance_destination('paybill','123456',null,true);
 begin perform public.create_finance_checkout(i,'pochi',cart,null,null,null,2);raise exception 'TEST forged price accepted';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 c:=public.create_finance_checkout(i,'pochi',cart,null,null,null,220);
 if c.amount<>220 or c.destination<>'254712345678' or c.state<>'pending' then raise exception 'Wrong checkout';end if;
 begin perform public.create_finance_checkout(j,'till',cart,null,null,null,220);raise exception 'TEST duplicate open checkout';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 c:=public.claim_finance_payment(i,'ab12345678');
 if c.state<>'claimed' then raise exception 'Claim did not persist';end if;
 begin perform public.finalize_finance_checkout(i);raise exception 'TEST unverified sale accepted';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 c:=public.review_finance_payment(i,100,'fixture merchant statement',true);
 if c.state<>'review' then raise exception 'Underpayment verified';end if;
 c:=public.review_finance_payment(i,220,'fixture merchant statement exact amount',true);
 if c.state<>'verified' then raise exception 'Exact payment not verified';end if;
 c:=public.finalize_finance_checkout(i);sid:=c.sale_id;
 if c.state<>'settled' or sid is null then raise exception 'Sale failed';end if;
 -- Attempt subscription approval with the merchant's already reserved receipt.
 begin
  perform set_config('fixture.platform','yes',true);
  insert into public.subscription_claims(business_id,submitted_by,plan,billing,amount,mpesa_code) values(b,u,'Core','monthly',999,'AB12345678');
  update public.subscription_claims set status='approved',verified_amount=999,reviewer_note='fixture verification' where mpesa_code='AB12345678';
  raise exception 'TEST subscription reused merchant receipt';
 exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 perform set_config('fixture.platform','no',true);
 if (select stock from public.products where id=p)<>18 or (select unit_cost_at_sale from public.sale_items where sale_id=sid)<>60 then raise exception 'Stock/cost mismatch';end if;
 update public.products set cost=90 where id=p;
 c:=public.finalize_finance_checkout(i);
 if c.sale_id<>sid or (select stock from public.products where id=p)<>18 or (select unit_cost_at_sale from public.sale_items where sale_id=sid)<>60 then raise exception 'Replay changed stock or historical cost';end if;
 c:=public.create_finance_checkout(j,'paybill',cart,null,null,null,220);
 if c.account_reference is null then raise exception 'Paybill reference missing';end if;
 begin perform public.claim_finance_payment(j,'AB12345678');raise exception 'TEST duplicate receipt accepted';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if; when unique_violation then null;end;
 perform public.cancel_finance_checkout(j);
 insert into public.kitchen_tickets(id,business_id,items) values(ticket,b,jsonb_build_array(jsonb_build_object('id',p,'qty',1)));
 j:=gen_random_uuid();c:=public.create_finance_checkout(j,'cash','[]',null,null,ticket,116);
 begin update public.kitchen_tickets set items='[]' where id=ticket;raise exception 'TEST active ticket changed';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 c:=public.finalize_finance_checkout(j);
 if not (select paid from public.kitchen_tickets where id=ticket) or c.sale_id is distinct from (select sale_id from public.kitchen_tickets where id=ticket) then raise exception 'Ticket not atomically settled';end if;
 -- Floor order is frozen, settled atomically and reusable for the next customer.
 insert into public.tables(id,business_id,status,current_order) values(ticket,b,'occupied','[{"code":"P","qty":1,"price":1}]');
 j:=gen_random_uuid();c:=public.create_finance_checkout(j,'cash','[]',null,null,null,116,ticket);
 begin update public.tables set current_order='[]' where id=ticket;raise exception 'TEST floor order changed';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 c:=public.finalize_finance_checkout(j);
 if (select status from public.tables where id=ticket)<>'free' or (select current_order from public.tables where id=ticket)<>'[]'::jsonb then raise exception 'Floor order not atomically cleared';end if;
 update public.tables set status='occupied',current_order='[{"code":"P","qty":1}]' where id=ticket;
 c:=public.create_finance_checkout(gen_random_uuid(),'cash','[]',null,null,null,116,ticket);
 perform public.cancel_finance_checkout(c.id);
 -- Atomic serial settlement: exact selections, no duplicate serials, replay stable.
 update public.products set track_serials=true,stock=3 where id=p;
 insert into public.product_serials(business_id,product_id,serial_no) values(b,p,'SN-A'),(b,p,'SN-B'),(b,p,'SN-C');
 begin perform public.create_finance_checkout(gen_random_uuid(),'cash',jsonb_build_array(jsonb_build_object('product_id',p,'qty',2,'serials',jsonb_build_array('SN-A','SN-A'))),null,null,null,220);raise exception 'TEST duplicate serial accepted';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 j:=gen_random_uuid();c:=public.create_finance_checkout(j,'cash',jsonb_build_array(jsonb_build_object('product_id',p,'qty',2,'serials',jsonb_build_array('SN-A','SN-B'))),null,null,null,220);
 c:=public.finalize_finance_checkout(j);
 if (select count(*) from public.product_serials where sale_id=c.sale_id and status='sold')<>2 or (select stock from public.products where id=p)<>1 then raise exception 'Serial settlement incomplete';end if;
 perform public.finalize_finance_checkout(j);
 if (select stock from public.products where id=p)<>1 then raise exception 'Serial replay mutated stock';end if;
 -- Batch cost is weighted by actual eligible lots; expired stock is untouched.
 update public.products set track_serials=false,track_lots=true,stock=10 where id=p;
 insert into public.product_lots(business_id,product_id,expiry_date,qty_remaining,unit_cost) values(b,p,current_date-3,5,1),(b,p,current_date+5,1,40),(b,p,current_date+10,4,60);
 j:=gen_random_uuid();c:=public.create_finance_checkout(j,'cash',cart,null,null,null,220);c:=public.finalize_finance_checkout(j);
 if (select unit_cost_at_sale from public.sale_items where sale_id=c.sale_id)<>50 or (select qty_remaining from public.product_lots where product_id=p and expiry_date=current_date-3)<>5 or (select stock from public.products where id=p)<>8 then raise exception 'Batch settlement incorrect';end if;
 begin perform public.create_finance_checkout(gen_random_uuid(),'cash',jsonb_build_array(jsonb_build_object('product_id',p,'qty',4)),null,null,null,440);raise exception 'TEST expired stock accepted';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 update public.products set track_lots=false,stock=20 where id=p;
 foreach mode in array array['paystack','pesapal'] loop
  j:=gen_random_uuid();c:=public.create_finance_checkout(j,mode,cart,null,null,null,220);
  c:=public.reserve_finance_provider(j,u,'fixture-'||mode,'sandbox');
  c:=public.record_finance_provider_dispatch(j,'fixture-'||mode,'track-'||mode,'https://example.test/checkout');
  begin perform public.record_finance_provider_verification(j,'wrong','track-'||mode,'RECEIPT',220,'KES');raise exception 'TEST wrong binding accepted';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
  c:=public.record_finance_provider_verification(j,'fixture-'||mode,'track-'||mode,'receipt-'||mode,200,'KES');
  if c.state<>'review' then raise exception 'Provider amount mismatch not reviewed';end if;
  c:=public.record_finance_provider_verification(j,'fixture-'||mode,'track-'||mode,'receipt-'||mode,220,'KES');
  if c.state<>'sandbox_verified' then raise exception 'Sandbox verification failed';end if;
  begin perform public.finalize_finance_checkout(j);raise exception 'TEST sandbox sale created';exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 end loop;
 -- Legacy cash uses a deferred constraint to validate the completed RPC.
 begin
  insert into public.sales(business_id,cashier_id,receipt_no,payment_method,offline_uuid,total,subtotal_excl_vat,vat_total) values(b,u,'BAD','cash','bad-fixture',1,1,0) returning id into sid;
  insert into public.sale_items(sale_id,product_id,qty,price,vat_rate,line_total) values(sid,p,1,1,0,1);
  set constraints finance_validate_legacy_cash immediate;
  raise exception 'TEST legacy manipulated total accepted';
 exception when raise_exception then if sqlerrm like 'TEST%' then raise;end if;end;
 insert into public.sales(business_id,cashier_id,receipt_no,payment_method,offline_uuid,total,subtotal_excl_vat,vat_total) values(b,u,'GOOD','cash','good-fixture',116,100,16) returning id into sid;
 insert into public.sale_items(sale_id,product_id,qty,price,vat_rate,line_total) values(sid,p,1,116,0.16,116);
 set constraints finance_validate_legacy_cash immediate;
 set constraints finance_validate_legacy_cash deferred;
 perform set_config('fixture.uid','00000000-0000-0000-0000-000000000062',true);
 begin perform public.finalize_finance_checkout(i);raise exception 'TEST cross-tenant checkout accepted';exception when insufficient_privilege then null;end;
 if has_function_privilege('authenticated','public.record_finance_provider_verification(uuid,text,text,text,numeric,text)','execute') then raise exception 'Client can forge provider evidence';end if;
 if has_table_privilege('authenticated','public.finance_checkouts','UPDATE') or has_table_privilege('authenticated','public.sales','INSERT') then raise exception 'Direct financial DML bypass';end if;
end $$;
set local role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000062',true);
do $$begin if exists(select 1 from public.finance_checkouts) then raise exception 'RLS leaked other merchant checkout';end if;end$$;
reset role;
rollback;
