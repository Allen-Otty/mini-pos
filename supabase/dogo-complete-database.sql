-- Dogo: missing marketplace, B2B and storefront database objects. All or nothing.
begin;

-- ===== marketplace-checkout =====
-- Review in staging after marketplace-phase1.sql. Never apply directly to production.

create table public.marketplace_orders (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id),
 store_slug text not null, store_name text not null,
 token_hash text unique not null check(token_hash ~ '^[0-9a-f]{64}$'),
 request_hash text not null,
 customer_name text not null, phone text not null,
 fulfillment text not null check(fulfillment in ('pickup','delivery')),
 address text not null default '',
 items jsonb not null check(jsonb_typeof(items)='array'),
 subtotal numeric(12,2), delivery_fee numeric(12,2), total numeric(12,2),
 status text not null default 'received' check(status in ('received','awaiting_payment','payment_pending','payment_review','payment_failed','paid','preparing','ready_for_pickup','out_for_delivery','completed','declined','payment_reversed','test_paid')),
 receipt text, events jsonb not null default jsonb_build_array(jsonb_build_object('status','received','at',now())), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index marketplace_orders_business_idx on public.marketplace_orders(business_id,created_at desc);
create table public.marketplace_payment_destinations (
 business_id uuid primary key references public.businesses(id),
 enabled boolean not null default false,
 account_ref text not null check(char_length(account_ref) between 1 and 100),
 notification_id uuid not null,
 is_live boolean not null default false
);
create table public.marketplace_payment_attempts (
 id uuid primary key default gen_random_uuid(), order_id uuid not null unique references public.marketplace_orders(id),
 business_id uuid not null references public.businesses(id),
 amount numeric(12,2) not null check(amount>=1),
 account_ref text not null, notification_id uuid not null, is_live boolean not null,
 status text not null default 'initiating' check(status in ('initiating','pending','review','failed','success','reversed')),
 checkout_id text unique, redirect_url text, receipt text unique,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create function marketplace_private.order_event() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.status is distinct from old.status then new.events:=old.events||jsonb_build_array(jsonb_build_object('status',new.status,'at',now())); end if;
 return new;
end; $$;
revoke all on function marketplace_private.order_event() from public,anon,authenticated;
create trigger marketplace_order_event before update on public.marketplace_orders for each row execute function marketplace_private.order_event();
alter table public.marketplace_orders enable row level security;
alter table public.marketplace_payment_destinations enable row level security;
alter table public.marketplace_payment_attempts enable row level security;
revoke all on public.marketplace_orders,public.marketplace_payment_destinations,public.marketplace_payment_attempts from public,anon,authenticated;
grant select,insert,update on public.marketplace_orders,public.marketplace_payment_destinations,public.marketplace_payment_attempts to service_role;
-- Only platform moderators may inspect/set the explicitly verified receiving destination.
grant select,insert,update on public.marketplace_payment_destinations to authenticated;
create policy destination_read on public.marketplace_payment_destinations for select to authenticated using (marketplace_private.moderator());
create policy destination_insert on public.marketplace_payment_destinations for insert to authenticated with check (marketplace_private.moderator());
create policy destination_update on public.marketplace_payment_destinations for update to authenticated using (marketplace_private.moderator()) with check (marketplace_private.moderator());

-- Only the API service can call these RPCs; guest secrets and tenant checks live at that boundary.
create function public.marketplace_create_order(p_slug text,p_token_hash text,p_request_hash text,p_customer text,p_phone text,p_fulfillment text,p_address text,p_items jsonb)
returns public.marketplace_orders language plpgsql security invoker set search_path='' as $$
declare s public.marketplace_stores; o public.marketplace_orders; item jsonb; p public.products; l public.marketplace_listings; snapshots jsonb:='[]'; qty integer; subtotal numeric:=0; all_priced boolean:=true;
begin
 if p_token_hash !~ '^[0-9a-f]{64}$' or p_request_hash !~ '^[0-9a-f]{64}$' or char_length(p_customer) not between 1 and 100 or p_phone !~ '^254[17][0-9]{8}$' or p_fulfillment not in ('pickup','delivery') or char_length(p_address)>400 or (p_fulfillment='delivery' and char_length(p_address)<3) or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 25 then raise exception 'Invalid order'; end if;
 select * into o from public.marketplace_orders where token_hash=p_token_hash;
 if found then if o.request_hash<>p_request_hash then raise exception 'Order token already used'; end if; return o; end if;
 select st.* into s from public.marketplace_stores st join public.businesses b on b.id=st.business_id join public.marketplace_moderation m on m.business_id=st.business_id where st.slug=p_slug and st.published and b.active and m.approved;
 if not found then raise exception 'Store unavailable'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
  qty:=(item->>'quantity')::integer;
  if qty not between 1 and 99 or (select count(*) from jsonb_array_elements(p_items) x where x->>'product_id'=item->>'product_id')<>1 then raise exception 'Invalid quantities'; end if;
  select * into l from public.marketplace_listings where business_id=s.business_id and product_id=(item->>'product_id')::uuid;
  if not found then raise exception 'Product unavailable'; end if;
  select * into p from public.products where id=l.product_id and business_id=s.business_id and not archived;
  if not found or (lower(coalesce(p.item_type,'product'))<>'service' and p.stock<qty) then raise exception 'Product unavailable'; end if;
  if l.show_price then if p.price<0 or p.price>250000 then raise exception 'Invalid item price'; end if; subtotal:=subtotal+p.price*qty; else all_priced:=false; end if;
  snapshots:=snapshots||jsonb_build_array(jsonb_build_object('product_id',p.id,'name',p.name,'unit',p.unit,'quantity',qty,'unit_price',case when l.show_price then p.price else null end));
 end loop;
 insert into public.marketplace_orders(business_id,store_slug,store_name,token_hash,request_hash,customer_name,phone,fulfillment,address,items,subtotal)
 values(s.business_id,s.slug,s.name,p_token_hash,p_request_hash,p_customer,p_phone,p_fulfillment,case when p_fulfillment='delivery' then p_address else '' end,snapshots,case when all_priced then subtotal else null end)
 on conflict(token_hash) do nothing returning * into o;
 if not found then select * into o from public.marketplace_orders where token_hash=p_token_hash; if o.request_hash<>p_request_hash then raise exception 'Order token already used'; end if; end if;
 return o;
end; $$;

create function public.marketplace_confirm_order(p_order uuid,p_business uuid,p_delivery_fee numeric,p_quotes jsonb)
returns public.marketplace_orders language plpgsql security invoker set search_path='' as $$
declare o public.marketplace_orders; item jsonb; snapshots jsonb:='[]'; unit_price numeric; sub numeric:=0; p public.products;
begin
 select * into o from public.marketplace_orders where id=p_order and business_id=p_business for update;
 if not found or o.status<>'received' then raise exception 'Order cannot be confirmed'; end if;
 if not exists(select 1 from public.businesses b join public.marketplace_stores s on s.business_id=b.id join public.marketplace_moderation m on m.business_id=b.id where b.id=p_business and b.active and s.published and m.approved) then raise exception 'Store unavailable'; end if;
 if p_delivery_fee is null or p_delivery_fee<0 or p_delivery_fee>250000 or p_delivery_fee<>round(p_delivery_fee,2) or (o.fulfillment='pickup' and p_delivery_fee<>0) or jsonb_typeof(p_quotes)<>'object' then raise exception 'Invalid quote'; end if;
 for item in select value from jsonb_array_elements(o.items) loop
  select * into p from public.products where id=(item->>'product_id')::uuid and business_id=p_business and not archived;
  if not found or (lower(coalesce(p.item_type,'product'))<>'service' and p.stock<(item->>'quantity')::integer) then raise exception 'Stock unavailable'; end if;
  if not exists(select 1 from public.marketplace_listings where business_id=p_business and product_id=p.id) then raise exception 'Product unavailable'; end if;
  unit_price:=coalesce((item->>'unit_price')::numeric,(p_quotes->>(item->>'product_id'))::numeric);
  if unit_price is null or unit_price<0 or unit_price>250000 or unit_price<>round(unit_price,2) then raise exception 'Invalid item quote'; end if;
  sub:=sub+unit_price*(item->>'quantity')::integer;
  snapshots:=snapshots||jsonb_build_array(item||jsonb_build_object('unit_price',unit_price));
 end loop;
 if sub+p_delivery_fee<1 or sub+p_delivery_fee>250000 then raise exception 'Payable total must be between 1 and 250000 KES'; end if;
 update public.marketplace_orders set items=snapshots,subtotal=sub,delivery_fee=p_delivery_fee,total=sub+p_delivery_fee,status='awaiting_payment',updated_at=now() where id=o.id returning * into o;
 return o;
end; $$;

create function public.marketplace_claim_payment(p_order uuid,p_token_hash text,p_account_ref text,p_notification_id uuid,p_is_live boolean)
returns public.marketplace_payment_attempts language plpgsql security invoker set search_path='' as $$
declare o public.marketplace_orders; a public.marketplace_payment_attempts; d public.marketplace_payment_destinations; item jsonb; p public.products;
begin
 select * into o from public.marketplace_orders where id=p_order and token_hash=p_token_hash for update;
 if not found or o.status<>'awaiting_payment' then raise exception 'Payment unavailable'; end if;
 select * into d from public.marketplace_payment_destinations where business_id=o.business_id and enabled;
 if not found or d.account_ref<>p_account_ref or d.notification_id<>p_notification_id or d.is_live<>p_is_live then raise exception 'Payment destination not verified'; end if;
 if not exists(select 1 from public.businesses b join public.marketplace_stores s on s.business_id=b.id join public.marketplace_moderation m on m.business_id=b.id where b.id=o.business_id and b.active and s.published and m.approved) then raise exception 'Store unavailable'; end if;
 for item in select value from jsonb_array_elements(o.items) loop
  select * into p from public.products where id=(item->>'product_id')::uuid and business_id=o.business_id and not archived;
  if not found or (lower(coalesce(p.item_type,'product'))<>'service' and p.stock<(item->>'quantity')::integer) then raise exception 'Stock unavailable'; end if;
 end loop;
 insert into public.marketplace_payment_attempts(order_id,business_id,amount,account_ref,notification_id,is_live) values(o.id,o.business_id,o.total,d.account_ref,d.notification_id,d.is_live) returning * into a;
 update public.marketplace_orders set status='payment_pending',updated_at=now() where id=o.id;
 return a;
end; $$;

-- Atomic settlement. Called only after Pesapal GetTransactionStatus confirms reference,
-- currency, amount and status using credentials for the exact merchant account.
create function public.marketplace_settle_payment(p_attempt uuid,p_checkout text,p_receipt text,p_amount numeric)
returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.marketplace_payment_attempts;
begin
 select * into a from public.marketplace_payment_attempts where id=p_attempt for update;
 if not found then return false; end if;
 if a.status='success' then return a.receipt=p_receipt; end if;
 if a.status not in ('pending','review') or a.checkout_id is distinct from p_checkout or p_receipt is null or char_length(p_receipt) not between 1 and 128 or p_amount is distinct from a.amount then return false; end if;
 update public.marketplace_payment_attempts set status='success',receipt=p_receipt,updated_at=now() where id=a.id;
 update public.marketplace_orders set status=case when a.is_live then 'paid' else 'test_paid' end,receipt=p_receipt,updated_at=now() where id=a.order_id and status in ('payment_pending','payment_review');
 if not found then raise exception 'Order state mismatch'; end if;
 return true;
end; $$;
create function public.marketplace_terminal_payment(p_attempt uuid,p_checkout text,p_status text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.marketplace_payment_attempts;
begin
 select * into a from public.marketplace_payment_attempts where id=p_attempt for update;
 if not found or a.checkout_id is distinct from p_checkout then return false; end if;
 if p_status='failed' and a.status in ('pending','review') then
   update public.marketplace_payment_attempts set status='failed',updated_at=now() where id=a.id;
   update public.marketplace_orders set status='payment_failed',updated_at=now() where id=a.order_id and status in ('payment_pending','payment_review');
 elsif p_status='reversed' and a.status in ('success','pending','review') then
   update public.marketplace_payment_attempts set status='reversed',updated_at=now() where id=a.id;
   update public.marketplace_orders set status='payment_reversed',updated_at=now() where id=a.order_id;
 else return false;
 end if;
 return true;
end; $$;
revoke all on function public.marketplace_create_order(text,text,text,text,text,text,text,jsonb),public.marketplace_confirm_order(uuid,uuid,numeric,jsonb),public.marketplace_claim_payment(uuid,text,text,uuid,boolean),public.marketplace_settle_payment(uuid,text,text,numeric),public.marketplace_terminal_payment(uuid,text,text) from public,anon,authenticated;
grant execute on function public.marketplace_create_order(text,text,text,text,text,text,text,jsonb),public.marketplace_confirm_order(uuid,uuid,numeric,jsonb),public.marketplace_claim_payment(uuid,text,text,uuid,boolean),public.marketplace_settle_payment(uuid,text,text,numeric),public.marketplace_terminal_payment(uuid,text,text) to service_role;



-- ===== marketplace-reservations =====
-- Apply after marketplace-admin-operations.sql and marketplace-checkout.sql. Stock reservations for online orders.
-- Physical POS sales are never blocked: goods handed over at the counter win, and an
-- unpaid online order then fails the stock check before any money moves.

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



-- ===== marketplace-admission =====
-- Apply after marketplace experience. Existing selections remain private.

create or replace function marketplace_private.merchant_admin(bid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles p join public.businesses b on b.id=p.business_id
 where p.id=auth.uid() and b.id=bid and p.active and b.active and p.role='admin')
$$;
alter table public.marketplace_moderation add column state text not null default 'Draft',
 add column reason text, add column submitted_at timestamptz;
update public.marketplace_moderation set state=case when approved then 'Approved' else 'Suspended' end;
alter table public.marketplace_moderation add check(approved=(state='Approved'));
-- Do not erase reviews if this runs against a different baseline.
do $$ begin
 if exists(select from public.marketplace_listing_reviews where approved) then
  raise exception 'Preserve and reconcile prior approvals before rollout';
 end if;
end $$;
create table marketplace_private.blocks(bid uuid,pid uuid,reason text not null,primary key(bid,pid));
alter table marketplace_private.blocks enable row level security;
revoke all on marketplace_private.blocks from public,anon,authenticated;
revoke insert,update,delete on public.marketplace_moderation,public.marketplace_listings from authenticated;
grant update(show_price) on public.marketplace_listings to authenticated;
revoke execute on function marketplace_private.listing_review(uuid,uuid,boolean,text),
 public.marketplace_listing_review(uuid,uuid,boolean,text),marketplace_private.admin_review(uuid,boolean,text),
 public.marketplace_admin_review(uuid,boolean,text),marketplace_private.admin_authorize(uuid,text,boolean,text),
 public.marketplace_admin_authorize(uuid,text,boolean,text),marketplace_private.experience_publish_products(uuid[],boolean),
 public.marketplace_publish_products(uuid[],boolean) from public,anon,authenticated;

create function public.market_action(shop uuid, op text, ids uuid[] default '{}', note text default '', accepted boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare current_state text; target text; pid uuid; merchant boolean:=op in ('Publish','Unpublish','Submit');
begin
 if auth.uid() is null or op is null or not (case when merchant then marketplace_private.merchant_admin(shop)
 else marketplace_private.moderator() and (op in ('Take down','Clear','Suspend') or not marketplace_private.merchant_admin(shop)) end) then raise insufficient_privilege; end if;
 perform from public.marketplace_stores where business_id=shop for update;
 if not found then raise exception 'Save a storefront first'; end if;
 select state into current_state from public.marketplace_moderation where business_id=shop;
 current_state:=coalesce(current_state,'Draft');
 if not merchant and length(trim(coalesce(note,''))) not between 4 and 300 then raise exception 'Give a reason (4–300 characters)'; end if;
 if op in ('Publish','Unpublish') then
  if op='Publish' and accepted is not true then raise exception 'Accept the prohibited product rules'; end if;
  perform from public.products where business_id=shop and id=any(ids) order by id for update;
  if op='Publish' and exists(select from marketplace_private.blocks where bid=shop and blocks.pid=any(ids)) then raise exception 'Product taken down'; end if;
  perform marketplace_private.experience_publish_products(ids,op='Publish');
  if op='Publish' then
   insert into public.marketplace_listing_reviews
   select shop,id,true,marketplace_private.catalogue_fingerprint(name,category,description,photo_url),now()
   from public.products where business_id=shop and id=any(ids)
   on conflict(business_id,product_id) do update set approved=true,fingerprint=excluded.fingerprint,reviewed_at=now();
  end if;
 elsif op in ('Take down','Clear') then
  pid:=ids[1];
  if cardinality(ids)<>1 or not exists(select from public.products where business_id=shop and id=pid) then raise insufficient_privilege; end if;
  if op='Take down' then
   insert into marketplace_private.blocks values(shop,pid,note);
   update public.marketplace_listing_reviews set approved=false where business_id=shop and product_id=pid;
  else
   delete from marketplace_private.blocks b where b.bid=shop and b.pid=ids[1];
  end if;
 else
  if op in ('Submit','Approve','Restore') and not exists(
    select from public.marketplace_stores s join public.marketplace_listing_reviews r using(business_id)
    join public.products p on p.id=r.product_id and p.business_id=s.business_id
    where s.business_id=shop and trim(s.name)<>'' and trim(s.town)<>'' and r.approved and not p.archived
    and not p.track_lots and not p.track_serials) then raise exception 'Complete the profile and publish a product first'; end if;
  target:=case when op='Submit' and current_state in ('Draft','Rejected') then 'Pending'
   when op='Approve' and current_state='Pending' then 'Approved'
   when op='Reject' and current_state='Pending' then 'Rejected'
   when op='Suspend' and current_state='Approved' then 'Suspended'
   when op='Restore' and current_state='Suspended' then 'Approved' end;
  if target is null then raise exception 'Invalid store transition'; end if;
  insert into public.marketplace_moderation(business_id,approved,state,reason,submitted_at)
  values(shop,target='Approved',target,note,now()) on conflict(business_id) do update
  set approved=excluded.approved,state=target,reason=note,submitted_at=case when op='Submit' then now() else marketplace_moderation.submitted_at end;
 end if;
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(shop,auth.uid(),case when merchant then 'admin' else 'super_admin' end,'marketplace.'||op,
 jsonb_build_object('ids',ids,'reason',note,'accepted_v1',accepted,'at',now()));
end $$;
create function public.market_queue() returns setof jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.business_id,'name',s.name,'town',s.town,'contact',s.whatsapp,'about',s.about,
 'state',coalesce(m.state,'Draft'),'reason',m.reason,'submitted',m.submitted_at,'products',coalesce((
 select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'price',case when l.show_price then p.price end,
 'description',p.description,'blocked',b.reason,'published',coalesce(r.approved,false) and not p.archived))
 from public.products p left join public.marketplace_listings l on l.business_id=p.business_id and l.product_id=p.id
 left join public.marketplace_listing_reviews r on r.product_id=l.product_id and r.business_id=l.business_id
 left join marketplace_private.blocks b on b.bid=p.business_id and b.pid=p.id
 where p.business_id=s.business_id and (l.product_id is not null or b.pid is not null)),'[]'::jsonb))
 from public.marketplace_stores s left join public.marketplace_moderation m using(business_id)
 where marketplace_private.moderator() or marketplace_private.merchant_admin(s.business_id)
 order by m.submitted_at desc nulls last
$$;
revoke all on function public.market_action(uuid,text,uuid[],text,boolean),public.market_queue() from public,anon;
grant execute on function public.market_action(uuid,text,uuid[],text,boolean),public.market_queue() to authenticated;

create function marketplace_private.sync_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if to_jsonb(old)=to_jsonb(new) then return new; end if;
 update public.marketplace_listing_reviews set fingerprint=marketplace_private.catalogue_fingerprint(new.name,new.category,new.description,new.photo_url),
 approved=not(new.track_lots or new.track_serials or new.archived)
 where business_id=new.business_id and product_id=new.id and approved;
 if found then
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(new.business_id,auth.uid(),(select role from public.profiles where id=auth.uid()),'marketplace.edit',jsonb_build_object('id',new.id,'at',now()));
 end if;
 return new;
end $$;
create trigger sync_market after update of name,category,photo_url,description,price,unit,archived,track_lots,track_serials on public.products for each row execute function marketplace_private.sync_review();
create or replace function marketplace_private.stores(q text, store_slug text, take integer, skip integer)
returns table(slug text,name text,town text,about text,whatsapp text)
language sql stable security definer set search_path='' as $$
 select s.slug,s.name,s.town,s.about,s.whatsapp
 from public.marketplace_stores s join public.businesses b on b.id=s.business_id
 join public.marketplace_moderation m on m.business_id=s.business_id
 where s.published and b.active and m.approved
 and exists (select 1 from public.marketplace_listing_reviews r join public.products ep on ep.id=r.product_id and ep.business_id=r.business_id and not ep.archived join public.marketplace_listings el on el.business_id=r.business_id and el.product_id=r.product_id where r.business_id=s.business_id and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(ep.name,ep.category,ep.description,ep.photo_url))
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(s.name||' '||s.town),lower(left(q,100)))>0)
 order by s.name,s.slug limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;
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
 where s.published and b.active and m.approved and not p.archived and not p.track_lots and not p.track_serials
 and (lower(coalesce(p.item_type,'product'))='service' or p.stock is null or p.stock>0)
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(p.name||' '||coalesce(p.category,'')||' '||s.name||' '||s.town),lower(left(q,100)))>0)
 order by p.name,p.id limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;
notify pgrst, 'reload schema';



-- ===== marketplace-issues =====
-- Apply after marketplace-reservations.sql. Complaints, returns and refund requests.
-- Records decisions only: nothing here moves money.

create table public.marketplace_order_issues (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.marketplace_orders(id),
  business_id uuid not null references public.businesses(id),
  buyer_id uuid not null,
  kind text not null check (kind in ('complaint','return','refund')),
  message text not null check (char_length(message) between 10 and 1000),
  status text not null default 'open' check (status in ('open','accepted','rejected','resolved','escalated')),
  response text not null default '' check (char_length(response) <= 1000),
  history jsonb not null default jsonb_build_array(jsonb_build_object('status','open','at',now())),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index marketplace_issue_one_active on public.marketplace_order_issues(order_id) where status in ('open','accepted','escalated');
create index marketplace_issue_order_idx on public.marketplace_order_issues(order_id);
create index marketplace_issue_business_idx on public.marketplace_order_issues(business_id, created_at desc);
create index marketplace_issue_buyer_idx on public.marketplace_order_issues(buyer_id, created_at desc);
create function marketplace_private.issue_history() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.status is distinct from old.status then
    new.history := old.history || jsonb_build_array(jsonb_build_object('status',new.status,'at',now()));
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function marketplace_private.issue_history() from public, anon, authenticated;
create trigger marketplace_issue_history before update on public.marketplace_order_issues for each row execute function marketplace_private.issue_history();
alter table public.marketplace_order_issues enable row level security;
revoke all on public.marketplace_order_issues from public, anon, authenticated;
grant select, insert, update on public.marketplace_order_issues to service_role;
grant select on public.marketplace_order_issues to authenticated;
create policy issue_moderator_read on public.marketplace_order_issues for select to authenticated using (marketplace_private.moderator());



-- ===== marketplace-location-stock =====
-- Rehearse after register locations/finance/recovery and marketplace reservations.
-- One storefront fulfilment location; existing orders retain an immutable snapshot.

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



-- ===== b2b-phase1 =====
-- Dogo B2B phase 1 (review and stage as a Supabase migration; NOT applied to any project).
-- New objects only. Reads existing public.businesses, profiles, products, suppliers, purchase_orders.
-- Writes also reserve and restore linked POS stock on order acceptance/cancellation.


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




-- ===== b2b-paystack =====
-- Apply after b2b-phase1.sql. Existing attempts retain the Pesapal provider.

alter table public.b2b_payment_destinations add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
alter table public.b2b_payment_attempts add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
create or replace function b2b_private.bind_payment_provider() returns trigger language plpgsql set search_path='' as $$
begin
 select d.provider into strict new.provider from public.b2b_payment_destinations d
 where d.seller_id=new.seller_id and d.enabled and d.account_ref=new.account_ref and d.notification_id=new.notification_id and d.is_live=new.is_live for share;
 return new;
end $$;
revoke all on function b2b_private.bind_payment_provider() from public,anon,authenticated;
drop trigger if exists bind_payment_provider on public.b2b_payment_attempts;
create trigger bind_payment_provider before insert on public.b2b_payment_attempts for each row execute function b2b_private.bind_payment_provider();
create or replace function b2b_private.b2b_set_payment_destination(p_seller uuid,p_account text,p_notification uuid,p_live boolean,p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Platform owner review required'; end if;
 if p_enabled and not b2b_private.seller_available(p_seller) then raise exception 'Approve supplier first'; end if;
 insert into public.b2b_payment_destinations(seller_id,account_ref,notification_id,is_live,enabled,provider) values(p_seller,p_account,p_notification,p_live,p_enabled,'paystack')
 on conflict(seller_id) do update set account_ref=excluded.account_ref,notification_id=excluded.notification_id,is_live=excluded.is_live,enabled=excluded.enabled,provider=excluded.provider;
 insert into public.audit_log(actor_id,actor_role,action,details) values(auth.uid(),'super_admin','b2b.destination.review',jsonb_build_object('seller_id',p_seller,'enabled',p_enabled,'live',p_live,'reason',p_reason));
end $$;
create or replace function b2b_private.b2b_settle_gateway(p_attempt uuid,p_checkout uuid,p_state text,p_amount numeric,p_receipt text)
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
   values(o.id,a.amount,'Other',(case when a.provider='paystack' then 'Paystack:' else 'Pesapal:' end)||p_receipt,true,'Provider API verified',now());
  v_paid:=o.paid_amount+a.amount;
  update public.b2b_payment_attempts set status='success',receipt=p_receipt,updated_at=now() where id=a.id;
 elsif p_state='failed' then
  if a.status not in ('pending','review','initiating') then return; end if;
  update public.b2b_payment_attempts set status='failed',updated_at=now() where id=a.id;return;
 elsif p_state='reversed' then
  if a.status='reversed' then return; end if;
  if a.status='success' and a.is_live then
    v_paid:=o.paid_amount-a.amount;
    update public.b2b_payments set confirmed=false,rejected_at=now(),confirmation_note='Provider reversal verified' where order_id=o.id and reference=(case when a.provider='paystack' then 'Paystack:' else 'Pesapal:' end)||a.receipt;
    insert into public.b2b_disputes(order_id,opened_by,reason) values(o.id,o.created_by,a.provider||' payment reversed; reconcile stock, delivery and refund before closure.');
  elsif a.status='test_success' or a.status in ('pending','review','initiating') then
    update public.b2b_payment_attempts set status='reversed',updated_at=now() where id=a.id;return;
  else return; end if;
  update public.b2b_payment_attempts set status='reversed',updated_at=now() where id=a.id;
 else raise exception 'Unsupported provider status';end if;
 update public.b2b_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'paid' when v_paid>0 then 'part-paid' else 'unpaid' end where id=o.id;
 if o.buyer_po_id is not null then update public.purchase_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'Paid' when v_paid>0 then 'Part-paid' else 'Unpaid' end where id=o.buyer_po_id and business_id=o.buyer_business_id;end if;
 insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,a.provider||' verified: '||p_state);
end $$;
grant usage on schema b2b_private to authenticated,service_role;
-- Public API contracts delegate to guarded implementations in the private schema.
create or replace function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_set_payment_destination($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text), b2b_private.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text), b2b_private.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) to authenticated;
create or replace function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_settle_gateway($1,$2,$3,$4,$5); $$;
revoke all on function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text), b2b_private.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text), b2b_private.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) to service_role;




-- ===== marketplace-paystack =====
-- Apply after marketplace-checkout.sql, marketplace-reservations.sql and b2b-phase1.sql.
-- Historical attempts keep their original provider. No destination is enabled here.

alter table public.marketplace_payment_destinations add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
alter table public.marketplace_payment_attempts add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
create or replace function marketplace_private.bind_payment_provider() returns trigger language plpgsql set search_path='' as $$
begin
 select d.provider into strict new.provider from public.marketplace_payment_destinations d
 where d.business_id=new.business_id and d.enabled and d.account_ref=new.account_ref and d.notification_id=new.notification_id and d.is_live=new.is_live for share;
 return new;
end $$;
revoke all on function marketplace_private.bind_payment_provider() from public,anon,authenticated;
drop trigger if exists bind_payment_provider on public.marketplace_payment_attempts;
create trigger bind_payment_provider before insert on public.marketplace_payment_attempts for each row execute function marketplace_private.bind_payment_provider();



-- ===== dogo-storefronts =====
-- Apply after marketplace-admin-operations.sql. Paid dedicated links for the one shared storefront.
-- Expiry only stops the dedicated link: products, orders, the market profile and POS are untouched.

create table public.dogo_storefront_plan (
  id boolean primary key default true check (id),
  price_monthly numeric(10,2) check (price_monthly > 0),
  grace_days integer not null default 7 check (grace_days between 0 and 60)
);
insert into public.dogo_storefront_plan default values;
create table public.dogo_storefronts (
  business_id uuid primary key references public.marketplace_stores(business_id) on delete cascade,
  link_slug text not null unique check (link_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  paid_until timestamptz not null,
  suspended boolean not null default false
);
create table public.dogo_storefront_billing (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  months integer not null check (months between 1 and 24),
  amount numeric(10,2) not null check (amount >= 0),
  reference text not null unique check (char_length(reference) between 4 and 80),
  period_end timestamptz not null,
  recorded_by uuid not null,
  created_at timestamptz not null default now()
);
create index dogo_storefront_billing_business_idx on public.dogo_storefront_billing(business_id, created_at desc);
alter table public.dogo_storefront_plan enable row level security;
alter table public.dogo_storefronts enable row level security;
alter table public.dogo_storefront_billing enable row level security;
revoke all on public.dogo_storefront_plan, public.dogo_storefronts, public.dogo_storefront_billing from public, anon, authenticated;
grant select on public.dogo_storefront_plan to anon, authenticated;
grant select on public.dogo_storefronts, public.dogo_storefront_billing to authenticated;
create policy storefront_plan_read on public.dogo_storefront_plan for select to anon, authenticated using (true);
create policy storefront_read on public.dogo_storefronts for select to authenticated
  using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());
create policy storefront_billing_read on public.dogo_storefront_billing for select to authenticated
  using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());

create function marketplace_private.reserved_name(n text) returns boolean language sql immutable set search_path = '' as $$
  select n = any (array['www','api','id','admin','market','pos','app','mail','smtp','ftp','ns1','ns2','store','stores','shop','s','dogo','dogopos','dogo-market','support','help','billing','pay','payments','secure','login','static','assets','cdn','status','blog','dev','staging','test']);
$$;

create function marketplace_private.storefront_activate(p_business uuid, p_slug text, p_months integer, p_amount numeric, p_reference text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare until_ts timestamptz; prior public.dogo_storefront_billing;
begin
  if not marketplace_private.moderator() then raise exception 'Platform administrators only' using errcode='42501'; end if;
  if p_slug is null or marketplace_private.reserved_name(p_slug) then raise exception 'That link name is reserved' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('storefront:'||p_business::text, 0));
  select * into prior from public.dogo_storefront_billing where reference = p_reference;
  if found then
    if prior.business_id <> p_business then raise exception 'Payment reference already used' using errcode='23505'; end if;
    return prior.period_end;
  end if;
  select greatest(coalesce(max(paid_until), now()), now()) + make_interval(months => p_months) into until_ts
    from public.dogo_storefronts where business_id = p_business;
  insert into public.dogo_storefronts(business_id, link_slug, paid_until) values (p_business, p_slug, until_ts)
    on conflict (business_id) do update set link_slug = excluded.link_slug, paid_until = excluded.paid_until;
  insert into public.dogo_storefront_billing(business_id, months, amount, reference, period_end, recorded_by)
    values (p_business, p_months, p_amount, p_reference, until_ts, auth.uid());
  insert into public.audit_log(business_id, actor_id, actor_role, action, details)
    values (p_business, auth.uid(), 'super_admin', 'storefront.activate', jsonb_build_object('slug',p_slug,'months',p_months,'amount',p_amount,'reference',p_reference));
  return until_ts;
end $$;
create function marketplace_private.storefront_suspend(p_business uuid, p_suspended boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not marketplace_private.moderator() then raise exception 'Platform administrators only' using errcode='42501'; end if;
  if char_length(trim(coalesce(p_reason,''))) < 8 then raise exception 'Reason required' using errcode='22023'; end if;
  update public.dogo_storefronts set suspended = p_suspended where business_id = p_business;
  if not found then raise exception 'Storefront not found' using errcode='22023'; end if;
  insert into public.audit_log(business_id, actor_id, actor_role, action, details)
    values (p_business, auth.uid(), 'super_admin', 'storefront.suspend', jsonb_build_object('suspended',p_suspended,'reason',p_reason));
end $$;
create function marketplace_private.storefront_set_plan(p_price numeric, p_grace integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not marketplace_private.moderator() then raise exception 'Platform administrators only' using errcode='42501'; end if;
  update public.dogo_storefront_plan set price_monthly = p_price, grace_days = p_grace where id;
end $$;
-- Public: maps a link name to the store slug and says whether the paid link is live.
create function marketplace_private.storefront_resolve(p_link text)
returns table(store_slug text, active boolean) language sql stable security definer set search_path = '' as $$
  select s.slug, not f.suspended and b.active and f.paid_until + make_interval(days => p.grace_days) > now()
  from public.dogo_storefronts f
  join public.marketplace_stores s on s.business_id = f.business_id
  join public.businesses b on b.id = f.business_id
  cross join public.dogo_storefront_plan p
  where f.link_slug = lower(p_link);
$$;
create function public.storefront_activate(p_business uuid, p_slug text, p_months integer, p_amount numeric, p_reference text)
returns timestamptz language sql security invoker set search_path='' as $$ select marketplace_private.storefront_activate(p_business,p_slug,p_months,p_amount,p_reference) $$;
create function public.storefront_suspend(p_business uuid, p_suspended boolean, p_reason text)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.storefront_suspend(p_business,p_suspended,p_reason) $$;
create function public.storefront_set_plan(p_price numeric, p_grace integer)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.storefront_set_plan(p_price,p_grace) $$;
create function public.storefront_resolve(p_link text)
returns table(store_slug text, active boolean) language sql stable security invoker set search_path='' as $$ select * from marketplace_private.storefront_resolve(p_link) $$;
revoke all on function marketplace_private.reserved_name(text),
  marketplace_private.storefront_activate(uuid,text,integer,numeric,text), public.storefront_activate(uuid,text,integer,numeric,text),
  marketplace_private.storefront_suspend(uuid,boolean,text), public.storefront_suspend(uuid,boolean,text),
  marketplace_private.storefront_set_plan(numeric,integer), public.storefront_set_plan(numeric,integer),
  marketplace_private.storefront_resolve(text), public.storefront_resolve(text) from public, anon, authenticated;
grant execute on function marketplace_private.storefront_activate(uuid,text,integer,numeric,text), public.storefront_activate(uuid,text,integer,numeric,text),
  marketplace_private.storefront_suspend(uuid,boolean,text), public.storefront_suspend(uuid,boolean,text),
  marketplace_private.storefront_set_plan(numeric,integer), public.storefront_set_plan(numeric,integer) to authenticated;
grant execute on function marketplace_private.storefront_resolve(text), public.storefront_resolve(text) to anon, authenticated;



-- ===== dogo-revenue =====
-- Rehearse after marketplace-experience.sql. No billing or provider activation.

create table if not exists public.dogo_revenue_channels(
 channel text primary key check(channel in ('subscriptions','promoted_listings','contextual_ads','analytics_reports','payment_commissions')),
 enabled boolean not null default false,
 approval_reference text,
 updated_at timestamptz not null default now(),
 check(channel<>'payment_commissions' or not enabled),
 check(channel<>'analytics_reports' or not enabled or char_length(trim(coalesce(approval_reference,'')))>=8)
);
insert into public.dogo_revenue_channels(channel) values('subscriptions'),('promoted_listings'),('contextual_ads'),('analytics_reports'),('payment_commissions') on conflict do nothing;
create table if not exists public.dogo_sponsorships(
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null, product_id uuid not null,
 headline text not null check(char_length(trim(headline)) between 3 and 100),
 channel text not null references public.dogo_revenue_channels(channel) check(channel in ('promoted_listings','contextual_ads')),
 starts_at timestamptz not null,ends_at timestamptz not null,
 enabled boolean not null default false,
 check(ends_at>starts_at),
 foreign key(business_id,product_id) references public.marketplace_listings(business_id,product_id) on delete cascade
);
alter table public.dogo_revenue_channels enable row level security;
alter table public.dogo_sponsorships enable row level security;
revoke all on public.dogo_revenue_channels,public.dogo_sponsorships from public,anon,authenticated;
grant select,insert,update,delete on public.dogo_sponsorships to authenticated;
grant select,update on public.dogo_revenue_channels to authenticated;
create policy revenue_owner on public.dogo_revenue_channels for all to authenticated
 using((select public.dogo_is_primary_owner()))
 with check((select public.dogo_is_primary_owner()));
create policy sponsorship_owner on public.dogo_sponsorships for all to authenticated
 using((select public.dogo_is_primary_owner()))
 with check((select public.dogo_is_primary_owner()));
create function marketplace_private.experience_sponsored_products(p_query text default '')
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(row_to_json(items)),'[]'::jsonb) from (
  select c.id campaign_id,c.headline,c.channel,p.id product_id,s.slug,s.name store_name,s.town,s.whatsapp,
  p.name,p.category,case when l.show_price then p.price end price,p.unit,left(coalesce(p.description,''),600) description,
  case when p.photo_url like 'https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/%' then p.photo_url end photo_url
  from public.dogo_sponsorships c join public.dogo_revenue_channels ch on ch.channel=c.channel and ch.enabled
  join public.marketplace_listings l on l.business_id=c.business_id and l.product_id=c.product_id
  join public.products p on p.business_id=l.business_id and p.id=l.product_id and not p.archived
  join public.marketplace_stores s on s.business_id=l.business_id and s.published
  join public.businesses b on b.id=s.business_id and b.active
  join public.marketplace_moderation m on m.business_id=s.business_id and m.approved
  join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id and r.approved
   and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url)
  where c.enabled and now()>=c.starts_at and now()<c.ends_at
   -- Sponsorship cannot bypass the canonical catalogue's location/stock/type gates.
   and exists(select 1 from marketplace_private.products(p.name,s.slug,60,0) eligible where eligible.product_id=p.id)
   and exists(select 1 from marketplace_private.merchant_authorizations a join public.profiles u on u.id=a.user_id and u.business_id=a.business_id and u.active and u.role='admin' where a.business_id=s.business_id)
   and (coalesce(p_query,'')='' or strpos(lower(p.name||' '||coalesce(p.category,'')||' '||s.town),lower(left(p_query,100)))>0)
  order by c.starts_at,c.id limit 3
 ) items;
$$;
create function public.dogo_sponsored_products(p_query text default '')
returns jsonb language sql stable security invoker set search_path='' as $$ select marketplace_private.experience_sponsored_products(p_query); $$;
revoke all on function marketplace_private.experience_sponsored_products(text) from public,anon,authenticated;
grant execute on function marketplace_private.experience_sponsored_products(text) to anon,authenticated;
create index dogo_sponsorships_active_window on public.dogo_sponsorships(starts_at,ends_at) where enabled;
create index marketplace_orders_aggregate_period on public.marketplace_orders(created_at)
 where receipt is not null and stock_state='deducted';
create function marketplace_private.experience_market_insights(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not marketplace_private.experience_primary_owner() then raise exception 'Primary owner only' using errcode='42501'; end if;
 if p_days not in (7,30,90) or p_days is null then raise exception 'Choose 7, 30 or 90 days'; end if;
 if not exists(select 1 from public.dogo_revenue_channels where channel='analytics_reports' and enabled and char_length(trim(approval_reference))>=8) then raise exception 'Approve the analytics agreement and enable aggregate reports first' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(cohorts)),'[]'::jsonb) into result from (
  select date_trunc('week',o.created_at)::date week,coalesce(nullif(trim(s.town),''),'Kenya') region,
   coalesce(nullif(trim(p.category),''),'General') category,count(distinct o.business_id) merchants,
   count(distinct o.id) orders,round(sum(coalesce((i->>'unit_price')::numeric,0)*(i->>'quantity')::numeric)/1000)*1000 merchandise_gmv_kes_rounded
  from public.marketplace_orders o join public.marketplace_stores s on s.business_id=o.business_id
  cross join lateral jsonb_array_elements(o.items) i
  join public.products p on p.id=(i->>'product_id')::uuid and p.business_id=o.business_id
  where o.created_at>=now()-make_interval(days=>p_days) and o.receipt is not null and o.stock_state='deducted'
   and o.status in ('paid','preparing','ready_for_pickup','out_for_delivery','completed')
  group by 1,2,3 having count(distinct o.business_id)>=10 and count(distinct o.id)>=20
  order by 1 desc,2,3 limit 1000
 ) cohorts;
 return jsonb_build_object('minimum_merchants',10,'minimum_orders',20,'gmv_rounding_kes',1000,'days',p_days,'cohorts',result);
end $$;
create function public.dogo_market_insights(p_days integer default 30)
returns jsonb language sql stable security invoker set search_path='' as $$ select marketplace_private.experience_market_insights(p_days); $$;
revoke all on function marketplace_private.experience_market_insights(integer),public.dogo_market_insights(integer) from public,anon,authenticated;
grant execute on function marketplace_private.experience_market_insights(integer),public.dogo_market_insights(integer) to authenticated;
revoke all on function public.dogo_sponsored_products(text) from public,anon,authenticated;
grant execute on function public.dogo_sponsored_products(text) to anon,authenticated;
notify pgrst,'reload schema';



-- ===== dogo-experiments =====
-- Dogo Market UX analytics and A/B layout experiments. Additive; apply after marketplace-checkout.sql.
-- Events are anonymous (random browser id). Revenue is always read from marketplace_orders, never from the client.
-- Rollback: supabase/rollback/dogo-experiments.sql

create schema if not exists marketplace_private;

create table marketplace_private.experiments (
 id text primary key check (id ~ '^[a-z0-9_-]{3,40}$'),
 control text not null check (control in ('grid','cards','list')),
 treatment text not null check (treatment in ('grid','cards','list') and treatment <> control),
 treatment_share integer not null default 50 check (treatment_share between 1 and 99),
 status text not null default 'draft' check (status in ('draft','running','paused','stopped')),
 min_sample integer not null default 200 check (min_sample between 30 and 100000),
 starts_at timestamptz, ends_at timestamptz,
 created_at timestamptz not null default now()
);
create unique index experiments_one_running on marketplace_private.experiments ((true)) where status='running';

create table marketplace_private.ux_events (
 id uuid primary key,
 visitor uuid not null,
 event text not null check (event in ('view','impression','detail','add_to_cart','search','checkout_open','order_placed','lcp')),
 experiment text references marketplace_private.experiments(id),
 variant text check (variant in ('control','treatment')),
 layout text not null check (layout in ('grid','cards','list')),
 value integer check (value between 0 and 3600000),
 order_id uuid,
 created_at timestamptz not null default now()
);
create unique index ux_events_one_order on marketplace_private.ux_events (order_id) where event='order_placed';
create index ux_events_recent on marketplace_private.ux_events (created_at);
create index ux_events_visitor on marketplace_private.ux_events (visitor, created_at);
create index ux_events_experiment on marketplace_private.ux_events (experiment) where experiment is not null;
alter table marketplace_private.experiments enable row level security;
alter table marketplace_private.ux_events enable row level security;
revoke all on marketplace_private.experiments, marketplace_private.ux_events from public, anon, authenticated;

create function marketplace_private.dogo_ux_config() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'control',control,'treatment',treatment,'share',treatment_share)
 from marketplace_private.experiments
 where status='running' and (ends_at is null or ends_at>now()) limit 1
$$;

create function marketplace_private.dogo_ux_track(p_visitor uuid, p_events jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare e jsonb; n integer := 0; used integer; hit integer;
begin
 if p_visitor is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 20 then return 0; end if;
 -- A fresh visitor id resets the per-browser cap, so the table also has an hourly ceiling.
 if (select count(*) from marketplace_private.ux_events where created_at>now()-interval '1 hour') >= 50000 then return 0; end if;
 select count(*) into used from marketplace_private.ux_events where visitor=p_visitor and created_at>now()-interval '1 day';
 for e in select * from jsonb_array_elements(p_events) loop
  exit when used+n >= 500;
  begin
   insert into marketplace_private.ux_events(id,visitor,event,experiment,variant,layout,value,order_id)
   select (e->>'id')::uuid, p_visitor, e->>'event', x.id,
          case when x.id is null then null else e->>'variant' end, e->>'layout', (e->>'value')::integer,
          case when e->>'event'='order_placed' then (e->>'order_id')::uuid end
   from (select 1) one left join marketplace_private.experiments x on x.id=e->>'experiment' and x.status='running'
   where e->>'event' <> 'order_placed' or exists (
    select 1 from public.marketplace_orders o where o.id=(e->>'order_id')::uuid and o.created_at>now()-interval '1 hour')
   on conflict do nothing;
   get diagnostics hit = row_count; n := n+hit;
  exception when others then null; -- a malformed event never blocks the rest
  end;
 end loop;
 return n;
end $$;

create function marketplace_private.require_owner() returns void language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner)
 then raise exception 'Platform owner only' using errcode='42501'; end if;
end $$;

create function marketplace_private.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform marketplace_private.require_owner();
 insert into marketplace_private.experiments(id,control,treatment,treatment_share,status,min_sample,starts_at,ends_at)
 values(p_id,p_control,p_treatment,p_share,p_status,p_min_sample,
        case when p_status='running' then now() end, now()+make_interval(days=>greatest(1,least(p_days,90))))
 on conflict (id) do update set status=excluded.status, ends_at=excluded.ends_at,
  starts_at=coalesce(marketplace_private.experiments.starts_at, excluded.starts_at);
 -- Layouts, share and sample size are fixed once created so attribution stays consistent.
end $$;

create function marketplace_private.dogo_ux_report(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare since timestamptz := now()-make_interval(days=>greatest(1,least(coalesce(p_days,30),180))); result jsonb;
begin
 perform marketplace_private.require_owner();
 with e as (select * from marketplace_private.ux_events where created_at>=since),
 v as (
  select coalesce(e.experiment,'') experiment, coalesce(e.variant,'') variant, e.layout, e.visitor,
   bool_or(event='add_to_cart') carted, bool_or(event='order_placed') ordered,
   count(*) filter (where event='order_placed') orders,
   coalesce(sum(o.total) filter (where event='order_placed' and o.status in ('paid','preparing','ready_for_pickup','out_for_delivery','completed')),0) revenue,
   count(*) filter (where event='order_placed' and o.status in ('paid','preparing','ready_for_pickup','out_for_delivery','completed')) paid_orders,
   coalesce(sum(value) filter (where event='impression'),0) impressions,
   count(*) filter (where event='detail') clicks,
   count(*) filter (where event='search') searches,
   count(*) filter (where event='search' and value>0) searches_found,
   percentile_cont(0.5) within group (order by value) filter (where event='order_placed') checkout_ms,
   percentile_cont(0.75) within group (order by value) filter (where event='lcp') lcp_ms
  from e left join public.marketplace_orders o on o.id=e.order_id
  group by 1,2,3,4
 ),
 g as (
  select experiment, variant, layout, count(*) visitors, count(*) filter (where carted) carted,
   count(*) filter (where ordered) converted, count(*) filter (where carted and not ordered) abandoned,
   sum(orders) orders, sum(paid_orders) paid_orders, sum(revenue) revenue, sum(impressions) impressions, sum(clicks) clicks,
   sum(searches) searches, sum(searches_found) searches_found,
   percentile_cont(0.5) within group (order by checkout_ms) checkout_ms,
   percentile_cont(0.75) within group (order by lcp_ms) lcp_ms
  from v group by 1,2,3
 )
 select jsonb_build_object(
  'since', since,
  'groups', coalesce((select jsonb_agg(to_jsonb(g) order by experiment, variant, layout) from g),'[]'::jsonb),
  'experiments', coalesce((select jsonb_agg(to_jsonb(x) order by created_at desc) from marketplace_private.experiments x),'[]'::jsonb),
  'merchants', (select jsonb_build_object(
     'published', count(*),
     'with_orders', count(*) filter (where exists (select 1 from public.marketplace_orders o where o.business_id=l.business_id and o.created_at>=since)),
     'retained', count(*) filter (where exists (select 1 from public.marketplace_orders o where o.business_id=l.business_id and o.created_at>=since)
                  and exists (select 1 from public.marketplace_orders o where o.business_id=l.business_id and o.created_at<since)))
    from public.marketplace_listings l)
 ) into result;
 return result;
end $$;

revoke all on function marketplace_private.require_owner() from public, anon, authenticated;
revoke all on function marketplace_private.dogo_ux_config(), marketplace_private.dogo_ux_track(uuid,jsonb), marketplace_private.dogo_ux_save(text,text,text,integer,text,integer,integer), marketplace_private.dogo_ux_report(integer) from public, anon, authenticated;
grant execute on function marketplace_private.dogo_ux_config(), marketplace_private.dogo_ux_track(uuid,jsonb) to anon, authenticated;
grant execute on function marketplace_private.dogo_ux_save(text,text,text,integer,text,integer,integer), marketplace_private.dogo_ux_report(integer) to authenticated;
-- Public API contracts delegate to guarded implementations in the private schema.
create function public.dogo_ux_config() returns jsonb
language sql stable security invoker set search_path='' as $$ select * from marketplace_private.dogo_ux_config(); $$;
revoke all on function public.dogo_ux_config(), marketplace_private.dogo_ux_config() from public,anon,authenticated,service_role;
grant execute on function public.dogo_ux_config(), marketplace_private.dogo_ux_config() to anon,authenticated;
create function public.dogo_ux_report(p_days integer DEFAULT 30) returns jsonb
language sql stable security invoker set search_path='' as $$ select * from marketplace_private.dogo_ux_report($1); $$;
revoke all on function public.dogo_ux_report(p_days integer), marketplace_private.dogo_ux_report(p_days integer) from public,anon,authenticated,service_role;
grant execute on function public.dogo_ux_report(p_days integer), marketplace_private.dogo_ux_report(p_days integer) to authenticated;
create function public.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer) returns void
language sql volatile security invoker set search_path='' as $$ select * from marketplace_private.dogo_ux_save($1,$2,$3,$4,$5,$6,$7); $$;
revoke all on function public.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer), marketplace_private.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer) from public,anon,authenticated,service_role;
grant execute on function public.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer), marketplace_private.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer) to authenticated;
create function public.dogo_ux_track(p_visitor uuid, p_events jsonb) returns integer
language sql volatile security invoker set search_path='' as $$ select * from marketplace_private.dogo_ux_track($1,$2); $$;
revoke all on function public.dogo_ux_track(p_visitor uuid, p_events jsonb), marketplace_private.dogo_ux_track(p_visitor uuid, p_events jsonb) from public,anon,authenticated,service_role;
grant execute on function public.dogo_ux_track(p_visitor uuid, p_events jsonb), marketplace_private.dogo_ux_track(p_visitor uuid, p_events jsonb) to anon,authenticated;




-- ===== reviews =====
create table public.marketplace_reviews(
 order_id uuid not null references public.marketplace_orders(id) on delete cascade, product_id uuid not null,
 business_id uuid not null, rating int not null check(rating between 1 and 5), comment text not null default '' check(char_length(comment)<=500),
 created_at timestamptz not null default now(), primary key(order_id,product_id));
alter table public.marketplace_reviews enable row level security;
revoke all on public.marketplace_reviews from anon,authenticated;
create function public.marketplace_save_review(p_order uuid,p_product uuid,p_rating int,p_comment text) returns void language sql security definer set search_path='' as $$
 insert into public.marketplace_reviews(order_id,product_id,business_id,rating,comment)
 select o.id,p_product,o.business_id,p_rating,p_comment from public.marketplace_orders o where o.id=p_order and o.status='completed'
 on conflict(order_id,product_id) do update set rating=excluded.rating,comment=excluded.comment $$;
revoke all on function public.marketplace_save_review(uuid,uuid,int,text) from public,anon,authenticated;
grant execute on function public.marketplace_save_review(uuid,uuid,int,text) to service_role;

create or replace function public.marketplace_extras(ids uuid[]) returns setof jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('product_id',p.id,'group',p.variant_group,'gallery',p.gallery,'size_guide',p.size_guide,
  'was_price',case when l.show_price and p.was_price>p.price then p.was_price end,'offer_ends',p.offer_ends,
  'rating',(select round(avg(r.rating),1) from public.marketplace_reviews r where r.product_id=p.id),
  'reviews',(select coalesce(jsonb_agg(x),'[]') from (select r.rating,r.comment from public.marketplace_reviews r where r.product_id=p.id order by r.created_at desc limit 5) x))
 from public.products p join public.marketplace_listings l on l.product_id=p.id and l.business_id=p.business_id
 where p.id=any(ids[1:60]) and not p.archived $$;

notify pgrst, 'reload schema';
commit;