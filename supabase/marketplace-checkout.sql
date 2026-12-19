-- Review in staging after marketplace-phase1.sql. Never apply directly to production.
begin;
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
commit;
