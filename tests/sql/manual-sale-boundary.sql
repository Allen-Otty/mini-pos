begin;
create or replace function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000011'::uuid $$;
create or replace function auth.role() returns text language sql as $$ select 'authenticated'::text $$;
create or replace function public.current_business_id() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
grant usage on schema auth to authenticated;
set local role authenticated;
do $$
declare
  tenant uuid := public.current_business_id();
  cashier uuid := auth.uid();
begin
  begin
    perform public.process_sale(tenant,cashier,'unverified',null,150,0,150,'fake','[]','mpesa',null,'FAKE123456');
    raise exception 'Unverified digital sale was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.process_sale(tenant,cashier,'reserved',null,150,0,150,'authorized:fake','[]','cash');
    raise exception 'Reserved sale key was accepted';
  exception when insufficient_privilege then null;
  end;
  if has_table_privilege(current_user,'public.sales','insert') or
     has_table_privilege(current_user,'public.sale_items','update')
  then raise exception 'Authenticated role can write sales directly'; end if;
  if has_function_privilege(current_user,'public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb)','execute')
  then raise exception 'Old sale overload remains executable'; end if;
  if has_function_privilege(current_user,'public.process_priced_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)','execute')
  then raise exception 'Authenticated role can bypass the payment boundary'; end if;
end $$;
rollback;
