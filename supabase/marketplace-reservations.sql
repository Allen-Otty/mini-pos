-- Apply after marketplace-admin-operations.sql and marketplace-checkout.sql. Stock reservations for online orders.
-- Physical POS sales are never blocked: goods handed over at the counter win, and an
-- unpaid online order then fails the stock check before any money moves.
begin;
alter table public.marketplace_orders
  add column buyer_id uuid,
  add column stock_state text not null default 'none' check (stock_state in ('none','reserved','deducted','released','short')),
  add column reserved_until timestamptz;
create index marketplace_orders_buyer_idx on public.marketplace_orders(buyer_id, created_at desc);
create index marketplace_orders_reserved_idx on public.marketplace_orders(business_id) where stock_state = 'reserved';

-- Returns false when any stocked item cannot be covered. Locks product rows in id order.
create function marketplace_private.stock_covers(p_business uuid, p_items jsonb, p_order uuid, p_count_reservations boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare r record; held numeric;
begin
  for r in
    select p.id, p.stock, (i->>'quantity')::numeric as qty
    from jsonb_array_elements(p_items) i
    join public.products p on p.id = (i->>'product_id')::uuid and p.business_id = p_business
    where lower(coalesce(p.item_type,'product')) <> 'service'
    order by p.id for update of p
  loop
    held := 0;
    if p_count_reservations then
      select coalesce(sum((x->>'quantity')::numeric),0) into held
      from public.marketplace_orders o cross join lateral jsonb_array_elements(o.items) x
      where o.business_id = p_business and o.stock_state = 'reserved' and o.reserved_until > now()
        and o.id is distinct from p_order and x->>'product_id' = r.id::text;
    end if;
    if r.stock - held < r.qty then return false; end if;
  end loop;
  return true;
end $$;

create function marketplace_private.order_stock() returns trigger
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
      if marketplace_private.stock_covers(new.business_id, new.items, new.id, false) then
        for r in select (i->>'product_id')::uuid as pid, (i->>'quantity')::numeric as qty from jsonb_array_elements(new.items) i order by 1 loop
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
revoke all on function marketplace_private.stock_covers(uuid,jsonb,uuid,boolean), marketplace_private.order_stock() from public, anon, authenticated;
create trigger marketplace_order_stock before insert or update of status on public.marketplace_orders
  for each row execute function marketplace_private.order_stock();
commit;
