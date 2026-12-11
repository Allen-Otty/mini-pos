create schema auth;
create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
create function public.current_business_id() returns uuid language sql as $$ select null::uuid $$;
alter table public.businesses add column hours_enabled boolean, add column opening_time time, add column closing_time time;
alter table public.sales alter column id set default gen_random_uuid(), add column cashier_id uuid, add column customer_id uuid, add column receipt_no text, add column subtotal_excl_vat numeric, add column vat_total numeric, add column offline_uuid text, add column payment_method text, add column shift_id uuid, add column mpesa_receipt_no text;
alter table public.sales add constraint sales_payment_method_check check(payment_method in ('cash','mpesa','kcb','paystack','airtel'));
create function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb)
returns uuid language sql as $$ select null::uuid $$;
create table public.profiles(id uuid,business_id uuid,role text);
create table public.shift_sessions(id uuid,business_id uuid,user_id uuid,status text);
create table public.customers(id uuid,business_id uuid);
create table public.products(id uuid primary key,business_id uuid,price numeric,vat_rate numeric,price_breaks jsonb,code text,name text,unit text,stock numeric);
create table public.sale_items(sale_id uuid,product_id uuid,code text,name text,qty numeric,price numeric,vat_rate numeric,line_total numeric,unit text);
create table public.audit_log(business_id uuid,actor_id uuid,actor_role text,action text,target_table text,target_id text,details jsonb);
