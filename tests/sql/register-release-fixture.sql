-- Disposable only, following financial-fixture.sql and sales-fixture.sql.
alter table public.businesses add column active boolean not null default true;
alter table public.profiles add column active boolean not null default true;
alter table public.shift_sessions add column opening_float numeric not null default 0;
alter table public.sales add column created_at timestamptz default now();
alter table public.products add column cost numeric, add column archived boolean not null default false,
 add column track_lots boolean not null default false, add column track_serials boolean not null default false,
 add column reorder_level numeric default 0;
alter table public.audit_log alter column actor_role drop not null;
create function public.is_admin() returns boolean language sql as $$ select false $$;
create function public.stock_is_manager() returns boolean language sql as $$ select true $$;
create table public.product_serials(id uuid default gen_random_uuid(), business_id uuid,product_id uuid,serial_no text,status text,sale_id uuid,received_at timestamptz default now());
