-- Extend the disposable entitlement fixture with observed financial columns.
alter table public.businesses add column hours_enabled boolean default false,add column opening_time text,add column closing_time text;
alter table public.sales add column cashier_id uuid,add column customer_id uuid,add column receipt_no text,add column subtotal_excl_vat numeric,add column vat_total numeric,add column total numeric,add column offline_uuid text,add column shift_id uuid,add column mpesa_receipt_no text,add column table_id uuid,add column created_at timestamptz default now();
alter table public.sales add constraint fixture_sale_idempotency unique(business_id,offline_uuid);
alter table public.sale_items add column product_id uuid,add column code text,add column name text,add column qty numeric,add column price numeric,add column vat_rate numeric,add column line_total numeric,add column unit text;
alter table public.products add column code text,add column name text,add column price numeric,add column vat_rate numeric default 0,add column stock numeric default 100,add column cost numeric,add column unit text,add column price_breaks jsonb,add column archived boolean default false,add column track_serials boolean default false,add column track_lots boolean default false;
alter table public.kitchen_tickets add column paid boolean default false,add column status text default 'ready',add column items jsonb,add column sale_id uuid,add column created_at timestamptz default now();
alter table public.shift_sessions add column user_id uuid,add column status text default 'OPEN',add column created_at timestamptz default now();
alter table public.tables add column current_order jsonb default '[]',add column status text default 'free';
grant usage on schema auth to authenticated;
grant select on public.profiles to authenticated;

create table public.loans(id uuid primary key,business_id uuid not null,loan_no text,lender text,principal numeric,outstanding numeric,start_date date,status text,created_by uuid,created_at timestamptz default now());
create table public.equity_transactions(id uuid primary key,business_id uuid not null,txn_no text,type text,amount numeric,txn_date date,payment_method text,created_by uuid,created_at timestamptz default now());
create table public.fixed_assets(id uuid primary key,business_id uuid not null,asset_no text,name text,description text,cost numeric,purchase_date date,status text,created_by uuid,created_at timestamptz default now());
create table public.loan_payments(id uuid primary key,business_id uuid not null,loan_id uuid,amount numeric,paid_on date,method text,created_by uuid,created_at timestamptz default now());

create table public.product_lots(id uuid primary key default gen_random_uuid(),business_id uuid not null,product_id uuid not null,expiry_date date,qty_remaining numeric,unit_cost numeric,received_at timestamptz default now());
create table public.product_serials(id uuid primary key default gen_random_uuid(),business_id uuid not null,product_id uuid not null,serial_no text not null,lot_id uuid,status text default 'in_stock',sale_id uuid,unique(business_id,product_id,serial_no));
create table public.stock_movements(id uuid primary key default gen_random_uuid(),business_id uuid,product_id uuid,txid bigint,type text,ref_type text,ref_id text,note text);
create function public.sell_serials(uuid,jsonb) returns integer language sql as $$select 0$$;
