-- Disposable register continuity DB. Exercise the real quote functions and renamed offline implementation.
begin;
do $$
declare
 b uuid:=public.current_business_id(); sh uuid; sale uuid; k uuid:=gen_random_uuid(); grant_doc jsonb;
 pid uuid:=gen_random_uuid(); lines jsonb; bad jsonb;
begin
 perform set_config('test.cashier','00000000-0000-0000-0000-000000000041',true);
 select id into strict sh from public.shift_sessions where user_id=auth.uid() and business_id=b and carried_open limit 1;
 insert into public.products(id,business_id,price,vat_rate,code,name,unit,stock)
 values(pid,b,333,0.16,'AMT','Measured','kg',5);
 lines:=jsonb_build_array(jsonb_build_object('product_id',pid,'qty',0.300,'amount',100));
 begin
  perform public.measured_line_total(lines->0,'{"unit":"kg","track_lots":true}'::jsonb,333,null);
  raise exception 'lot tracking bypassed';
 exception when invalid_parameter_value then null; end;
 assert public.quote_payment_cart(b,lines)=100;
 assert public.capture_payment_quote(b,'amount',lines,100)=100;
 assert (select (items->0->>'line_total')::numeric=100 and tax=13.79 from public.payment_quotes where request_key='amount');
 sale:=public.process_register_sale(k,sh,null,lines,'retail',0,'[{"method":"card","amount":100}]',null,100);
 assert public.process_register_sale(k,sh,null,lines,'retail',0,'[{"method":"card","amount":100}]',null,100)=sale;
 assert (select qty=0.300 and line_total=100 from public.sale_items where sale_id=sale);
 assert (select stock=4.7 from public.products where id=pid);
 foreach bad in array array['{"amount":0}','{"amount":99.999}','{"amount":"100"}','{"qty":2}','{"amount":null}']::jsonb[] loop
   begin
    perform public.quote_payment_cart(b,jsonb_build_array((lines->0)||bad));
    raise exception 'Untrusted amount accepted';
   exception when invalid_parameter_value then null; end;
 end loop;
 begin
  perform public.measured_line_total(lines->0,'{"unit":"piece"}',333,null);
  raise exception 'Piece pricing bypassed';
 exception when invalid_parameter_value then null; end;
 assert public.quote_payment_cart(b,jsonb_build_array((lines->0)-'amount'))=99.90;
 grant_doc:=public.issue_active_shift_pricing(sh);
 lines:=jsonb_set(lines,'{0,version}',grant_doc->'products'->pid::text->'version');
 update public.products set price=400 where id=pid;
 k:=gen_random_uuid();
 sale:=public.sync_priced_offline_sale((grant_doc->>'id')::uuid,k,sh,null,'cash',lines,100,86.21,13.79);
 assert public.sync_priced_offline_sale((grant_doc->>'id')::uuid,k,sh,null,'cash',lines,100,86.21,13.79)=sale;
 assert (select stock=4.4 from public.products where id=pid);
 assert (select line_total=100 from public.sale_items where sale_id=sale);
end $$;
rollback;
