begin;
alter table public.shift_sessions add column if not exists user_id uuid, add column if not exists status text;
create or replace function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.cashier',true),'')::uuid $$;
create or replace function public.current_business_id() returns uuid language sql as $$ select nullif(current_setting('test.business',true),'')::uuid $$;

do $$
declare
  tenant uuid := '00000000-0000-0000-0000-000000000001';
  foreign_tenant uuid := '00000000-0000-0000-0000-000000000002';
  cashier uuid := gen_random_uuid();
  shift uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  foreign_customer uuid := gen_random_uuid();
  sale_key uuid := gen_random_uuid();
  expired_id uuid;
  grant_data jsonb;
  items jsonb;
  sale uuid;
begin
  perform set_config('test.cashier',cashier::text,true);
  perform set_config('test.business',tenant::text,true);
  insert into public.profiles values(cashier,tenant,'admin');
  insert into public.shift_sessions(id,business_id,user_id,status) values(shift,tenant,cashier,'OPEN');
  insert into public.customers values(foreign_customer,foreign_tenant);
  insert into public.products(id,business_id,price,vat_rate,price_breaks,code,name,unit,stock)
    values(product,tenant,116,.16,'[{"qty":3,"price":290}]','OFFTEST','Offline test','piece',8);
  grant_data := public.issue_offline_pricing(shift);
  items := jsonb_build_array(jsonb_build_object('product_id',product,'qty',3,'version',grant_data->'products'->product::text->>'version'));
  update public.products set price=232,vat_rate=0,price_breaks=null where id=product;

  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',items,289,250,39);
    raise exception 'Tampered totals passed';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,foreign_customer,'cash',items,290,250,40);
    raise exception 'Foreign customer passed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',
      jsonb_set(items,'{0,version}','"0"'),290,250,40);
    raise exception 'Tampered price version passed';
  exception when insufficient_privilege then null;
  end;
  perform set_config('test.business',foreign_tenant::text,true);
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',items,290,250,40);
    raise exception 'Foreign tenant passed';
  exception when insufficient_privilege then null;
  end;
  perform set_config('test.business',tenant::text,true);
  perform set_config('test.cashier',gen_random_uuid()::text,true);
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',items,290,250,40);
    raise exception 'Foreign cashier passed';
  exception when insufficient_privilege then null;
  end;
  perform set_config('test.cashier',cashier::text,true);

  sale := public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',items,290,250,40);
  if public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',items,290,250,40) is distinct from sale
     or (select stock from public.products where id=product) is distinct from 5::numeric
     or not exists(select 1 from public.sale_items where sale_id=sale and qty=3 and vat_rate=.16 and line_total=290)
  then raise exception 'Historical bundle, VAT or idempotency violated'; end if;
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'card',items,290,250,40);
    raise exception 'Modified replay passed';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,gen_random_uuid(),shift,null,'cash',
      jsonb_set(items,'{0,qty}','6'),580,500,80);
    raise exception 'Stock overdraft passed';
  exception when raise_exception then
    if sqlerrm <> 'Insufficient stock' then raise; end if;
  end;
  if (select stock from public.products where id=product) <> 5
    or (select count(*) from public.offline_sale_submissions where cashier_id=cashier) <> 1
  then raise exception 'Rejected sale left financial mutations'; end if;

  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,gen_random_uuid(),shift,null,'cash',items || items,580,500,80);
    raise exception 'Duplicate product lines passed';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,gen_random_uuid(),shift,null,'cash',
      jsonb_set(items,'{0,price}','1'),290,250,40);
    raise exception 'Client-supplied price passed';
  exception when invalid_parameter_value then null;
  end;
  update public.shift_sessions set status='CLOSED' where id=shift;
  begin
    perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,gen_random_uuid(),shift,null,'cash',items,290,250,40);
    raise exception 'Closed shift passed';
  exception when insufficient_privilege then null;
  end;
  if public.sync_authorized_offline_sale((grant_data->>'id')::uuid,sale_key,shift,null,'cash',items,290,250,40) is distinct from sale
  then raise exception 'An acknowledged retry must survive shift closure'; end if;
  update public.shift_sessions set status='OPEN' where id=shift;
  if has_function_privilege('anon','public.issue_offline_pricing(uuid)','execute')
    or has_table_privilege('authenticated','public.offline_pricing_grants','insert')
    or has_table_privilege('authenticated','public.offline_sale_submissions','update')
  then raise exception 'Offline authority privileges are too broad'; end if;

  perform public.sync_authorized_offline_sale((grant_data->>'id')::uuid,gen_random_uuid(),shift,null,'card',
      jsonb_set(items,'{0,qty}','0.5'),58,50,8);
  if (select stock from public.products where id=product) is distinct from 4.5::numeric
  then raise exception 'Fractional sale or card method regression'; end if;

  insert into public.offline_pricing_grants(business_id,cashier_id,shift_id,issued_at,expires_at,versions)
    values(tenant,cashier,shift,now()-interval '2 days',now()-interval '1 day',grant_data->'products') returning id into expired_id;
  begin
    perform public.sync_authorized_offline_sale(expired_id,gen_random_uuid(),shift,null,'cash',items,290,250,40);
    raise exception 'Expired grant passed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.offline_pricing_grants set expires_at=now() where id=expired_id;
    raise exception 'Mutable grant passed';
  exception when raise_exception then
    if sqlerrm not like '%append only%' then raise; end if;
  end;
end $$;
rollback;
