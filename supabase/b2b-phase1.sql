-- Dogo B2B phase 1 (review and stage as a Supabase migration; NOT applied to any project).
-- New objects only. Reads existing public.businesses, profiles, products, suppliers, purchase_orders.
-- Writes also reserve and restore linked POS stock on order acceptance/cancellation.
begin;

create schema if not exists b2b_private;
revoke all on schema b2b_private from public;
grant usage on schema b2b_private to authenticated,service_role;
create table b2b_private.business_authorizations (
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (business_id,user_id)
);
alter table b2b_private.business_authorizations enable row level security;
revoke all on b2b_private.business_authorizations from public,anon,authenticated;


-- ---------------------------------------------------------------------------------------------
-- Sellers: Dogo shops (business_id set) or outside suppliers (business_id null). Admin approves.
-- ---------------------------------------------------------------------------------------------
create table public.b2b_sellers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid unique references public.businesses(id) on delete restrict,
  kind text not null check (kind in ('dogo_shop','external')),
  name text not null check (char_length(name) between 2 and 120),
  phone text not null check (phone ~ '^254[17][0-9]{8}$'),
  town text not null default '' check (char_length(town) <= 100),
  about text not null default '' check (char_length(about) <= 600),
  min_order_value numeric(12,2) not null default 0 check (min_order_value >= 0),
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  status text not null default 'pending' check (status in ('pending','approved','suspended')),
  created_by uuid not null default auth.uid(),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'dogo_shop') = (business_id is not null))
);
create unique index b2b_external_application_one_per_user on public.b2b_sellers(created_by) where kind='external';
create table public.b2b_seller_members (
  seller_id uuid not null references public.b2b_sellers(id) on delete cascade,
  user_id uuid not null,
  primary key (seller_id, user_id)
);

create function b2b_private.platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.platform_admins where user_id = auth.uid() and is_primary_owner);
$$;
create function b2b_private.buyer_manager(bid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists (
   select 1 from b2b_private.business_authorizations a
   join public.profiles p on p.id=a.user_id and p.business_id=a.business_id
   join public.businesses b on b.id=a.business_id
   where a.business_id=bid and a.user_id=auth.uid() and p.active
     and p.role in ('admin','manager') and b.active
 );
$$;
create function b2b_private.seller_manager(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists (
   select 1 from public.b2b_sellers s where s.id=sid and (
     (s.business_id is not null and b2b_private.buyer_manager(s.business_id))
     or (s.kind='external' and exists (
       select 1 from public.b2b_seller_members m join auth.users u on u.id=m.user_id
       where m.seller_id=s.id and m.user_id=auth.uid() and u.email_confirmed_at is not null
     ))
   )
 );
$$;
create function b2b_private.seller_available(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.b2b_sellers s where s.id=sid and s.status='approved'
 and (s.kind='external' or exists(select 1 from public.businesses b where b.id=s.business_id and b.active)));
$$;
create function b2b_private.verified_buyer() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from b2b_private.business_authorizations a where a.user_id=auth.uid() and b2b_private.buyer_manager(a.business_id));
$$;
revoke all on function b2b_private.platform_admin(), b2b_private.seller_manager(uuid), b2b_private.buyer_manager(uuid), b2b_private.seller_available(uuid),b2b_private.verified_buyer() from public, anon, authenticated;
grant execute on function b2b_private.platform_admin(), b2b_private.seller_manager(uuid), b2b_private.buyer_manager(uuid), b2b_private.seller_available(uuid),b2b_private.verified_buyer() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Wholesale catalogue, price tiers
-- ---------------------------------------------------------------------------------------------
create table public.b2b_items (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.b2b_sellers(id) on delete cascade,
  product_id uuid references public.products(id) on delete restrict,
  stock_units_per_unit numeric(12,3) not null default 1 check(stock_units_per_unit>0),
  sku text not null default '' check (char_length(sku) <= 60),
  name text not null check (char_length(name) between 1 and 160),
  category text not null default '' check (char_length(category) <= 80),
  unit text not null default 'pc' check (char_length(unit) <= 30),
  pack_size text not null default '' check (char_length(pack_size) <= 60),
  moq numeric(12,3) not null default 1 check (moq > 0),
  available_qty numeric(12,3) check (available_qty is null or available_qty >= 0), -- null = make to order
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index b2b_product_link_unique on public.b2b_items(seller_id,product_id) where product_id is not null;
create index b2b_items_seller_idx on public.b2b_items (seller_id, active);
create table public.b2b_price_tiers (
  item_id uuid not null references public.b2b_items(id) on delete cascade,
  min_qty numeric(12,3) not null check (min_qty > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  primary key (item_id, min_qty)
);

-- Credit terms a seller grants a specific buyer shop
create table public.b2b_credit_terms (
  seller_id uuid not null references public.b2b_sellers(id) on delete cascade,
  buyer_business_id uuid not null references public.businesses(id) on delete cascade,
  credit_limit numeric(12,2) not null check (credit_limit >= 0),
  terms_days integer not null default 14 check (terms_days between 1 and 120),
  enabled boolean not null default true,
  primary key (seller_id, buyer_business_id)
);

-- ---------------------------------------------------------------------------------------------
-- Orders, items, tracking events, payments
-- ---------------------------------------------------------------------------------------------
create sequence public.b2b_order_seq;
create table public.b2b_orders (
  id uuid primary key default gen_random_uuid(),
  ref_no text not null unique default ('B2B-' || to_char(now(), 'YYMM') || '-' || nextval('public.b2b_order_seq')::text),
  seller_id uuid not null references public.b2b_sellers(id),
  buyer_business_id uuid not null references public.businesses(id),
  buyer_name text not null default '',
  request_id uuid not null,
  request_payload jsonb not null,
  unique(buyer_business_id,request_id),
  status text not null default 'placed' check (status in ('placed','accepted','rejected','packed','dispatched','delivered','cancelled')),
  payment_terms text not null check (payment_terms in ('prepaid','credit')),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  total numeric(12,2) not null check (total >= 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','part-paid','paid')),
  due_date date,
  delivery_address text not null check (char_length(delivery_address) between 3 and 300),
  delivery_note text not null default '' check (char_length(delivery_note) <= 300),
  expected_date date,
  buyer_po_id uuid references public.purchase_orders(id) on delete restrict,
  received_at timestamptz,
  check(total=subtotal+delivery_fee and paid_amount<=total),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index b2b_orders_seller_idx on public.b2b_orders (seller_id, created_at desc);
create index b2b_orders_buyer_idx on public.b2b_orders (buyer_business_id, created_at desc);
create table public.b2b_order_items (
  order_id uuid not null references public.b2b_orders(id) on delete cascade,
  item_id uuid not null references public.b2b_items(id),
  name text not null,
  unit text not null,
  qty numeric(12,3) not null check (qty > 0),
  received_qty numeric(12,3) not null default 0 check(received_qty>=0 and received_qty<=qty),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  external_reserved boolean not null default false,
  seller_product_id uuid references public.products(id) on delete restrict,
  stock_units_per_unit numeric(12,3) not null default 1,
  total numeric(12,2) not null check (total >= 0),
  primary key (order_id, item_id)
);
create table public.b2b_order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.b2b_orders(id) on delete cascade,
  status text not null,
  note text not null default '' check (char_length(note) <= 300),
  actor uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index b2b_order_events_order_idx on public.b2b_order_events (order_id, id);
create table public.b2b_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.b2b_orders(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('M-Pesa','Bank','Cash','Other')),
  reference text not null check (char_length(reference) between 1 and 80),
  confirmed boolean not null default false,
  confirmation_note text,
  rejected_at timestamptz,
  confirmed_by uuid,
  confirmed_at timestamptz,
  recorded_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index b2b_payment_reference_unique on public.b2b_payments(method,lower(reference));
-- Remembers which of the buyer's own products a seller item maps to, for receiving into stock
create table public.b2b_buyer_item_map (
  buyer_business_id uuid not null references public.businesses(id) on delete cascade,
  item_id uuid not null references public.b2b_items(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  units_per_order_unit numeric(12,3) not null default 1 check(units_per_order_unit>0),
  primary key (buyer_business_id, item_id)
);

create table public.b2b_receipts(
 id uuid primary key, order_id uuid not null references public.b2b_orders(id) on delete restrict,
 payload jsonb not null, purchase_order_id uuid not null references public.purchase_orders(id) on delete restrict,
 received_by uuid not null, created_at timestamptz not null default now()
);
create table public.b2b_disputes(
 id uuid primary key default gen_random_uuid(),order_id uuid not null references public.b2b_orders(id) on delete restrict,
 opened_by uuid not null,reason text not null check(char_length(reason) between 10 and 600),status text not null default 'open' check(status in ('open','resolved')),
 created_at timestamptz not null default now()
);
alter table public.b2b_receipts enable row level security;
alter table public.b2b_disputes enable row level security;
revoke all on public.b2b_receipts,public.b2b_disputes from public,anon,authenticated;
grant select on public.b2b_receipts,public.b2b_disputes to authenticated;
create policy b2b_receipts_read on public.b2b_receipts for select to authenticated using(exists(select 1 from public.b2b_orders o where o.id=order_id));
create policy b2b_disputes_read on public.b2b_disputes for select to authenticated using(exists(select 1 from public.b2b_orders o where o.id=order_id));
create function b2b_private.b2b_open_dispute(p_order uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare o public.b2b_orders; v_id uuid;
begin
 select * into strict o from public.b2b_orders where id=p_order for update;
 if not (b2b_private.buyer_manager(o.buyer_business_id) or b2b_private.seller_manager(o.seller_id)) then raise exception 'Not allowed'; end if;
 insert into public.b2b_disputes(order_id,opened_by,reason) values(o.id,auth.uid(),trim(p_reason)) returning id into v_id;
 insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,'Dispute opened. Manual review required.');
 return v_id;
end $$;
revoke all on function b2b_private.b2b_open_dispute(uuid,text) from public,anon,authenticated;
grant execute on function b2b_private.b2b_open_dispute(uuid,text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Row level security. Clients may read what they are entitled to; every change to sellers' status,
-- orders, events and payments goes through the functions below, never through direct writes.
-- ---------------------------------------------------------------------------------------------
alter table public.b2b_sellers enable row level security;
alter table public.b2b_seller_members enable row level security;
alter table public.b2b_items enable row level security;
alter table public.b2b_price_tiers enable row level security;
alter table public.b2b_credit_terms enable row level security;
alter table public.b2b_orders enable row level security;
alter table public.b2b_order_items enable row level security;
alter table public.b2b_order_events enable row level security;
alter table public.b2b_payments enable row level security;
alter table public.b2b_buyer_item_map enable row level security;
revoke all on public.b2b_sellers, public.b2b_seller_members, public.b2b_items, public.b2b_price_tiers, public.b2b_credit_terms,
  public.b2b_orders, public.b2b_order_items, public.b2b_order_events, public.b2b_payments, public.b2b_buyer_item_map from public, anon, authenticated;
grant select on public.b2b_sellers, public.b2b_seller_members, public.b2b_items, public.b2b_price_tiers, public.b2b_credit_terms,
  public.b2b_orders, public.b2b_order_items, public.b2b_order_events, public.b2b_payments, public.b2b_buyer_item_map to authenticated;
grant update (name, phone, town, about, min_order_value, delivery_fee) on public.b2b_sellers to authenticated;
grant update(active) on public.b2b_items to authenticated;
grant insert, update, delete on public.b2b_credit_terms to authenticated;

create policy sellers_read on public.b2b_sellers for select to authenticated
  using ((b2b_private.verified_buyer() and b2b_private.seller_available(id)) or b2b_private.seller_manager(id) or b2b_private.platform_admin());
create policy sellers_update on public.b2b_sellers for update to authenticated
  using (b2b_private.seller_manager(id)) with check (b2b_private.seller_manager(id));
create policy members_read on public.b2b_seller_members for select to authenticated
  using (user_id = auth.uid() or b2b_private.platform_admin());

create policy items_read on public.b2b_items for select to authenticated
  using (b2b_private.seller_manager(seller_id) or b2b_private.platform_admin()
         or (active and b2b_private.verified_buyer() and b2b_private.seller_available(seller_id)));
create policy items_write on public.b2b_items for all to authenticated
  using (b2b_private.seller_manager(seller_id)) with check (b2b_private.seller_manager(seller_id));
create policy tiers_read on public.b2b_price_tiers for select to authenticated
  using (exists (select 1 from public.b2b_items i where i.id = item_id));          -- inherits the items policy
create policy tiers_write on public.b2b_price_tiers for all to authenticated
  using (exists (select 1 from public.b2b_items i where i.id = item_id and b2b_private.seller_manager(i.seller_id)))
  with check (exists (select 1 from public.b2b_items i where i.id = item_id and b2b_private.seller_manager(i.seller_id)));

create policy credit_read on public.b2b_credit_terms for select to authenticated
  using (b2b_private.seller_manager(seller_id) or b2b_private.buyer_manager(buyer_business_id));
create policy credit_write on public.b2b_credit_terms for all to authenticated
  using (b2b_private.seller_manager(seller_id)) with check (b2b_private.seller_manager(seller_id));

create policy orders_read on public.b2b_orders for select to authenticated
  using (b2b_private.seller_manager(seller_id) or b2b_private.buyer_manager(buyer_business_id) or b2b_private.platform_admin());
create policy order_items_read on public.b2b_order_items for select to authenticated
  using (exists (select 1 from public.b2b_orders o where o.id = order_id));       -- inherits the orders policy
create policy events_read on public.b2b_order_events for select to authenticated
  using (exists (select 1 from public.b2b_orders o where o.id = order_id));
create policy payments_read on public.b2b_payments for select to authenticated
  using (exists (select 1 from public.b2b_orders o where o.id = order_id));
create policy itemmap_read on public.b2b_buyer_item_map for select to authenticated
  using (b2b_private.buyer_manager(buyer_business_id));

-- ---------------------------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------------------------
-- Platform owner provisions one verified, active POS identity. No self-service role grant.
create function b2b_private.b2b_authorize_business(p_business uuid,p_email text,p_enable boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) then raise exception 'Platform owner only'; end if;
 if p_enable is null or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'A review reason is required'; end if;
 select p.id into strict v_user from public.profiles p join auth.users u on u.id=p.id
 where p.business_id=p_business and lower(u.email)=lower(trim(p_email))
 and (not p_enable or (p.active and p.role in ('admin','manager') and exists(select 1 from public.businesses b where b.id=p_business and b.active)));
 if p_enable then
 insert into b2b_private.business_authorizations values(p_business,v_user) on conflict do nothing;
 else delete from b2b_private.business_authorizations where business_id=p_business and user_id=v_user; end if;
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(p_business,auth.uid(),'super_admin','b2b.authorization',jsonb_build_object('user_id',v_user,'enabled',p_enable,'reason',p_reason));
end $$;

create function b2b_private.b2b_save_item(p_seller uuid,p_item uuid,p_product uuid,p_name text,p_unit text,p_pack text,p_moq numeric,p_available numeric,p_factor numeric,p_tiers jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare s public.b2b_sellers; v_id uuid; t jsonb;
begin
 if not b2b_private.seller_manager(p_seller) then raise exception 'Not allowed'; end if;
 select * into strict s from public.b2b_sellers where id=p_seller for update;
 if s.status='suspended' then raise exception 'Seller suspended'; end if;
 if jsonb_typeof(p_tiers) is distinct from 'array' or jsonb_array_length(p_tiers) not between 1 and 20 then raise exception 'Add 1–20 tiers'; end if;
 if p_moq is null or p_moq::text in ('NaN','Infinity','-Infinity') or p_moq<=0 or p_moq<>round(p_moq,3) or p_factor is null or p_factor::text in ('NaN','Infinity','-Infinity') or p_factor<=0 or p_factor<>round(p_factor,3) then raise exception 'Invalid quantity'; end if;
 if s.kind='dogo_shop' then
  if p_product is null or not exists(select 1 from public.products p where p.id=p_product and p.business_id=s.business_id and not p.archived and not coalesce(p.track_lots,false) and not coalesce(p.track_serials,false) and coalesce(p.item_type,'product')<>'service') then
   raise exception 'Select an eligible stock product belonging to this shop; tracked products need the dedicated receiving flow';
  end if;
  p_available:=null;
 elsif p_product is not null then raise exception 'External supplier cannot link POS products'; end if;
 if p_item is null then
  insert into public.b2b_items(seller_id,product_id,name,unit,pack_size,moq,available_qty,stock_units_per_unit,active)
   values(p_seller,p_product,p_name,p_unit,p_pack,p_moq,p_available,p_factor,false) returning id into v_id;
 else
  perform 1 from public.b2b_items where id=p_item and seller_id=p_seller for update;
  if exists(select 1 from public.b2b_order_items oi join public.b2b_orders o on o.id=oi.order_id where oi.item_id=p_item and o.status in ('accepted','packed','dispatched')) then raise exception 'Resolve active orders before editing this item'; end if;
  update public.b2b_items set name=p_name,unit=p_unit,pack_size=p_pack,moq=p_moq,available_qty=p_available,
    stock_units_per_unit=p_factor,active=false
  where id=p_item and seller_id=p_seller and product_id is not distinct from p_product returning id into v_id;
  if v_id is null then raise exception 'Item not found or product link changed'; end if;
  delete from public.b2b_price_tiers where item_id=v_id;
 end if;
 for t in select value from jsonb_array_elements(p_tiers) loop
  if t->>'min_qty' in ('NaN','Infinity','-Infinity') or t->>'unit_price' in ('NaN','Infinity','-Infinity') or (t->>'min_qty')::numeric is null or (t->>'unit_price')::numeric is null or (t->>'min_qty')::numeric<>round((t->>'min_qty')::numeric,3) or (t->>'unit_price')::numeric<>round((t->>'unit_price')::numeric,2) then raise exception 'Invalid tier precision'; end if;
  insert into public.b2b_price_tiers(item_id,min_qty,unit_price) values(v_id,(t->>'min_qty')::numeric,(t->>'unit_price')::numeric);
 end loop;
 if not exists(select 1 from public.b2b_price_tiers where item_id=v_id and min_qty<=p_moq) then raise exception 'A price tier must cover the minimum order'; end if;
 return v_id;
end $$;

-- Apply to sell. Dogo shops are linked to their business; outside suppliers are created without one.
create function b2b_private.b2b_register_seller(p_name text, p_phone text, p_town text, p_about text, p_dogo_shop boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_dogo_shop then
    if not b2b_private.buyer_manager(public.current_business_id()) then raise exception 'Only a business admin or manager can apply'; end if;
    insert into public.b2b_sellers(business_id, kind, name, phone, town, about)
      values (public.current_business_id(), 'dogo_shop', p_name, p_phone, coalesce(p_town, ''), coalesce(p_about, '')) returning id into v_id;
  else
    if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null)
       or exists(select 1 from public.profiles where id=auth.uid() and business_id is not null) then raise exception 'Verified external supplier account required'; end if;
    insert into public.b2b_sellers(kind, name, phone, town, about)
      values ('external', p_name, p_phone, coalesce(p_town, ''), coalesce(p_about, '')) returning id into v_id;
  end if;
  if not p_dogo_shop then insert into public.b2b_seller_members(seller_id, user_id) values (v_id, auth.uid()); end if;
  return v_id;
end $$;

-- Platform admin approves or suspends a seller
create function b2b_private.b2b_set_seller_status(p_seller uuid, p_status text,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not b2b_private.platform_admin() then raise exception 'Platform admins only'; end if;
  if p_status not in ('pending','approved','suspended') then raise exception 'Invalid status'; end if;
  if char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'A verification or suspension reason is required'; end if;
  update public.b2b_sellers set status=p_status,reviewed_at=now()
  where id=p_seller and (p_status<>'approved' or business_id is null or exists(select 1 from public.businesses b where b.id=business_id and b.active));
  if not found then raise exception 'Seller unavailable'; end if;
  insert into public.audit_log(business_id, actor_id, actor_role, action, details)
    select s.business_id, auth.uid(), 'super_admin', 'b2b.seller.' || p_status, jsonb_build_object('seller_id', s.id, 'name', s.name,'reason',p_reason)
    from public.b2b_sellers s where s.id = p_seller;
end $$;

-- Server-priced order placement. The client sends item ids and quantities only.
create function b2b_private.b2b_place_order(p_seller uuid, p_items jsonb, p_terms text, p_address text, p_note text,p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_buyer uuid := public.current_business_id();
  s public.b2b_sellers; it jsonb; v_item public.b2b_items; v_qty numeric; v_price numeric;
  v_sub numeric := 0; v_order uuid; v_credit public.b2b_credit_terms; v_open numeric; v_due date;
  v_lines jsonb := '[]'::jsonb; v_req jsonb; existing public.b2b_orders; v_live numeric;
begin
  if not b2b_private.buyer_manager(v_buyer) then raise exception 'Only a business admin or manager can order'; end if;
  if p_request_id is null then raise exception 'Request ID required'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then raise exception 'Add 1 to 100 items'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'item_id')::uuid having count(*)>1) then raise exception 'Duplicate item'; end if;
  v_req:=jsonb_build_object('seller',p_seller,'items',p_items,'terms',p_terms,'address',p_address,'note',p_note);
  -- Serialize same buyer/request retries independently of the cart.
  perform pg_advisory_xact_lock(hashtextextended(v_buyer::text||p_request_id::text,0));
  select * into existing from public.b2b_orders where buyer_business_id=v_buyer and request_id=p_request_id;
  if found then if existing.request_payload<>v_req then raise exception 'Request ID already used for different details'; end if; return existing.id; end if;
  select * into s from public.b2b_sellers where id = p_seller and b2b_private.seller_available(id) for share;
  if not found then raise exception 'Seller is not available'; end if;
  if s.business_id is not null and s.business_id = v_buyer then raise exception 'You cannot order from your own shop'; end if;
  if p_terms not in ('prepaid','credit') then raise exception 'Invalid payment terms'; end if;


  for it in select value from jsonb_array_elements(p_items) order by (value->>'item_id')::uuid loop
    v_qty := (it->>'qty')::numeric;
    select * into v_item from public.b2b_items where id = (it->>'item_id')::uuid and seller_id = p_seller and active for update;
    if not found then raise exception 'An item is no longer available'; end if;
    if v_qty is null or v_qty::text in ('NaN','Infinity','-Infinity') or v_qty>1000000 or v_qty<>round(v_qty,3) or v_qty < v_item.moq then raise exception 'Minimum order for % is %', v_item.name, v_item.moq; end if;
    if v_item.available_qty is not null and v_qty > v_item.available_qty then raise exception 'Only % of % available', v_item.available_qty, v_item.name; end if;
    if v_item.product_id is not null then
      select stock into v_live from public.products where id=v_item.product_id and business_id=s.business_id and not archived and not coalesce(track_lots,false) and not coalesce(track_serials,false);
      if not found or v_live is null or v_live<v_qty*v_item.stock_units_per_unit then raise exception 'POS stock unavailable'; end if;
    end if;
    select unit_price into v_price from public.b2b_price_tiers where item_id = v_item.id and min_qty <= v_qty order by min_qty desc limit 1;
    if v_price is null then raise exception '% has no price for this quantity', v_item.name; end if;
    v_sub := v_sub + round(v_qty * v_price, 2);
    v_lines := v_lines || jsonb_build_object('item_id', v_item.id, 'name', v_item.name, 'unit', v_item.unit, 'qty', v_qty, 'price', v_price,'product_id',v_item.product_id,'factor',v_item.stock_units_per_unit);
  end loop;
  if v_sub < s.min_order_value then raise exception 'Minimum order value is KES %', s.min_order_value; end if;

  if p_terms = 'credit' then
    select * into v_credit from public.b2b_credit_terms where seller_id = p_seller and buyer_business_id = v_buyer and enabled for update;
    if not found then raise exception 'This seller has not given you credit'; end if;
    select coalesce(sum(total - paid_amount), 0) into v_open from public.b2b_orders
      where seller_id = p_seller and buyer_business_id = v_buyer and status not in ('rejected','cancelled') and payment_status <> 'paid';
    if v_open + v_sub + s.delivery_fee > v_credit.credit_limit then raise exception 'This order exceeds your credit limit'; end if;
    v_due := current_date + v_credit.terms_days;
  end if;

  insert into public.b2b_orders(seller_id, buyer_business_id, buyer_name,request_id,request_payload, payment_terms, subtotal, delivery_fee, total, due_date, delivery_address, delivery_note)
    values (p_seller, v_buyer, coalesce((select name from public.businesses where id = v_buyer), ''),p_request_id,v_req, p_terms, v_sub, s.delivery_fee, v_sub + s.delivery_fee, v_due, p_address, coalesce(p_note, ''))
    returning id into v_order;
  insert into public.b2b_order_items(order_id, item_id, name, unit, qty, unit_price,seller_product_id,stock_units_per_unit,total)
    select v_order, (l->>'item_id')::uuid, l->>'name', l->>'unit', (l->>'qty')::numeric, (l->>'price')::numeric,(l->>'product_id')::uuid,(l->>'factor')::numeric,round((l->>'qty')::numeric * (l->>'price')::numeric, 2)
    from jsonb_array_elements(v_lines) l;
  insert into public.b2b_order_events(order_id, status, note) values (v_order, 'placed', 'Order placed by buyer');
  return v_order;
end $$;

-- Seller moves an order forward. Stock availability is deducted on acceptance and restored on cancellation.
create function b2b_private.b2b_update_order(p_order uuid, p_status text, p_note text, p_expected date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.b2b_orders; ok boolean; s public.b2b_sellers; r record; available numeric;
begin
  select * into o from public.b2b_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if p_status = 'cancelled' then
    if not (b2b_private.buyer_manager(o.buyer_business_id) or b2b_private.seller_manager(o.seller_id)) then raise exception 'Not allowed'; end if;
    ok := o.status in ('placed','accepted');
  else
    if not b2b_private.seller_manager(o.seller_id) then raise exception 'Only the seller can do this'; end if;
    ok := (o.status, p_status) in (('placed','accepted'),('placed','rejected'),('accepted','packed'),('packed','dispatched'),('dispatched','delivered'));
  end if;
  if not coalesce(ok,false) then raise exception 'Cannot move an order from % to %', o.status, p_status; end if;
  select * into strict s from public.b2b_sellers where id=o.seller_id for share;
  if p_status in ('accepted','packed','dispatched') and not b2b_private.seller_available(s.id) then raise exception 'Seller suspended or inactive'; end if;
  if p_status='dispatched' and o.payment_terms='prepaid' and o.paid_amount<o.total then raise exception 'Prepaid order requires verified full payment'; end if;
  if p_status in ('cancelled','rejected') and (o.paid_amount>0 or exists(select 1 from public.b2b_payment_attempts where order_id=o.id and status in ('initiating','pending','review','success','reversed')) or exists(select 1 from public.b2b_payments where order_id=o.id and rejected_at is null and not confirmed)) then raise exception 'Resolve payments before cancellation'; end if;

  if p_status = 'accepted' or (p_status='cancelled' and o.status='accepted') then
    perform set_config('app.stock_reason','adjustment',true);
    perform set_config('app.stock_ref',o.id::text,true);
    for r in select oi.*,i.seller_id,i.active,i.product_id,i.stock_units_per_unit current_factor
      from public.b2b_order_items oi join public.b2b_items i on i.id=oi.item_id
      where oi.order_id=o.id order by oi.seller_product_id nulls last,oi.item_id for update of i
    loop
      if r.seller_id<>o.seller_id then raise exception 'Seller mismatch'; end if;
      if p_status='accepted' and (not r.active or r.product_id is distinct from r.seller_product_id or r.current_factor<>r.stock_units_per_unit) then raise exception 'Catalogue changed; review the order'; end if;
      if r.seller_product_id is not null then
        select stock into available from public.products where id=r.seller_product_id and business_id=s.business_id
          and (p_status='cancelled' or (not archived and not coalesce(track_lots,false) and not coalesce(track_serials,false))) for update;
        if not found or available is null then raise exception 'Seller stock unavailable'; end if;
        if p_status='accepted' and available<r.qty*r.stock_units_per_unit then raise exception 'Not enough stock to accept this order'; end if;
        update public.products set stock=stock+(case when p_status='accepted' then -1 else 1 end)*r.qty*r.stock_units_per_unit
          where id=r.seller_product_id and business_id=s.business_id;
      else
        select available_qty into available from public.b2b_items where id=r.item_id;
        if p_status='cancelled' and not r.external_reserved then continue; end if;
        if available is not null then
          if p_status='accepted' and available<r.qty then raise exception 'Not enough stock to accept this order'; end if;
          update public.b2b_items set available_qty=available+(case when p_status='accepted' then -1 else 1 end)*r.qty where id=r.item_id;
          update public.b2b_order_items set external_reserved=(p_status='accepted') where order_id=o.id and item_id=r.item_id;
        end if;
      end if;
    end loop;
  end if;
  update public.b2b_orders set status = p_status, expected_date = coalesce(p_expected, expected_date) where id = o.id;
  insert into public.b2b_order_events(order_id, status, note) values (o.id, p_status, coalesce(p_note, ''));
end $$;

-- Buyer records a payment they made; the seller confirms it. Only confirmed money counts.
create function b2b_private.b2b_record_payment(p_order uuid, p_amount numeric, p_method text, p_reference text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.b2b_orders; v_id uuid;
begin
  select * into o from public.b2b_orders where id = p_order for update;
  if not found or not b2b_private.buyer_manager(o.buyer_business_id) then raise exception 'Not allowed'; end if;
  if o.status in ('rejected','cancelled') then raise exception 'This order is closed'; end if;
  if exists(select 1 from public.b2b_payment_attempts where order_id=o.id and status in ('initiating','pending','review','success','reversed')) then raise exception 'Resolve provider payment first'; end if;
  if char_length(trim(coalesce(p_reference,''))) not between 1 and 80 then raise exception 'A unique payment reference is required'; end if;
  if p_amount is null or p_amount<>round(p_amount,2) or p_amount <= 0 or p_amount > o.total - o.paid_amount - coalesce((select sum(amount) from public.b2b_payments where order_id=o.id and not confirmed and rejected_at is null),0) then raise exception 'Amount must be between 0 and the balance'; end if;
  insert into public.b2b_payments(order_id, amount, method, reference) values (p_order, p_amount, p_method, trim(p_reference)) returning id into v_id;
  insert into public.b2b_order_events(order_id, status, note) values (p_order, o.status, 'Buyer reported a payment of KES ' || p_amount);
  return v_id;
end $$;

create function b2b_private.b2b_confirm_payment(p_payment uuid,p_evidence text)
returns void language plpgsql security definer set search_path = '' as $$
declare pay public.b2b_payments; o public.b2b_orders; v_paid numeric;
begin
  select * into pay from public.b2b_payments where id=p_payment;
  if not found then raise exception 'Payment not found'; end if;
  select * into o from public.b2b_orders where id=pay.order_id for update;
  select * into pay from public.b2b_payments where id=p_payment for update;
  if pay.confirmed or pay.rejected_at is not null then raise exception 'Payment already processed'; end if;
  if o.status in ('cancelled','rejected') then raise exception 'Order closed'; end if;
  if char_length(trim(coalesce(p_evidence,''))) not between 8 and 300 then raise exception 'Record independent payment evidence'; end if;
  if not b2b_private.seller_manager(o.seller_id) then raise exception 'Only the seller can confirm payments'; end if;
  if o.paid_amount + pay.amount > o.total then raise exception 'Payment is larger than the balance'; end if;
  update public.b2b_payments set confirmed=true,confirmed_by=auth.uid(),confirmed_at=now(),confirmation_note=p_evidence where id=p_payment;
  v_paid := o.paid_amount + pay.amount;
  update public.b2b_orders set paid_amount = v_paid, payment_status = case when v_paid >= total then 'paid' else 'part-paid' end where id = o.id;
  if o.buyer_po_id is not null then
    update public.purchase_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'Paid' else 'Part-paid' end where id=o.buyer_po_id and business_id=o.buyer_business_id;
  end if;
  insert into public.b2b_order_events(order_id, status, note) values (o.id, o.status, 'Seller manually verified KES ' || pay.amount);
end $$;

-- Buyer receives a delivered order into their own stock. A purchase order is created and stock is received through
-- the existing receive_stock function, so cost history, lots and the stock ledger stay consistent.
-- p_map: [{ "item_id": uuid, "product_id": uuid }]
create function b2b_private.b2b_receive_order(p_order uuid,p_map jsonb,p_receipt_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare o public.b2b_orders; s public.b2b_sellers; v_sup uuid; v_po uuid; r record; m jsonb; v_prod uuid; v_items jsonb:='[]'; v_po_items jsonb:='[]'; q numeric; factor numeric; cost numeric; v_previous public.b2b_receipts; product public.products;
begin
 select * into strict o from public.b2b_orders where id=p_order for update;
 if not b2b_private.buyer_manager(o.buyer_business_id) then raise exception 'Not allowed'; end if;
 if p_receipt_id is null then raise exception 'Receipt request ID required'; end if;
 select * into v_previous from public.b2b_receipts where id=p_receipt_id;
 if found then if v_previous.order_id<>o.id or v_previous.payload<>p_map then raise exception 'Receipt ID already used'; end if; return v_previous.purchase_order_id; end if;
 if o.status not in ('dispatched','delivered') or o.received_at is not null then raise exception 'Order not receivable'; end if;
 if jsonb_typeof(p_map) is distinct from 'array' or jsonb_array_length(p_map) not between 1 and 100 then raise exception 'Select received lines'; end if;
 if exists(select 1 from jsonb_array_elements(p_map) x group by (x->>'item_id')::uuid having count(*)>1) then raise exception 'Duplicate receipt line'; end if;
 select * into strict s from public.b2b_sellers where id=o.seller_id;
 for m in select value from jsonb_array_elements(p_map) order by (value->>'product_id')::uuid loop
   select * into strict r from public.b2b_order_items where order_id=o.id and item_id=(m->>'item_id')::uuid for update;
   q:=(m->>'qty')::numeric;factor:=coalesce((m->>'units_per_order_unit')::numeric,1);
   if q is null or q::text in ('NaN','Infinity','-Infinity') or factor::text in ('NaN','Infinity','-Infinity') or q<=0 or q<>round(q,3) or q>r.qty-r.received_qty or factor<=0 or factor<>round(factor,3) then raise exception 'Invalid receipt quantity'; end if;
   v_prod:=(m->>'product_id')::uuid;
   select * into strict product from public.products where id=v_prod and business_id=o.buyer_business_id and not archived for update;
   if coalesce(product.track_lots,false) and nullif(trim(m->>'lot_no'),'') is null then raise exception 'Lot number required'; end if;
   if coalesce(product.track_serials,false) and (jsonb_typeof(m->'serials') is distinct from 'array' or jsonb_array_length(m->'serials')<>q*factor) then raise exception 'Enter each serial number'; end if;
   cost:=round((r.unit_price+(case when o.subtotal>0 then o.delivery_fee*r.unit_price/o.subtotal else 0 end))/factor,2);
   insert into public.b2b_buyer_item_map(buyer_business_id,item_id,product_id,units_per_order_unit) values(o.buyer_business_id,r.item_id,v_prod,factor)
   on conflict(buyer_business_id,item_id) do update set product_id=excluded.product_id,units_per_order_unit=excluded.units_per_order_unit;
   v_items:=v_items||jsonb_build_object('product_id',v_prod,'qty',q*factor,'unit_cost',cost,'lot_no',m->>'lot_no','expiry',m->>'expiry','serials',coalesce(m->'serials','[]'::jsonb));
   v_po_items:=v_po_items||jsonb_build_object('productId',v_prod,'name',r.name,'qty',q*factor,'unitCost',cost,'total',round(q*r.unit_price,2),'receipt_id',p_receipt_id);
   update public.b2b_order_items set received_qty=received_qty+q where order_id=o.id and item_id=r.item_id;
 end loop;
 v_po:=o.buyer_po_id;
 if v_po is null then
   select id into v_sup from public.suppliers where business_id=o.buyer_business_id and lower(name)=lower(s.name) and coalesce(phone,'')=s.phone order by id limit 1;
   if v_sup is null then insert into public.suppliers(business_id,name,phone) values(o.buyer_business_id,s.name,s.phone) returning id into v_sup;end if;
   insert into public.purchase_orders(business_id,ref_no,supplier_id,supplier_name,supplier_phone,invoice_no,status,payment_status,total_amount,paid_amount,due_date,items,notes,source,created_by)
   values(o.buyer_business_id,o.ref_no,v_sup,s.name,s.phone,o.ref_no,'Ordered',
     case o.payment_status when 'paid' then 'Paid' when 'part-paid' then 'Part-paid' else 'Unpaid' end,
     o.total,o.paid_amount,o.due_date,'[]'::jsonb,'Dogo B2B order '||o.ref_no,'b2b',auth.uid()) returning id into v_po;
 end if;
 perform public.receive_stock(o.buyer_business_id,v_items,v_po);
 update public.purchase_orders set items=coalesce(items,'[]'::jsonb)||v_po_items,
   status=case when not exists(select 1 from public.b2b_order_items where order_id=o.id and received_qty<qty) then 'Received' else 'Ordered' end
 where id=v_po and business_id=o.buyer_business_id;
 insert into public.b2b_receipts(id,order_id,payload,purchase_order_id,received_by) values(p_receipt_id,o.id,p_map,v_po,auth.uid());
 update public.b2b_orders set buyer_po_id=v_po,received_at=case when not exists(select 1 from public.b2b_order_items where order_id=o.id and received_qty<qty) then now() end where id=o.id;
 insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,'Buyer received stock, receipt '||p_receipt_id::text);
 return v_po;
end $$;

create function b2b_private.b2b_reject_payment(p_payment uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare pay public.b2b_payments; o public.b2b_orders;
begin
 select * into strict pay from public.b2b_payments where id=p_payment;
 select * into strict o from public.b2b_orders where id=pay.order_id for update;
 if not b2b_private.seller_manager(o.seller_id) or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Not allowed or reason required'; end if;
 update public.b2b_payments set rejected_at=now(),confirmation_note=p_reason where id=p_payment and not confirmed and rejected_at is null;
 if not found then raise exception 'Payment already processed'; end if;
 insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,'Payment rejected: '||left(p_reason,260));
end $$;

create function b2b_private.b2b_revoke_external_member(p_seller uuid,p_user uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not b2b_private.platform_admin() or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Not allowed'; end if;
 delete from public.b2b_seller_members where seller_id=p_seller and user_id=p_user;
 if not found then raise exception 'Membership not found'; end if;
 update public.b2b_sellers set status='suspended' where id=p_seller and kind='external';
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(null,auth.uid(),'super_admin','b2b.member.revoked',jsonb_build_object('seller_id',p_seller,'user_id',p_user,'reason',p_reason));
end $$;

revoke all on function b2b_private.b2b_register_seller(text,text,text,text,boolean), b2b_private.b2b_set_seller_status(uuid,text,text),
  b2b_private.b2b_place_order(uuid,jsonb,text,text,text,uuid), b2b_private.b2b_update_order(uuid,text,text,date),
  b2b_private.b2b_record_payment(uuid,numeric,text,text), b2b_private.b2b_confirm_payment(uuid,text), b2b_private.b2b_receive_order(uuid,jsonb,uuid),
 b2b_private.b2b_authorize_business(uuid,text,boolean,text),b2b_private.b2b_save_item(uuid,uuid,uuid,text,text,text,numeric,numeric,numeric,jsonb),
 b2b_private.b2b_reject_payment(uuid,text), b2b_private.b2b_revoke_external_member(uuid,uuid,text) from public, anon, authenticated;
grant execute on function b2b_private.b2b_register_seller(text,text,text,text,boolean), b2b_private.b2b_set_seller_status(uuid,text,text),
  b2b_private.b2b_place_order(uuid,jsonb,text,text,text,uuid), b2b_private.b2b_update_order(uuid,text,text,date),
  b2b_private.b2b_record_payment(uuid,numeric,text,text), b2b_private.b2b_confirm_payment(uuid,text), b2b_private.b2b_receive_order(uuid,jsonb,uuid),
 b2b_private.b2b_authorize_business(uuid,text,boolean,text),b2b_private.b2b_save_item(uuid,uuid,uuid,text,text,text,numeric,numeric,numeric,jsonb),
 b2b_private.b2b_reject_payment(uuid,text),b2b_private.b2b_revoke_external_member(uuid,uuid,text) to authenticated;
-- Optional growth module: records internal inquiries only; no data leaves DogoPOS.
create table public.b2b_partners(
 id uuid primary key default gen_random_uuid(),kind text not null check(kind in ('finance','manufacturer','freight')),
 name text not null check(char_length(name) between 2 and 120),country text not null,
 website text check(website is null or website ~ '^https://[^[:space:]]+$'),
 verified boolean not null default false, review_note text not null default ''
);
create table public.b2b_opportunities(
 id uuid primary key default gen_random_uuid(),business_id uuid not null references public.businesses(id),
 kind text not null check(kind in ('finance','sourcing','freight')),
 partner_id uuid references public.b2b_partners(id),description text not null check(char_length(description) between 10 and 600),
 amount_kes numeric(12,2) check(amount_kes is null or amount_kes>0),
 consent_at timestamptz not null default now(),status text not null default 'internal_review' check(status in ('internal_review','closed')),
 created_at timestamptz not null default now()
);
alter table public.b2b_partners enable row level security;
alter table public.b2b_opportunities enable row level security;
revoke all on public.b2b_partners,public.b2b_opportunities from public,anon,authenticated;
grant select(id,kind,name,country,website,verified) on public.b2b_partners to authenticated;
grant select on public.b2b_opportunities to authenticated;
create policy b2b_partner_read on public.b2b_partners for select to authenticated using(verified and b2b_private.verified_buyer() or b2b_private.platform_admin());
create policy b2b_opportunity_read on public.b2b_opportunities for select to authenticated using(b2b_private.buyer_manager(business_id) or b2b_private.platform_admin());
create function b2b_private.b2b_submit_opportunity(p_business uuid,p_kind text,p_partner uuid,p_description text,p_amount numeric,p_consent boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not b2b_private.buyer_manager(p_business) or p_consent is distinct from true then raise exception 'Verified business and explicit internal review consent required'; end if;
 if p_partner is not null and not exists(select 1 from public.b2b_partners where id=p_partner and verified and kind=case p_kind when 'finance' then 'finance' when 'sourcing' then 'manufacturer' else 'freight' end) then raise exception 'Partner unavailable'; end if;
 insert into public.b2b_opportunities(business_id,kind,partner_id,description,amount_kes) values(p_business,p_kind,p_partner,trim(p_description),p_amount) returning id into v_id;
 return v_id;
end $$;
create function b2b_private.b2b_add_partner(p_kind text,p_name text,p_country text,p_website text,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) or char_length(trim(coalesce(p_reason,''))) not between 10 and 300 then raise exception 'Platform owner review required'; end if;
 insert into public.b2b_partners(kind,name,country,website,verified,review_note) values(p_kind,p_name,p_country,nullif(p_website,''),true,p_reason) returning id into v_id;
 insert into public.audit_log(actor_id,actor_role,action,details) values(auth.uid(),'super_admin','b2b.partner.verified',jsonb_build_object('partner_id',v_id,'reason',p_reason));
 return v_id;
end $$;
create function b2b_private.b2b_stock_insights(p_business uuid)
returns table(product_id uuid,name text,stock numeric,reorder_level numeric,suggested_reorder numeric,supplier_item_id uuid,supplier_name text,estimated_unit_price numeric,as_of timestamptz)
language sql stable security definer set search_path='' as $$
 select p.id,p.name,p.stock,p.reorder_level,greatest(p.reorder_level-coalesce(p.stock,0),0),
 opt.item_id,opt.supplier_name,opt.price,now()
 from public.products p
 left join lateral (
   select i.id item_id,s.name supplier_name,t.unit_price/m.units_per_order_unit price
   from public.b2b_buyer_item_map m join public.b2b_items i on i.id=m.item_id and i.active
   join public.b2b_sellers s on s.id=i.seller_id and b2b_private.seller_available(s.id)
   join public.b2b_price_tiers t on t.item_id=i.id and t.min_qty=(select max(x.min_qty) from public.b2b_price_tiers x where x.item_id=i.id and x.min_qty<=greatest(i.moq,ceil((p.reorder_level-coalesce(p.stock,0))/m.units_per_order_unit)))
   where m.buyer_business_id=p_business and m.product_id=p.id and s.business_id is distinct from p_business
   order by t.unit_price/m.units_per_order_unit,i.id limit 1
 ) opt on true
 where b2b_private.buyer_manager(p_business) and p.business_id=p_business and not p.archived and coalesce(p.stock,0)<p.reorder_level
 order by (p.reorder_level-coalesce(p.stock,0)) desc,p.id limit 100;
$$;
revoke all on function b2b_private.b2b_submit_opportunity(uuid,text,uuid,text,numeric,boolean),b2b_private.b2b_add_partner(text,text,text,text,text),b2b_private.b2b_stock_insights(uuid) from public,anon,authenticated;
grant execute on function b2b_private.b2b_submit_opportunity(uuid,text,uuid,text,numeric,boolean),b2b_private.b2b_add_partner(text,text,text,text,text),b2b_private.b2b_stock_insights(uuid) to authenticated;
-- Provider account is independently verified and matches server-only credentials.
create table public.b2b_payment_destinations (
 seller_id uuid primary key references public.b2b_sellers(id),
 account_ref text not null unique check(char_length(account_ref) between 1 and 100),
 notification_id uuid not null, is_live boolean not null default false,enabled boolean not null default false
);
create table public.b2b_payment_attempts (
 id uuid primary key default gen_random_uuid(),order_id uuid not null references public.b2b_orders(id),
 seller_id uuid not null references public.b2b_sellers(id),account_ref text not null,notification_id uuid not null,
 is_live boolean not null, amount numeric(12,2) not null check(amount>=1),
 checkout_id uuid unique,redirect_url text,receipt text unique,
 status text not null default 'initiating' check(status in ('initiating','pending','review','success','failed','reversed','test_success')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index b2b_one_unresolved_payment on public.b2b_payment_attempts(order_id) where status in ('initiating','pending','review','success','reversed');
alter table public.b2b_payment_destinations enable row level security;
alter table public.b2b_payment_attempts enable row level security;
revoke all on public.b2b_payment_destinations,public.b2b_payment_attempts from public,anon,authenticated;
grant select on public.b2b_payment_destinations,public.b2b_payment_attempts to service_role;
grant select on public.b2b_payment_destinations to authenticated;
create policy b2b_dest_admin on public.b2b_payment_destinations for select to authenticated using(b2b_private.platform_admin());
create function b2b_private.b2b_set_payment_destination(p_seller uuid,p_account text,p_notification uuid,p_live boolean,p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Platform owner review required'; end if;
 if p_enabled and not b2b_private.seller_available(p_seller) then raise exception 'Approve supplier first'; end if;
 insert into public.b2b_payment_destinations values(p_seller,p_account,p_notification,p_live,p_enabled)
 on conflict(seller_id) do update set account_ref=excluded.account_ref,notification_id=excluded.notification_id,is_live=excluded.is_live,enabled=excluded.enabled;
 insert into public.audit_log(actor_id,actor_role,action,details) values(auth.uid(),'super_admin','b2b.destination.review',jsonb_build_object('seller_id',p_seller,'enabled',p_enabled,'live',p_live,'reason',p_reason));
end $$;
create function b2b_private.b2b_claim_gateway(p_order uuid,p_user uuid,p_business uuid,p_account text,p_notification uuid,p_live boolean)
returns public.b2b_payment_attempts language plpgsql security definer set search_path='' as $$
declare o public.b2b_orders; d public.b2b_payment_destinations; a public.b2b_payment_attempts;
begin
 if not exists(select 1 from b2b_private.business_authorizations ba join public.profiles p on p.id=ba.user_id and p.business_id=ba.business_id join public.businesses b on b.id=ba.business_id where ba.business_id=p_business and ba.user_id=p_user and p.active and p.role in ('manager','admin') and b.active) then raise exception 'Not authorized'; end if;
 select * into strict o from public.b2b_orders where id=p_order and buyer_business_id=p_business for update;
 if o.status not in ('accepted','packed','dispatched','delivered') or not b2b_private.seller_available(o.seller_id) or o.total-o.paid_amount<1 then raise exception 'Order is not payable'; end if;
 if exists(select 1 from public.b2b_payments where order_id=o.id and not confirmed and rejected_at is null) then raise exception 'Review reported payments first'; end if;
 select * into strict d from public.b2b_payment_destinations where seller_id=o.seller_id and enabled and account_ref=p_account and notification_id=p_notification and is_live=p_live;
 insert into public.b2b_payment_attempts(order_id,seller_id,account_ref,notification_id,is_live,amount)
 values(o.id,o.seller_id,d.account_ref,d.notification_id,d.is_live,o.total-o.paid_amount) returning * into a;
 return a;
end $$;
create function b2b_private.b2b_attach_gateway(p_attempt uuid,p_checkout uuid,p_redirect text)
returns void language plpgsql security definer set search_path='' as $$
begin
 update public.b2b_payment_attempts set checkout_id=p_checkout,redirect_url=p_redirect,status=case when status='initiating' then 'pending' else status end,updated_at=now()
 where id=p_attempt and (checkout_id is null or checkout_id=p_checkout) and status in ('initiating','pending','review');
 if not found then raise exception 'Payment tracking conflict'; end if;
end $$;
create function b2b_private.b2b_review_gateway(p_attempt uuid)
returns void language sql security definer set search_path='' as $$
 update public.b2b_payment_attempts set status='review',updated_at=now() where id=p_attempt and status='initiating'
$$;
create function b2b_private.b2b_settle_gateway(p_attempt uuid,p_checkout uuid,p_state text,p_amount numeric,p_receipt text)
returns void language plpgsql security definer set search_path='' as $$
declare a public.b2b_payment_attempts; o public.b2b_orders; v_paid numeric;
begin
 select * into strict a from public.b2b_payment_attempts where id=p_attempt;
 select * into strict o from public.b2b_orders where id=a.order_id for update;
 select * into strict a from public.b2b_payment_attempts where id=p_attempt for update;
 if a.checkout_id is distinct from p_checkout or a.amount is distinct from p_amount then raise exception 'Provider evidence mismatch'; end if;
 if p_state='success' then
  if a.status in ('success','test_success') then return; end if;
  if a.status not in ('pending','review','initiating') or p_receipt is null or p_receipt !~ '^[A-Za-z0-9_-]{1,72}$' then raise exception 'Invalid status or receipt'; end if;
  if not a.is_live then
    update public.b2b_payment_attempts set status='test_success',receipt=p_receipt,updated_at=now() where id=a.id;
    insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,'Sandbox payment verified; no real balance changed');
    return;
  end if;
  if o.status in ('cancelled','rejected') or o.paid_amount+a.amount>o.total then raise exception 'Manual reconciliation required'; end if;
  insert into public.b2b_payments(order_id,amount,method,reference,confirmed,confirmation_note,confirmed_at)
   values(o.id,a.amount,'Other','Pesapal:'||p_receipt,true,'Provider API verified',now());
  v_paid:=o.paid_amount+a.amount;
  update public.b2b_payment_attempts set status='success',receipt=p_receipt,updated_at=now() where id=a.id;
 elsif p_state='failed' then
  if a.status not in ('pending','review','initiating') then return; end if;
  update public.b2b_payment_attempts set status='failed',updated_at=now() where id=a.id;return;
 elsif p_state='reversed' then
  if a.status='reversed' then return; end if;
  if a.status='success' and a.is_live then
    v_paid:=o.paid_amount-a.amount;
    update public.b2b_payments set confirmed=false,rejected_at=now(),confirmation_note='Provider reversal verified' where order_id=o.id and reference='Pesapal:'||a.receipt;
    insert into public.b2b_disputes(order_id,opened_by,reason) values(o.id,o.created_by,'Pesapal payment reversed; reconcile stock, delivery and refund before closure.');
  elsif a.status='test_success' or a.status in ('pending','review','initiating') then
    update public.b2b_payment_attempts set status='reversed',updated_at=now() where id=a.id;return;
  else return; end if;
  update public.b2b_payment_attempts set status='reversed',updated_at=now() where id=a.id;
 else raise exception 'Unsupported provider status';end if;
 update public.b2b_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'paid' when v_paid>0 then 'part-paid' else 'unpaid' end where id=o.id;
 if o.buyer_po_id is not null then update public.purchase_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'Paid' when v_paid>0 then 'Part-paid' else 'Unpaid' end where id=o.buyer_po_id and business_id=o.buyer_business_id;end if;
 insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,'Pesapal verified: '||p_state);
end $$;
revoke all on function b2b_private.b2b_set_payment_destination(uuid,text,uuid,boolean,boolean,text) from public,anon,authenticated;
grant execute on function b2b_private.b2b_set_payment_destination(uuid,text,uuid,boolean,boolean,text) to authenticated;
revoke all on function b2b_private.b2b_claim_gateway(uuid,uuid,uuid,text,uuid,boolean),b2b_private.b2b_attach_gateway(uuid,uuid,text),b2b_private.b2b_review_gateway(uuid),b2b_private.b2b_settle_gateway(uuid,uuid,text,numeric,text) from public,anon,authenticated,service_role;
grant execute on function b2b_private.b2b_claim_gateway(uuid,uuid,uuid,text,uuid,boolean),b2b_private.b2b_attach_gateway(uuid,uuid,text),b2b_private.b2b_review_gateway(uuid),b2b_private.b2b_settle_gateway(uuid,uuid,text,numeric,text) to service_role;

create function b2b_private.b2b_payment_status(p_order uuid)
returns table(id uuid,status text,redirect_url text,checkout_id uuid,is_live boolean) language sql stable security definer set search_path='' as $$
 select a.id,a.status,a.redirect_url,a.checkout_id,a.is_live from public.b2b_payment_attempts a join public.b2b_orders o on o.id=a.order_id
 where o.id=p_order and b2b_private.buyer_manager(o.buyer_business_id) order by a.created_at desc limit 1;
$$;
revoke all on function b2b_private.b2b_payment_status(uuid) from public,anon,authenticated;
grant execute on function b2b_private.b2b_payment_status(uuid) to authenticated;
-- Public API contracts delegate to guarded implementations in the private schema.
create function public.b2b_add_partner(p_kind text, p_name text, p_country text, p_website text, p_reason text) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_add_partner($1,$2,$3,$4,$5); $$;
revoke all on function public.b2b_add_partner(p_kind text, p_name text, p_country text, p_website text, p_reason text), b2b_private.b2b_add_partner(p_kind text, p_name text, p_country text, p_website text, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_add_partner(p_kind text, p_name text, p_country text, p_website text, p_reason text), b2b_private.b2b_add_partner(p_kind text, p_name text, p_country text, p_website text, p_reason text) to authenticated;
create function public.b2b_attach_gateway(p_attempt uuid, p_checkout uuid, p_redirect text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_attach_gateway($1,$2,$3); $$;
revoke all on function public.b2b_attach_gateway(p_attempt uuid, p_checkout uuid, p_redirect text), b2b_private.b2b_attach_gateway(p_attempt uuid, p_checkout uuid, p_redirect text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_attach_gateway(p_attempt uuid, p_checkout uuid, p_redirect text), b2b_private.b2b_attach_gateway(p_attempt uuid, p_checkout uuid, p_redirect text) to service_role;
create function public.b2b_authorize_business(p_business uuid, p_email text, p_enable boolean, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_authorize_business($1,$2,$3,$4); $$;
revoke all on function public.b2b_authorize_business(p_business uuid, p_email text, p_enable boolean, p_reason text), b2b_private.b2b_authorize_business(p_business uuid, p_email text, p_enable boolean, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_authorize_business(p_business uuid, p_email text, p_enable boolean, p_reason text), b2b_private.b2b_authorize_business(p_business uuid, p_email text, p_enable boolean, p_reason text) to authenticated;
create function public.b2b_claim_gateway(p_order uuid, p_user uuid, p_business uuid, p_account text, p_notification uuid, p_live boolean) returns b2b_payment_attempts
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_claim_gateway($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.b2b_claim_gateway(p_order uuid, p_user uuid, p_business uuid, p_account text, p_notification uuid, p_live boolean), b2b_private.b2b_claim_gateway(p_order uuid, p_user uuid, p_business uuid, p_account text, p_notification uuid, p_live boolean) from public,anon,authenticated,service_role;
grant execute on function public.b2b_claim_gateway(p_order uuid, p_user uuid, p_business uuid, p_account text, p_notification uuid, p_live boolean), b2b_private.b2b_claim_gateway(p_order uuid, p_user uuid, p_business uuid, p_account text, p_notification uuid, p_live boolean) to service_role;
create function public.b2b_confirm_payment(p_payment uuid, p_evidence text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_confirm_payment($1,$2); $$;
revoke all on function public.b2b_confirm_payment(p_payment uuid, p_evidence text), b2b_private.b2b_confirm_payment(p_payment uuid, p_evidence text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_confirm_payment(p_payment uuid, p_evidence text), b2b_private.b2b_confirm_payment(p_payment uuid, p_evidence text) to authenticated;
create function public.b2b_open_dispute(p_order uuid, p_reason text) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_open_dispute($1,$2); $$;
revoke all on function public.b2b_open_dispute(p_order uuid, p_reason text), b2b_private.b2b_open_dispute(p_order uuid, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_open_dispute(p_order uuid, p_reason text), b2b_private.b2b_open_dispute(p_order uuid, p_reason text) to authenticated;
create function public.b2b_payment_status(p_order uuid) returns TABLE(id uuid, status text, redirect_url text, checkout_id uuid, is_live boolean)
language sql stable security invoker set search_path='' as $$ select * from b2b_private.b2b_payment_status($1); $$;
revoke all on function public.b2b_payment_status(p_order uuid), b2b_private.b2b_payment_status(p_order uuid) from public,anon,authenticated,service_role;
grant execute on function public.b2b_payment_status(p_order uuid), b2b_private.b2b_payment_status(p_order uuid) to authenticated;
create function public.b2b_place_order(p_seller uuid, p_items jsonb, p_terms text, p_address text, p_note text, p_request_id uuid) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_place_order($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.b2b_place_order(p_seller uuid, p_items jsonb, p_terms text, p_address text, p_note text, p_request_id uuid), b2b_private.b2b_place_order(p_seller uuid, p_items jsonb, p_terms text, p_address text, p_note text, p_request_id uuid) from public,anon,authenticated,service_role;
grant execute on function public.b2b_place_order(p_seller uuid, p_items jsonb, p_terms text, p_address text, p_note text, p_request_id uuid), b2b_private.b2b_place_order(p_seller uuid, p_items jsonb, p_terms text, p_address text, p_note text, p_request_id uuid) to authenticated;
create function public.b2b_receive_order(p_order uuid, p_map jsonb, p_receipt_id uuid) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_receive_order($1,$2,$3); $$;
revoke all on function public.b2b_receive_order(p_order uuid, p_map jsonb, p_receipt_id uuid), b2b_private.b2b_receive_order(p_order uuid, p_map jsonb, p_receipt_id uuid) from public,anon,authenticated,service_role;
grant execute on function public.b2b_receive_order(p_order uuid, p_map jsonb, p_receipt_id uuid), b2b_private.b2b_receive_order(p_order uuid, p_map jsonb, p_receipt_id uuid) to authenticated;
create function public.b2b_record_payment(p_order uuid, p_amount numeric, p_method text, p_reference text) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_record_payment($1,$2,$3,$4); $$;
revoke all on function public.b2b_record_payment(p_order uuid, p_amount numeric, p_method text, p_reference text), b2b_private.b2b_record_payment(p_order uuid, p_amount numeric, p_method text, p_reference text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_record_payment(p_order uuid, p_amount numeric, p_method text, p_reference text), b2b_private.b2b_record_payment(p_order uuid, p_amount numeric, p_method text, p_reference text) to authenticated;
create function public.b2b_register_seller(p_name text, p_phone text, p_town text, p_about text, p_dogo_shop boolean) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_register_seller($1,$2,$3,$4,$5); $$;
revoke all on function public.b2b_register_seller(p_name text, p_phone text, p_town text, p_about text, p_dogo_shop boolean), b2b_private.b2b_register_seller(p_name text, p_phone text, p_town text, p_about text, p_dogo_shop boolean) from public,anon,authenticated,service_role;
grant execute on function public.b2b_register_seller(p_name text, p_phone text, p_town text, p_about text, p_dogo_shop boolean), b2b_private.b2b_register_seller(p_name text, p_phone text, p_town text, p_about text, p_dogo_shop boolean) to authenticated;
create function public.b2b_reject_payment(p_payment uuid, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_reject_payment($1,$2); $$;
revoke all on function public.b2b_reject_payment(p_payment uuid, p_reason text), b2b_private.b2b_reject_payment(p_payment uuid, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_reject_payment(p_payment uuid, p_reason text), b2b_private.b2b_reject_payment(p_payment uuid, p_reason text) to authenticated;
create function public.b2b_review_gateway(p_attempt uuid) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_review_gateway($1); $$;
revoke all on function public.b2b_review_gateway(p_attempt uuid), b2b_private.b2b_review_gateway(p_attempt uuid) from public,anon,authenticated,service_role;
grant execute on function public.b2b_review_gateway(p_attempt uuid), b2b_private.b2b_review_gateway(p_attempt uuid) to service_role;
create function public.b2b_revoke_external_member(p_seller uuid, p_user uuid, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_revoke_external_member($1,$2,$3); $$;
revoke all on function public.b2b_revoke_external_member(p_seller uuid, p_user uuid, p_reason text), b2b_private.b2b_revoke_external_member(p_seller uuid, p_user uuid, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_revoke_external_member(p_seller uuid, p_user uuid, p_reason text), b2b_private.b2b_revoke_external_member(p_seller uuid, p_user uuid, p_reason text) to authenticated;
create function public.b2b_save_item(p_seller uuid, p_item uuid, p_product uuid, p_name text, p_unit text, p_pack text, p_moq numeric, p_available numeric, p_factor numeric, p_tiers jsonb) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_save_item($1,$2,$3,$4,$5,$6,$7,$8,$9,$10); $$;
revoke all on function public.b2b_save_item(p_seller uuid, p_item uuid, p_product uuid, p_name text, p_unit text, p_pack text, p_moq numeric, p_available numeric, p_factor numeric, p_tiers jsonb), b2b_private.b2b_save_item(p_seller uuid, p_item uuid, p_product uuid, p_name text, p_unit text, p_pack text, p_moq numeric, p_available numeric, p_factor numeric, p_tiers jsonb) from public,anon,authenticated,service_role;
grant execute on function public.b2b_save_item(p_seller uuid, p_item uuid, p_product uuid, p_name text, p_unit text, p_pack text, p_moq numeric, p_available numeric, p_factor numeric, p_tiers jsonb), b2b_private.b2b_save_item(p_seller uuid, p_item uuid, p_product uuid, p_name text, p_unit text, p_pack text, p_moq numeric, p_available numeric, p_factor numeric, p_tiers jsonb) to authenticated;
create function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_set_payment_destination($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text), b2b_private.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text), b2b_private.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) to authenticated;
create function public.b2b_set_seller_status(p_seller uuid, p_status text, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_set_seller_status($1,$2,$3); $$;
revoke all on function public.b2b_set_seller_status(p_seller uuid, p_status text, p_reason text), b2b_private.b2b_set_seller_status(p_seller uuid, p_status text, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_set_seller_status(p_seller uuid, p_status text, p_reason text), b2b_private.b2b_set_seller_status(p_seller uuid, p_status text, p_reason text) to authenticated;
create function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_settle_gateway($1,$2,$3,$4,$5); $$;
revoke all on function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text), b2b_private.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text), b2b_private.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) to service_role;
create function public.b2b_stock_insights(p_business uuid) returns TABLE(product_id uuid, name text, stock numeric, reorder_level numeric, suggested_reorder numeric, supplier_item_id uuid, supplier_name text, estimated_unit_price numeric, as_of timestamp with time zone)
language sql stable security invoker set search_path='' as $$ select * from b2b_private.b2b_stock_insights($1); $$;
revoke all on function public.b2b_stock_insights(p_business uuid), b2b_private.b2b_stock_insights(p_business uuid) from public,anon,authenticated,service_role;
grant execute on function public.b2b_stock_insights(p_business uuid), b2b_private.b2b_stock_insights(p_business uuid) to authenticated;
create function public.b2b_submit_opportunity(p_business uuid, p_kind text, p_partner uuid, p_description text, p_amount numeric, p_consent boolean) returns uuid
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_submit_opportunity($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.b2b_submit_opportunity(p_business uuid, p_kind text, p_partner uuid, p_description text, p_amount numeric, p_consent boolean), b2b_private.b2b_submit_opportunity(p_business uuid, p_kind text, p_partner uuid, p_description text, p_amount numeric, p_consent boolean) from public,anon,authenticated,service_role;
grant execute on function public.b2b_submit_opportunity(p_business uuid, p_kind text, p_partner uuid, p_description text, p_amount numeric, p_consent boolean), b2b_private.b2b_submit_opportunity(p_business uuid, p_kind text, p_partner uuid, p_description text, p_amount numeric, p_consent boolean) to authenticated;
create function public.b2b_update_order(p_order uuid, p_status text, p_note text, p_expected date DEFAULT NULL::date) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_update_order($1,$2,$3,$4); $$;
revoke all on function public.b2b_update_order(p_order uuid, p_status text, p_note text, p_expected date), b2b_private.b2b_update_order(p_order uuid, p_status text, p_note text, p_expected date) from public,anon,authenticated,service_role;
grant execute on function public.b2b_update_order(p_order uuid, p_status text, p_note text, p_expected date), b2b_private.b2b_update_order(p_order uuid, p_status text, p_note text, p_expected date) to authenticated;

commit;
