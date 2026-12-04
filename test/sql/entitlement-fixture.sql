-- Disposable synthetic schema, never a production schema or customer data.
-- Seed defaults intentionally exercise older catalog configurations; the separate catalog regression tests current admin configuration.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('fixture.uid',true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('fixture.role',true),''),'authenticated') $$;
create table auth.users(id uuid primary key);
create table public.businesses(id uuid primary key,owner_id uuid,active boolean default true,subscription_plan text default 'Free',subscription_status text default 'free',subscription_started_at timestamptz,subscription_renews_at timestamptz,extra_tellers int default 0,extra_branches int default 0,extra_products int default 0,feature_overrides jsonb default '{}');
create table public.profiles(id uuid primary key,business_id uuid,role text,active boolean default true);
create function public.current_business_id() returns uuid language sql stable security definer set search_path=pg_catalog,public as $$ select business_id from public.profiles where id=auth.uid() $$;
create function public.is_platform_admin() returns boolean language sql stable as $$ select coalesce(current_setting('fixture.platform',true)='yes',false) $$;
create table public.plan_definitions(plan text primary key,active boolean default true,price_monthly numeric,price_yearly numeric,max_tellers int,max_branches int,max_products int,flags jsonb);
insert into public.plan_definitions values
 ('Free',true,0,0,0,1,5,'{"cashSales":true,"offlineStorage":true,"customers":true,"teamAccounts":false,"invoicing":false,"mpesaStk":false}'),
 ('Core',true,999,9999,2,1,null,'{"cashSales":true,"teamAccounts":true,"mpesaStk":true,"invoicing":false}'),
 ('Control',true,1999,19999,5,3,null,'{"cashSales":true,"teamAccounts":true,"mpesaStk":true,"invoicing":true}'),
 ('Core Group',true,3999,39999,null,5,null,'{"cashSales":true,"teamAccounts":true,"mpesaStk":true,"invoicing":true}'),
 ('Control Group',true,7999,79999,null,null,null,'{"cashSales":true,"teamAccounts":true,"mpesaStk":true,"invoicing":true}');
create table public.sales(id uuid primary key default gen_random_uuid(),business_id uuid,payment_method text default 'cash');
create table public.sale_items(id uuid primary key default gen_random_uuid(),sale_id uuid);
create table public.products(id uuid primary key default gen_random_uuid(),business_id uuid);
create table public.branches(id uuid primary key default gen_random_uuid(),business_id uuid,active boolean default true);
do $$ declare t text; begin
 foreach t in array array['expenses','customers','tables','kitchen_tickets','shift_sessions','customer_invoices','customer_invoice_items','customer_invoice_payments','suppliers','purchase_orders','supplier_payments','stock_counts','stock_count_items','stock_transfers','stock_transfer_items'] loop
 execute format('create table public.%I(id uuid primary key default gen_random_uuid(),business_id uuid)',t);
 end loop;
end $$;
create table public.subscription_claims(id uuid primary key default gen_random_uuid(),business_id uuid,submitted_by uuid,plan text,billing text,branches int default 1,amount numeric,phone text,mpesa_code text,status text default 'pending',reviewer_note text,reviewed_at timestamptz,created_at timestamptz default now());
alter table public.subscription_claims enable row level security;
create table public.audit_log(business_id uuid,actor_id uuid,actor_role text,action text,target_table text,target_id text,details jsonb);
alter table public.plan_definitions add column updated_at timestamptz default now();
-- Actual payment migration is loaded by the CI workflow, not a mock implementation.

-- Captured production RPC return contract: CREATE OR REPLACE cannot change it.
create function public.cancel_pending_plan() returns void language plpgsql as $$ begin return; end $$;
