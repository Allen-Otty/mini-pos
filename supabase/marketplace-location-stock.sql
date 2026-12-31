-- Rehearse after register locations/finance/recovery and marketplace reservations.
-- One storefront fulfilment location; existing orders retain an immutable snapshot.
begin;
alter table public.marketplace_stores add column branch_id uuid references public.branches(id);
alter table public.marketplace_orders add column branch_id uuid references public.branches(id);
create index marketplace_orders_location_holds on public.marketplace_orders(business_id,branch_id,reserved_until) where stock_state='reserved';
create function marketplace_private.store_location_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.branch_id is not null and not exists(select 1 from public.branches b where b.id=new.branch_id and b.business_id=new.business_id and b.active) then raise exception 'Choose an active branch belonging to this business' using errcode='42501'; end if;
 return new;
end $$;
create trigger marketplace_store_location before insert or update of branch_id,business_id on public.marketplace_stores for each row execute function marketplace_private.store_location_guard();
create function marketplace_private.order_location_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then select s.branch_id into new.branch_id from public.marketplace_stores s where s.business_id=new.business_id;
 elsif new.branch_id is distinct from old.branch_id or new.business_id is distinct from old.business_id then raise exception 'Order fulfilment location is immutable'; end if;
 return new;
end $$;
create trigger marketplace_order_location before insert or update of branch_id,business_id on public.marketplace_orders for each row execute function marketplace_private.order_location_guard();
create function marketplace_private.location_reserved(p_business uuid,p_product uuid,p_branch uuid,p_order uuid default null)
returns numeric language sql stable security definer set search_path='' as $$
 select coalesce(sum((i->>'quantity')::numeric),0) from public.marketplace_orders o cross join lateral jsonb_array_elements(o.items) i
 where o.business_id=p_business and o.branch_id is not distinct from p_branch and o.id is distinct from p_order
 and o.stock_state='reserved' and o.reserved_until>now() and i->>'product_id'=p_product::text;
$$;
create or replace function marketplace_private.stock_covers(p_business uuid,p_items jsonb,p_order uuid,p_count_reservations boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare r record; loc uuid; available numeric;
begin
 select o.branch_id into loc from public.marketplace_orders o where o.id=p_order and o.business_id=p_business;
 if not found then select s.branch_id into loc from public.marketplace_stores s where s.business_id=p_business; end if;
 if loc is not null and not exists(select 1 from public.branches b where b.id=loc and b.business_id=p_business and b.active) then return false; end if;
 for r in select p.id,p.stock,p.track_lots,p.track_serials,(i->>'quantity')::numeric qty from jsonb_array_elements(p_items) i
 join public.products p on p.id=(i->>'product_id')::uuid and p.business_id=p_business
 where lower(coalesce(p.item_type,'product'))<>'service' order by p.id for update of p loop
  -- Tracked fulfilment needs the existing lot/serial tools, never an aggregate-only deduction.
  if r.track_lots or r.track_serials then return false; end if;
  available:=public.register_available_qty(p_business,r.id,loc,r.stock);
  if p_count_reservations then available:=available-marketplace_private.location_reserved(p_business,r.id,loc,p_order); end if;
  if available is not null and available<r.qty then return false; end if;
 end loop;
 return true;
end $$;
create or replace function marketplace_private.order_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare hold interval; r record;
begin
  if tg_op = 'INSERT' then
    -- Same rule as public browsing: only items whose current content passed review.
    if exists (select 1 from jsonb_array_elements(new.items) i where not exists (
      select 1 from public.marketplace_listing_reviews v join public.products p on p.id = v.product_id and p.business_id = v.business_id
      where v.business_id = new.business_id and v.product_id = (i->>'product_id')::uuid and v.approved
        and v.fingerprint = marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url))) then
      raise exception 'Product unavailable' using errcode = 'P0001';
    end if;
    if not marketplace_private.stock_covers(new.business_id, new.items, new.id, true) then
      raise exception 'Insufficient stock' using errcode = 'P0001';
    end if;
    new.stock_state := 'reserved'; new.reserved_until := now() + interval '2 hours';
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  hold := case new.status when 'awaiting_payment' then interval '6 hours'
                          when 'payment_pending' then interval '1 hour'
                          when 'payment_review' then interval '24 hours' end;
  if hold is not null then
    if new.status <> 'payment_review' and not marketplace_private.stock_covers(new.business_id, new.items, new.id, true) then
      raise exception 'Insufficient stock' using errcode = 'P0001';
    end if;
    new.stock_state := 'reserved'; new.reserved_until := now() + hold;
  elsif new.status = 'paid' and old.stock_state <> 'deducted' then
    -- Money is already collected: never fail settlement, flag it for a refund instead.
    begin
      if marketplace_private.stock_covers(new.business_id, new.items, new.id, true) then
        for r in select (i->>'product_id')::uuid as pid, (i->>'quantity')::numeric as qty from jsonb_array_elements(new.items) i order by 1 loop
          if new.branch_id is not null then
            update public.branch_stock set qty=qty-r.qty,updated_at=now() where business_id=new.business_id and branch_id=new.branch_id and product_id=r.pid;
          end if;
          update public.products set stock = stock - r.qty
          where id = r.pid and business_id = new.business_id and lower(coalesce(item_type,'product')) <> 'service';
        end loop;
        new.stock_state := 'deducted';
      else
        new.stock_state := 'short';
      end if;
    exception when others then
      new.stock_state := 'short';
    end;
    new.reserved_until := null;
  elsif new.status in ('declined','payment_failed','test_paid','payment_reversed') and old.stock_state = 'reserved' then
    -- Sandbox payments release the hold and never touch real stock.
    new.stock_state := 'released'; new.reserved_until := null;
  end if;
  return new;
end $$;
create or replace function public.register_consume_location() returns trigger
language plpgsql security definer set search_path='' as $$
declare s record; p record; available numeric;
begin
  if new.product_id is null then return new; end if;
  select * into strict s from public.sales where id=new.sale_id;
  select * into strict p from public.products where id=new.product_id and business_id=s.business_id for update;
  if new.qty is null or new.qty<=0 or new.qty>20000 or new.qty<>round(new.qty,3) then raise exception 'Invalid quantity'; end if;
  if new.qty<>trunc(new.qty) and (coalesce(p.track_serials,false) or
      coalesce((to_jsonb(p)->>'portion_size')::numeric,0)>0 or lower(coalesce(p.unit,'piece')) not in ('kg','g','litre','ml','metre')) then
      raise exception 'This product requires a whole quantity';
  end if;
  available:=public.register_available_qty(s.business_id,p.id,s.branch_id,p.stock)-marketplace_private.location_reserved(s.business_id,p.id,s.branch_id);
  if available is not null and available<new.qty then raise exception 'Insufficient stock at register location (have %, need %)',available,new.qty; end if;
  if s.branch_id is not null and p.stock is not null then
    update public.branch_stock set qty=qty-new.qty,updated_at=now()
      where business_id=s.business_id and product_id=p.id and branch_id=s.branch_id;
    if not found then raise exception 'No stock allocated to this branch'; end if;
  end if;
  return new;
end $$;
create or replace function public.register_stock(p_shift uuid default null)
returns table(product_id uuid,available numeric) language plpgsql stable security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); loc uuid;
begin
  select branch_id into loc from public.profiles where id=auth.uid() and business_id=b and active;
  if not found then raise exception 'Invalid register scope' using errcode='42501'; end if;
  if p_shift is not null then
    select branch_id into loc from public.shift_sessions where id=p_shift and business_id=b and user_id=auth.uid() and status='OPEN';
    if not found then raise exception 'Invalid shift' using errcode='42501'; end if;
  end if;
  return query select p.id,public.register_available_qty(b,p.id,loc,p.stock)-marketplace_private.location_reserved(b,p.id,loc) from public.products p where p.business_id=b;
end $$;
create or replace function marketplace_private.products(q text, store_slug text, take integer, skip integer)
returns table(product_id uuid,slug text,store_name text,town text,whatsapp text,name text,category text,price numeric,unit text,photo_url text,description text)
language sql stable security definer set search_path='' as $$
 select p.id,s.slug,s.name,s.town,s.whatsapp,p.name,p.category,
 case when l.show_price then p.price else null end,p.unit,
 case when p.photo_url like 'https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/%' then p.photo_url else null end,
 left(coalesce(p.description,''),600)
 from public.marketplace_listings l
 join public.marketplace_stores s on s.business_id=l.business_id
 join public.businesses b on b.id=l.business_id
 join public.marketplace_moderation m on m.business_id=l.business_id
 join public.products p on p.id=l.product_id and p.business_id=l.business_id
 join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url)
 where s.published and b.active and m.approved and (to_regprocedure('public.market_queue()') is not null or exists(select 1 from marketplace_private.merchant_authorizations a join public.profiles u on u.id=a.user_id and u.business_id=a.business_id and u.active and u.role='admin' where a.business_id=s.business_id)) and not p.archived and not p.track_lots and not p.track_serials
 and (lower(coalesce(p.item_type,'product'))='service' or p.stock is null or public.register_available_qty(p.business_id,p.id,s.branch_id,p.stock)-marketplace_private.location_reserved(p.business_id,p.id,s.branch_id)>0)
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(p.name||' '||coalesce(p.category,'')||' '||s.name||' '||s.town),lower(left(q,100)))>0)
 order by p.name,p.id limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;


revoke all on function marketplace_private.store_location_guard(),marketplace_private.order_location_guard(),marketplace_private.location_reserved(uuid,uuid,uuid,uuid),marketplace_private.stock_covers(uuid,jsonb,uuid,boolean),marketplace_private.order_stock() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
