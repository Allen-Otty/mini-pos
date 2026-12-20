-- Executes real RPCs and RLS as authenticated, not as the table owner.
\set sellerbiz '00000000-0000-0000-0000-000000000101'
\set buyerbiz '00000000-0000-0000-0000-000000000102'
\set selleruser '00000000-0000-0000-0000-000000000201'
\set buyeruser '00000000-0000-0000-0000-000000000202'
\set adminuser '00000000-0000-0000-0000-000000000204'
\set sellerproduct '00000000-0000-0000-0000-000000000301'
\set buyerproduct '00000000-0000-0000-0000-000000000302'
set role authenticated;
select set_config('request.jwt.claim.sub',:'selleruser',false);
do $$ begin
 begin perform public.b2b_register_seller('Unverified','254711111111','Luanda','',true); raise exception 'unexpected success' using errcode='XX000';
 exception when raise_exception then null; end;
end $$;
select set_config('request.jwt.claim.sub',:'adminuser',false);
select public.b2b_authorize_business(:'sellerbiz',:'selleruser'||'@example.test',true,'Verified seller fixture');
select public.b2b_authorize_business(:'buyerbiz',:'buyeruser'||'@example.test',true,'Verified buyer fixture');
select set_config('request.jwt.claim.sub',:'selleruser',false);
select public.b2b_register_seller('Seller','254711111111','Luanda','',true) seller \gset
select public.b2b_save_item(:'seller',null,:'sellerproduct','Soap','box','2 bottles',1,null,2,'[{"min_qty":1,"unit_price":100},{"min_qty":2,"unit_price":90}]') item \gset
update public.b2b_items set active=true where id=:'item';
select set_config('request.jwt.claim.sub',:'adminuser',false);
select public.b2b_set_seller_status(:'seller','approved','Verified seller fixture');
select set_config('request.jwt.claim.sub',:'buyeruser',false);
select jsonb_build_array(jsonb_build_object('item_id',:'item','qty',2)) items \gset
select gen_random_uuid() req \gset
select public.b2b_place_order(:'seller',:'items','prepaid','Luanda','',:'req') ord \gset
select public.b2b_place_order(:'seller',:'items','prepaid','Luanda','',:'req') retry \gset
select set_config('test.order',:'ord',false),set_config('test.retry',:'retry',false);
do $$ begin
 if current_setting('test.order')<>current_setting('test.retry') then raise exception 'duplicate order'; end if;
 if (select total from public.b2b_orders where id=current_setting('test.order')::uuid)<>180 then raise exception 'wrong tier total'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000203',false);
do $$ begin if exists(select 1 from public.b2b_orders) then raise exception 'tenant leak'; end if; end $$;
select set_config('request.jwt.claim.sub',:'selleruser',false);
select public.b2b_update_order(:'ord','accepted','Confirmed');
select public.b2b_update_order(:'ord','packed','Packed');
do $$ begin
 begin perform public.b2b_update_order(current_setting('test.order')::uuid,'dispatched','Unpaid'); raise exception 'unexpected success' using errcode='XX000';
 exception when raise_exception then null; end;
end $$;
select set_config('request.jwt.claim.sub',:'buyeruser',false);
select public.b2b_record_payment(:'ord',180,'M-Pesa','TEST001') pay \gset
select set_config('request.jwt.claim.sub',:'selleruser',false);
select public.b2b_confirm_payment(:'pay','Verified test receipt');
select public.b2b_update_order(:'ord','dispatched','Dispatched');
select public.b2b_update_order(:'ord','delivered','Delivered');
select set_config('request.jwt.claim.sub',:'buyeruser',false);
select jsonb_build_array(jsonb_build_object('item_id',:'item','product_id',:'buyerproduct','qty',1,'units_per_order_unit',2,'serials','[]'::jsonb)) receipt \gset
select gen_random_uuid() rec \gset
select public.b2b_receive_order(:'ord',:'receipt',:'rec') po \gset
select public.b2b_receive_order(:'ord',:'receipt',:'rec');
select public.b2b_receive_order(:'ord',:'receipt',gen_random_uuid());
reset role;
do $$ begin
 if (select stock from public.products where id='00000000-0000-0000-0000-000000000301')<>16 then raise exception 'seller stock mismatch'; end if;
 if (select stock from public.products where id='00000000-0000-0000-0000-000000000302')<>4 then raise exception 'duplicated/incorrect receipt'; end if;
 if (select count(*) from public.purchase_orders)<>1 then raise exception 'PO duplicated'; end if;
 if (select status from public.purchase_orders limit 1)<>'Received' then raise exception 'PO not received'; end if;
 if (select count(*) from public.b2b_receipts)<>2 then raise exception 'receipt count mismatch'; end if;
end $$;
