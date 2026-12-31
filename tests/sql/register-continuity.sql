-- Executed twice on an isolated database, before rollback and after commit.
do $test$
declare b uuid:='00000000-0000-0000-0000-000000000001'; u uuid:='00000000-0000-0000-0000-000000000041';
 sh uuid; k uuid:=gen_random_uuid(); sid uuid; items jsonb:='[{"product_id":"00000000-0000-0000-0000-000000000042","qty":1}]';
 grant_data jsonb;
begin
 assert (select count(*) from public.shift_sessions where status='OPEN')=7;
 assert (select count(distinct till_id) from public.shift_sessions where carried_open)=5;
 assert (select count(*) from register_reconciliation.shift_sessions where status='OPEN')=7;
 assert not has_schema_privilege('authenticated','register_reconciliation','usage');
 assert not has_table_privilege('anon','register_reconciliation.sales','select');
 assert (select count(*) from public.stock_counts where status='open')=2;
 perform set_config('test.cashier',u::text,true);
 select id into sh from public.shift_sessions where user_id=u and business_id=b and carried_open limit 1;
 assert sh is not null;
 begin
  insert into public.shift_sessions(id,business_id,user_id,status) values(gen_random_uuid(),b,u,'OPEN');
  raise exception 'opened a second shift';
 exception when unique_violation then null; end;
 sid:=public.process_register_sale(k,sh,null,items,'retail',0,'[{"method":"cash","amount":100}]',null,100);
 assert public.process_register_sale(k,sh,null,items,'retail',0,'[{"method":"cash","amount":100}]',null,100)=sid;
 assert (select count(*) from public.sales where shift_id=sh)=1;
 assert (select stock from public.products where id='00000000-0000-0000-0000-000000000042')=9;
 assert (select stock from register_reconciliation.products where id='00000000-0000-0000-0000-000000000042')=10;
 select cached.grant_data into strict grant_data from cached;
 k:=gen_random_uuid();
 items:=jsonb_set(items,'{0,version}',grant_data->'products'->'00000000-0000-0000-0000-000000000042'->'version');
 sid:=public.sync_authorized_offline_sale((grant_data->>'id')::uuid,k,sh,null,'cash',items,100,100,0);
 assert public.sync_authorized_offline_sale((grant_data->>'id')::uuid,k,sh,null,'cash',items,100,100,0)=sid;
 assert (select stock from public.products where id='00000000-0000-0000-0000-000000000042')=8;
 assert (select count(*) from public.sales where shift_id=sh)=2;
end $test$;
