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
alter table public.product_serials enable row level security;

create table if not exists public.stock_counts (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  name         text not null,
  status       text not null default 'open' check (status in ('open','finalized','cancelled')),
  note         text,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  finalized_at timestamptz,
  finalized_by uuid
);
create table if not exists public.stock_count_items (
  id           uuid primary key default gen_random_uuid(),
  count_id     uuid not null references public.stock_counts(id) on delete cascade,
  business_id  uuid not null references public.businesses(id) on delete cascade,
  product_id   uuid not null references public.products(id) on delete cascade,
  product_name text,
  system_qty   numeric not null default 0,
  counted_qty  numeric check (counted_qty is null or counted_qty >= 0),
  unique (count_id, product_id)
);
create index if not exists stock_counts_business_idx on public.stock_counts (business_id, created_at desc);
create index if not exists stock_count_items_count_idx on public.stock_count_items (count_id);

create or replace function public.start_stock_count(p_business_id uuid, p_name text, p_product_ids uuid[] default null, p_created_by uuid default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  if p_business_id is distinct from current_business_id() then raise exception 'Not your business'; end if;
  if not public.stock_is_manager() then raise exception 'Only an admin or manager can start a stock count'; end if;
  insert into public.stock_counts (business_id, name, created_by)
  values (p_business_id, coalesce(nullif(btrim(p_name), ''), 'Stock count ' || to_char(now(), 'YYYY-MM-DD')), p_created_by)
  returning id into v_id;
  insert into public.stock_count_items (count_id, business_id, product_id, product_name, system_qty)
  select v_id, p_business_id, p.id, p.name, coalesce(p.stock, 0)
    from public.products p
   where p.business_id = p_business_id and not coalesce(p.archived, false)
     and (p_product_ids is null or p.id = any (p_product_ids));
  return v_id;
end $$;
revoke all on function public.start_stock_count(uuid, text, uuid[], uuid) from public, anon;
grant execute on function public.start_stock_count(uuid, text, uuid[], uuid) to authenticated;

create or replace function public.finalize_stock_count(p_count_id uuid, p_user uuid default null)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  c record; r record; v_adj integer := 0; v_short numeric := 0; v_over numeric := 0; v_delta numeric;
begin
  if not public.stock_is_manager() then raise exception 'Only an admin or manager can finalize a stock count'; end if;
  select * into c from public.stock_counts where id = p_count_id and business_id = current_business_id() for update;
  if not found then raise exception 'Stock count not found'; end if;
  if c.status <> 'open' then raise exception 'This count is already %', c.status; end if;
  perform set_config('app.stock_reason', 'count', true);
  perform set_config('app.stock_ref', c.id::text, true);
  for r in select * from public.stock_count_items where count_id = c.id and counted_qty is not null and counted_qty <> system_qty loop
    v_delta := r.counted_qty - r.system_qty;
    update public.products set stock = greatest(0, coalesce(stock, 0) + v_delta) where id = r.product_id and business_id = c.business_id;
    v_adj := v_adj + 1;
    if v_delta < 0 then v_short := v_short + v_delta; else v_over := v_over + v_delta; end if;
  end loop;
  update public.stock_counts set status = 'finalized', finalized_at = now(), finalized_by = p_user where id = c.id;
  return jsonb_build_object('adjusted', v_adj, 'short_units', v_short, 'over_units', v_over);
end $$;
revoke all on function public.finalize_stock_count(uuid, uuid) from public, anon;
grant execute on function public.finalize_stock_count(uuid, uuid) to authenticated;


alter table public.stock_counts enable row level security;
alter table public.stock_count_items enable row level security;
