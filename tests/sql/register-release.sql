-- Disposable database; exercise actual migration functions and rollback failures.
create or replace function auth.uid() returns uuid language sql as $$ select current_setting('test.cashier')::uuid $$;
create or replace function auth.role() returns text language sql as $$ select 'authenticated'::text $$;
create or replace function public.current_business_id() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
insert into public.branches(id,business_id,name) values
 ('00000000-0000-0000-0000-000000000101',public.current_business_id(),'Branch A'),
 ('00000000-0000-0000-0000-000000000102','00000000-0000-0000-0000-000000000002','Foreign branch');
insert into public.profiles(id,business_id,role,branch_id) values
 ('00000000-0000-0000-0000-000000000011',public.current_business_id(),'admin',null),
 ('00000000-0000-0000-0000-000000000012',public.current_business_id(),'teller','00000000-0000-0000-0000-000000000101'),
 ('00000000-0000-0000-0000-000000000013',public.current_business_id(),'teller','00000000-0000-0000-0000-000000000101');
insert into public.products(id,business_id,price,wholesale_price,vat_rate,code,name,unit,stock)
 values('00000000-0000-0000-0000-000000000021',public.current_business_id(),100,80,0,'A','Product','piece',10);
select set_config('test.cashier','00000000-0000-0000-0000-000000000011',false);
do $$
declare b uuid:=public.current_business_id(); product uuid:='00000000-0000-0000-0000-000000000021';
 branch uuid:='00000000-0000-0000-0000-000000000101'; cashier uuid:='00000000-0000-0000-0000-000000000012';
 shift uuid:=gen_random_uuid(); other_shift uuid:=gen_random_uuid(); tid uuid; sid uuid; till uuid; key uuid:=gen_random_uuid();
 items jsonb:=jsonb_build_array(jsonb_build_object('product_id',product,'qty',2));
 payments jsonb:='[{"method":"cash","amount":60},{"method":"card","amount":100}]';
begin
 tid:=public.dispatch_register_stock(null,branch,jsonb_build_array(jsonb_build_object('product_id',product,'qty',4)));
 if public.register_available_qty(b,product,null,10)<>6 or public.register_available_qty(b,product,branch,10)<>0 then raise exception 'Transit stock incorrect'; end if;
 perform public.finish_register_transfer(tid,true);
 if public.register_available_qty(b,product,branch,10)<>4 then raise exception 'Receiving stock incorrect'; end if;
 begin
   perform public.finish_register_transfer(tid,true); raise exception 'Double receive accepted';
 exception when raise_exception then if sqlerrm='Double receive accepted' then raise; end if; end;
 perform set_config('test.cashier',cashier::text,true);
 insert into public.shift_sessions(id,business_id,user_id,status,opening_float) values(shift,b,cashier,'OPEN',0);
 select till_id into till from public.shift_sessions where id=shift;
 perform set_config('test.cashier','00000000-0000-0000-0000-000000000013',true);
 begin
   insert into public.shift_sessions(id,business_id,user_id,status,opening_float,till_id) values(other_shift,b,auth.uid(),'OPEN',0,till);
   raise exception 'Duplicate till shift accepted';
 exception when unique_violation then null; end;
 perform set_config('test.cashier',cashier::text,true);
 begin
   perform public.process_register_sale(gen_random_uuid(),shift,null,items,'wholesale',10,payments,null,144);
   raise exception 'Teller discount accepted';
 exception when insufficient_privilege then null; end;
 sid:=public.process_register_sale(key,shift,null,items,'wholesale',0,payments,'{"address":"Test address","phone":"0700000000"}',160);
 if (select total from public.sales where id=sid)<>160 or (select register_cash_amount from public.sales where id=sid)<>60
   or (select payment_method from public.sales where id=sid)<>'split' or (select stock from public.products where id=product)<>8
   or public.register_available_qty(b,product,branch,8)<>2 then raise exception 'Split sale or branch stock incorrect'; end if;
 if public.process_register_sale(key,shift,null,items,'wholesale',0,payments,'{"address":"Test address","phone":"0700000000"}',160)<>sid then raise exception 'Replay mismatch'; end if;
 if (public.register_sale_status(key)->>'sale_id')::uuid<>sid or (public.register_sale_status(gen_random_uuid())->>'found')::boolean then raise exception 'Recovery mismatch'; end if;
 begin
   perform public.process_register_sale(gen_random_uuid(),shift,null,jsonb_build_array(jsonb_build_object('product_id',product,'qty',3)),'retail',0,'[{"method":"cash","amount":300}]',null,300);
   raise exception 'Oversold branch';
 exception when raise_exception then if sqlerrm='Oversold branch' then raise; end if; end;
 if (select stock from public.products where id=product)<>8 then raise exception 'Rejected sale reduced stock'; end if;
end $$;
-- Count a branch with a manager after the sale; aggregate and location both change.
do $$
declare b uuid:=public.current_business_id(); product uuid:='00000000-0000-0000-0000-000000000021';
 branch uuid:='00000000-0000-0000-0000-000000000101'; cashier uuid:='00000000-0000-0000-0000-000000000012'; cid uuid;
begin
 update public.profiles set role='manager' where id=cashier;
 perform set_config('test.cashier',cashier::text,true);
 perform public.register_update_delivery((select id from public.sales where cashier_id=cashier and register_delivery is not null limit 1),'out_for_delivery');
 perform public.register_update_delivery((select id from public.sales where cashier_id=cashier and register_delivery is not null limit 1),'completed');
 if not exists(select 1 from public.register_list_deliveries() where status='completed') then raise exception 'Delivery transition incorrect'; end if;
 cid:=public.start_stock_count(b,'Branch count',array[product],cashier);
 if (select system_qty from public.stock_count_items where count_id=cid)<>2 then raise exception 'Wrong location count snapshot'; end if;
 update public.stock_count_items set counted_qty=1 where count_id=cid;
 perform public.finalize_stock_count(cid,cashier);
 if (select stock from public.products where id=product)<>7 or public.register_available_qty(b,product,branch,7)<>1 then raise exception 'Branch count incorrect'; end if;
end $$;
