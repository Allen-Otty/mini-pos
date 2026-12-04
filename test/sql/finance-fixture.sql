-- Extend the disposable entitlement fixture with observed financial columns.
alter table public.businesses add column hours_enabled boolean default false,add column opening_time text,add column closing_time text;
alter table public.sales add column cashier_id uuid,add column customer_id uuid,add column receipt_no text,add column subtotal_excl_vat numeric,add column vat_total numeric,add column total numeric,add column offline_uuid text,add column shift_id uuid,add column mpesa_receipt_no text,add column created_at timestamptz default now();
alter table public.sales add constraint fixture_sale_idempotency unique(business_id,offline_uuid);
alter table public.sale_items add column product_id uuid,add column code text,add column name text,add column qty numeric,add column price numeric,add column vat_rate numeric,add column line_total numeric,add column unit text;
alter table public.products add column code text,add column name text,add column price numeric,add column vat_rate numeric default 0,add column stock numeric default 100,add column cost numeric,add column unit text,add column price_breaks jsonb,add column archived boolean default false,add column track_serials boolean default false,add column track_lots boolean default false;
alter table public.kitchen_tickets add column paid boolean default false,add column status text default 'ready',add column items jsonb,add column sale_id uuid,add column created_at timestamptz default now();
alter table public.shift_sessions add column user_id uuid,add column status text default 'OPEN',add column created_at timestamptz default now();
alter table public.tables add column current_order jsonb default '[]',add column status text default 'free';
grant usage on schema auth to authenticated;
grant select on public.profiles to authenticated;
