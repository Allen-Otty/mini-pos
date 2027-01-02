-- After admission, discovery, checkout, reservations and Paystack. No programme is enabled here.
begin;
-- SECURITY INVOKER checkout functions need explicit access on projects without default grants.
grant select on public.marketplace_stores,public.marketplace_listings,public.marketplace_moderation to service_role;
-- Bind history in the same transaction as the reservation. Only the verified API supplies p_buyer.
create function public.market_buyer_order(p_buyer uuid,p_slug text,p_token_hash text,p_request_hash text,
 p_customer text,p_phone text,p_fulfillment text,p_address text,p_items jsonb)
returns public.marketplace_orders language plpgsql security invoker set search_path='' as $$
declare o public.marketplace_orders;
begin
 if p_buyer is null then raise insufficient_privilege; end if;
 -- Serialize first-order checks against simultaneous welcome/referral claims.
 perform pg_advisory_xact_lock(hashtextextended('wallet:'||p_buyer,0));
 o:=public.marketplace_create_order(p_slug,p_token_hash,p_request_hash,p_customer,p_phone,p_fulfillment,p_address,p_items);
 update public.marketplace_orders set buyer_id=p_buyer where id=o.id and buyer_id is null;
 select * into strict o from public.marketplace_orders where id=o.id and buyer_id=p_buyer;
 return o;
end $$;
revoke all on function public.market_buyer_order(uuid,text,text,text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.market_buyer_order(uuid,text,text,text,text,text,text,text,jsonb) to service_role;

-- Owner-approved, shop-funded terms only. Vouchers are KES discounts, coins are non-cash.
create table marketplace_private.terms(
 shop uuid primary key references public.businesses(id), enabled boolean not null default false,
 welcome numeric(10,2) not null check(welcome>0), minimum numeric(10,2) not null check(minimum>=welcome+1),
 order_coins int not null check(order_coins between 0 and 10000),
 review_coins int not null check(review_coins between 0 and 10000),
 referral_coins int not null check(referral_coins between 0 and 10000),
 approval text not null check(length(trim(approval))>=8)
);
create table marketplace_private.members(
 buyer uuid primary key, code uuid unique not null default gen_random_uuid(),
 referred_by uuid references marketplace_private.members(buyer), check(buyer<>referred_by)
);
create table marketplace_private.vouchers(
 shop uuid references marketplace_private.terms(shop), buyer uuid references marketplace_private.members(buyer),
 amount numeric not null, minimum numeric not null, used_on uuid unique references public.marketplace_orders(id),
 primary key(shop,buyer)
);
create table marketplace_private.coins(
 buyer uuid not null, source uuid not null references public.marketplace_orders(id),
 kind text not null check(kind in ('order','review','referral')), amount int not null check(amount>0),
 created_at timestamptz not null default now(),primary key(source,kind)
);
create index coins_buyer on marketplace_private.coins(buyer);
alter table marketplace_private.terms enable row level security;
alter table marketplace_private.members enable row level security;
alter table marketplace_private.vouchers enable row level security;
alter table marketplace_private.coins enable row level security;
revoke all on marketplace_private.terms,marketplace_private.members,marketplace_private.vouchers,
 marketplace_private.coins from public,anon,authenticated;

create function public.market_wallet(collect uuid default null, referral uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=marketplace_private.shopper(); friend uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('wallet:'||uid,0));
 insert into marketplace_private.members(buyer) values(uid) on conflict do nothing;
 perform from marketplace_private.members where buyer=uid for update;
 if referral is not null then
  select buyer into friend from marketplace_private.members where code=referral and buyer<>uid and referred_by is distinct from uid;
  if friend is null or exists(select from public.marketplace_orders where buyer_id=uid) then raise invalid_parameter_value; end if;
  update marketplace_private.members set referred_by=friend where buyer=uid and referred_by is null;
  if not found then raise invalid_parameter_value; end if;
 end if;
 if collect is not null then
  insert into marketplace_private.vouchers(shop,buyer,amount,minimum)
   select t.shop,uid,t.welcome,t.minimum from marketplace_private.terms t
   join public.marketplace_stores s on s.business_id=t.shop and s.published
   join public.marketplace_moderation m on m.business_id=t.shop and m.approved
   join public.businesses b on b.id=t.shop and b.active
   where t.shop=collect and t.enabled and not exists(select from public.marketplace_orders o
      where o.buyer_id=uid and o.business_id=collect and o.status not in ('declined'))
   on conflict do nothing;
  if not found then raise invalid_parameter_value; end if;
 end if;
 return jsonb_build_object('code',(select code from marketplace_private.members where buyer=uid),
  'canRefer',not exists(select from public.marketplace_orders where buyer_id=uid)
    and not exists(select from marketplace_private.members where buyer=uid and referred_by is not null),
  'coins',(select coalesce(sum(c.amount),0) from marketplace_private.coins c
    join public.marketplace_orders o on o.id=c.source and o.status='completed' where c.buyer=uid),
  'vouchers',coalesce((select jsonb_agg(jsonb_build_object('shop',t.shop,'name',s.name,
    'amount',coalesce(v.amount,t.welcome),'minimum',coalesce(v.minimum,t.minimum),
    'collected',v.buyer is not null,'orderCoins',t.order_coins,'reviewCoins',t.review_coins,'referralCoins',t.referral_coins))
    from marketplace_private.terms t join public.marketplace_stores s on s.business_id=t.shop and s.published
    join public.marketplace_moderation m on m.business_id=t.shop and m.approved
    join public.businesses b on b.id=t.shop and b.active
    left join marketplace_private.vouchers v on v.shop=t.shop and v.buyer=uid
    where t.enabled and v.used_on is null and (v.buyer is not null or not exists(
     select from public.marketplace_orders o where o.buyer_id=uid and o.business_id=t.shop and o.status not in ('declined')))),'[]'));
end $$;

alter table public.marketplace_orders add column voucher_discount numeric(10,2) not null default 0 check(voucher_discount>=0);
create function marketplace_private.apply_voucher() returns trigger language plpgsql security definer set search_path='' as $$
declare discount numeric;
begin
 -- Refuse a taken-down or unpublished item even when it was in a cart
 -- before moderation. Never prevent settlement once a payment is in flight.
 if new.status in ('awaiting_payment','payment_pending') and old.status is distinct from new.status
 and exists(select from jsonb_array_elements(new.items) i where not exists(
    select from public.marketplace_listing_reviews r
    join public.marketplace_listings l using(business_id,product_id)
    join public.products p on p.id=r.product_id and p.business_id=r.business_id
    where r.business_id=new.business_id and r.product_id=(i->>'product_id')::uuid and r.approved
    and not p.archived and not p.track_lots and not p.track_serials
    and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url)))
 then raise exception 'Product no longer available'; end if;
 if new.status='awaiting_payment' and old.status='received' then
   update marketplace_private.vouchers v set used_on=new.id where shop=new.business_id and buyer=new.buyer_id
    and used_on is null and new.subtotal>=minimum and exists(select from marketplace_private.terms t where t.shop=v.shop and t.enabled)
    returning amount into discount;
   if found then new.voucher_discount:=discount; new.total:=new.total-discount; end if;
 elsif new.status='declined' and old.status is distinct from new.status then
   update marketplace_private.vouchers set used_on=null where used_on=new.id;
 end if;
 return new;
end $$;
create trigger market_apply_voucher before update of status on public.marketplace_orders
 for each row execute function marketplace_private.apply_voucher();

-- Require settled live money and successful fulfilment. Never issue credits for test mode.
create function marketplace_private.paid(o public.marketplace_orders) returns boolean
language sql stable security definer set search_path='' as $$
 select o.status='completed' and o.stock_state='deducted' and exists(
  select from public.marketplace_payment_attempts a where a.order_id=o.id and a.business_id=o.business_id
  and a.status='success' and a.is_live and a.amount=o.total and a.provider='paystack')
$$;
create function marketplace_private.earn_coins() returns trigger language plpgsql security definer set search_path='' as $$
declare t marketplace_private.terms; friend uuid;
begin
 if new.buyer_id is null or exists(select from public.profiles where id=new.buyer_id and business_id=new.business_id) or not marketplace_private.paid(new) then return new; end if;
 select * into t from marketplace_private.terms where shop=new.business_id and enabled;
 if not found then return new; end if;
 if t.order_coins>0 then insert into marketplace_private.coins values(new.buyer_id,new.id,'order',t.order_coins) on conflict do nothing; end if;
 if new.fulfillment='delivery' and old.status='out_for_delivery' and t.referral_coins>0 then
   update marketplace_private.members set referral_order=new.id where buyer=new.buyer_id and referred_by is not null
    and referral_order is null and not exists(select from public.profiles p where p.id=referred_by and p.business_id=new.business_id)
    returning referred_by into friend;
   if found then insert into marketplace_private.coins values(friend,new.id,'referral',t.referral_coins) on conflict do nothing; end if;
 end if;
 return new;
end $$;
alter table marketplace_private.members add column referral_order uuid unique references public.marketplace_orders(id);
create trigger market_completed after update of status on public.marketplace_orders
 for each row when(new.status='completed' and old.status is distinct from new.status) execute function marketplace_private.earn_coins();

create or replace function public.marketplace_save_review(p_order uuid,p_product uuid,p_rating int,p_comment text)
returns void language plpgsql security definer set search_path='' as $$
declare o public.marketplace_orders;
begin
 select * into o from public.marketplace_orders where id=p_order for share;
 if not found or o.buyer_id is null or not marketplace_private.paid(o) or not exists(
  select from jsonb_array_elements(o.items) i where i->>'product_id'=p_product::text)
  or exists(select from public.profiles p where p.id=o.buyer_id and p.business_id=o.business_id)
 then raise insufficient_privilege; end if;
 insert into public.marketplace_reviews(order_id,product_id,business_id,rating,comment)
 values(o.id,p_product,o.business_id,p_rating,trim(p_comment))
 on conflict(order_id,product_id) do update set rating=excluded.rating,comment=excluded.comment;
 insert into marketplace_private.coins(buyer,source,kind,amount)
 select o.buyer_id,o.id,'review',review_coins from marketplace_private.terms where shop=o.business_id and enabled and review_coins>0
 on conflict do nothing;
end $$;
revoke all on function public.marketplace_save_review(uuid,uuid,int,text) from public,anon,authenticated;
grant execute on function public.marketplace_save_review(uuid,uuid,int,text) to service_role;
revoke all on function marketplace_private.apply_voucher(),marketplace_private.paid(public.marketplace_orders),
 marketplace_private.earn_coins(),public.market_wallet(uuid,uuid) from public,anon,authenticated;
grant execute on function public.market_wallet(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
