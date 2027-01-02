-- After admission, checkout, location stock, product options and market media. No activation of payment or reward programmes.
begin;
-- Some installations already have the gallery and offers RPCs, without checkout
-- or reviews. Preserve their products and the existing expiration job.
alter table public.products
 add column if not exists gallery jsonb check (gallery is null or jsonb_array_length(gallery)<=4),
 add column if not exists was_price numeric(12,2), add column if not exists offer_ends timestamptz,
 add column if not exists size_guide text;
create table if not exists public.marketplace_reviews(
 order_id uuid not null references public.marketplace_orders(id), product_id uuid not null,
 business_id uuid not null, rating int not null check(rating between 1 and 5),
 comment text not null default '' check(char_length(comment)<=500),
 created_at timestamptz not null default now(),primary key(order_id,product_id));
alter table public.marketplace_reviews enable row level security;
revoke all on public.marketplace_reviews from public,anon,authenticated;
create table marketplace_private.presentations (
 shop uuid, product uuid, video text,
 primary key(shop,product),
 foreign key(shop,product) references public.marketplace_listings(business_id,product_id) on delete cascade
);
create table marketplace_private.reactions (
 product uuid references public.products(id) on delete cascade,
 buyer uuid, liked boolean not null default false, comment text,
 updated_at timestamptz default now(), hidden boolean not null default false,
 primary key(product,buyer), check(length(comment) between 2 and 500)
);
alter table marketplace_private.presentations enable row level security;
alter table marketplace_private.reactions enable row level security;
revoke all on marketplace_private.presentations,marketplace_private.reactions from public,anon,authenticated;
-- Reuse the active catalogue gate, including any branch allocation rules installed later.
create function marketplace_private.visible_product(pid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.products p join public.marketplace_stores s on s.business_id=p.business_id
 cross join lateral marketplace_private.products(p.name,s.slug,60,0) v
 where p.id=pid and v.product_id=pid)
$$;

create function public.market_video(pid uuid, path text) returns void
language plpgsql security definer set search_path='' as $$
declare bid uuid;
begin
 select business_id into strict bid from public.products where id=pid and not archived;
 if not marketplace_private.merchant_admin(bid) or not exists(
   select from public.marketplace_listing_reviews where product_id=pid and business_id=bid and approved)
 then raise insufficient_privilege; end if;
 if path is not null and (path !~ ('^'||bid::text||'/'||pid::text||'/[a-f0-9-]{36}[.]mp4$') or not exists(select from storage.objects where bucket_id='market-media' and name=path))
 then raise invalid_parameter_value; end if;
 insert into marketplace_private.presentations(shop,product,video) values(bid,pid,path)
 on conflict(shop,product) do update set video=excluded.video;
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(bid,auth.uid(),'admin','marketplace.video',jsonb_build_object('product',pid,'published',path is not null));
end $$;
create function marketplace_private.shopper() returns uuid language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select from auth.users where id=auth.uid() and email_confirmed_at is not null and not coalesce(is_anonymous,false))
 then raise insufficient_privilege; end if;
 return auth.uid();
end $$;
create function public.market_react(pid uuid, action text, body text default null) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:=marketplace_private.shopper();
begin
 if not marketplace_private.visible_product(pid) then raise insufficient_privilege; end if;
 if action in ('like','unlike') then
   insert into marketplace_private.reactions(product,buyer,liked) values(pid,uid,action='like')
   on conflict(product,buyer) do update set liked=excluded.liked;
 elsif action='comment' and length(trim(body)) between 2 and 500 then
   insert into marketplace_private.reactions(product,buyer,comment) values(pid,uid,trim(body))
   on conflict(product,buyer) do update set comment=excluded.comment,updated_at=now()
    where not reactions.hidden;
   if not found then raise insufficient_privilege; end if;
 elsif action='remove' then
   update marketplace_private.reactions set comment=null where product=pid and buyer=uid;
 else raise invalid_parameter_value; end if;
end $$;

-- A seller may advertise the observed selling price only. Never let an arbitrary
-- "was" figure become a future POS price via the older scheduled task.
create function marketplace_private.offer_guard() returns trigger language plpgsql set search_path='' as $$
begin
 -- POS edits, including Sell as Piece, must not depend on stale marketing metadata.
 if tg_op='UPDATE' and new.was_price is not distinct from old.was_price
    and (new.unit is distinct from old.unit or new.price is distinct from old.price) then
   new.was_price:=null;
 end if;
 if new.was_price is null then new.offer_ends:=null; return new; end if;
 if tg_op='INSERT' or new.unit is distinct from old.unit or new.price is null or new.price<0
    or new.was_price<=new.price or new.was_price is distinct from old.price and
       (new.was_price is distinct from old.was_price or new.price is distinct from old.price)
    or new.offer_ends<=now()
 then raise exception 'Use the previous POS price and a future end time'; end if;
 return new;
end $$;
create trigger market_offer_guard before insert or update of price,unit,was_price,offer_ends on public.products
 for each row execute function marketplace_private.offer_guard();
-- Log changes to published merchandise even when no core catalogue field changes.
-- The background expiry task has no signed-in shop actor.
create trigger market_presentation_audit after update of gallery,size_guide,variant_group,variant_options,was_price,offer_ends
 on public.products for each row
 when (auth.uid() is not null and
   (old.gallery,old.size_guide,old.variant_group,old.variant_options,old.was_price,old.offer_ends)
   is distinct from (new.gallery,new.size_guide,new.variant_group,new.variant_options,new.was_price,new.offer_ends)
   and (old.name,old.category,old.photo_url,old.description,old.price,old.unit,old.archived,old.track_lots,old.track_serials)
   is not distinct from (new.name,new.category,new.photo_url,new.description,new.price,new.unit,new.archived,new.track_lots,new.track_serials))
 execute function marketplace_private.sync_review();
create or replace function public.expire_offers() returns void language sql security definer set search_path='' as $$
 update public.products set was_price=null,offer_ends=null where offer_ends<=now()
$$;

create or replace function public.marketplace_offers() returns setof jsonb
language sql stable security definer set search_path='' as $$
 select to_jsonb(b) from public.products p
 join public.marketplace_stores s on s.business_id=p.business_id
 cross join lateral marketplace_private.products(p.name,s.slug,60,0) b
 where b.product_id=p.id and b.price is not null and p.was_price>p.price
 and (p.offer_ends is null or p.offer_ends>now())
 order by p.offer_ends nulls last,p.id limit 12
$$;
-- Keep the existing API, enforce the same catalogue gate for every extension.
create or replace function public.marketplace_extras(ids uuid[]) returns setof jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('product_id',p.id,'verified',m.approved and m.state='Approved',
 'group',p.variant_group,'gallery',p.gallery,'size_guide',left(p.size_guide,1500),'video',x.video,
 'was_price',case when l.show_price and p.was_price>p.price and (p.offer_ends is null or p.offer_ends>now()) then p.was_price end,
 'offer_ends',p.offer_ends,
 'rating',(select round(avg(r.rating),1) from public.marketplace_reviews r where r.product_id=p.id and r.business_id=p.business_id),
 'reviews',(select coalesce(jsonb_agg(t),'[]') from (select rating,comment from public.marketplace_reviews
   where product_id=p.id and business_id=p.business_id order by created_at desc limit 5)t),
 'likes',(select count(*) from marketplace_private.reactions where product=p.id and liked and not hidden),
 'liked',exists(select from marketplace_private.reactions where product=p.id and buyer=auth.uid() and liked and not hidden),
 'comments',(select jsonb_agg(t) from
   (select r.comment,r.buyer=auth.uid() as mine from marketplace_private.reactions r
     where r.product=p.id and not r.hidden and r.comment is not null order by (r.buyer=auth.uid()) desc,r.updated_at desc limit 30)t))
 from public.products p join public.marketplace_listings l on l.product_id=p.id and l.business_id=p.business_id
 join public.marketplace_moderation m on m.business_id=p.business_id
 left join marketplace_private.presentations x on x.product=p.id and x.shop=p.business_id
 where p.id=any(ids[1:60]) and marketplace_private.visible_product(p.id)
$$;
revoke all on function public.expire_offers(),public.marketplace_offers(),public.marketplace_extras(uuid[]) from public,anon,authenticated;
grant execute on function public.marketplace_offers(),public.marketplace_extras(uuid[]) to anon,authenticated;
revoke all on function marketplace_private.offer_guard(),marketplace_private.visible_product(uuid),
 marketplace_private.shopper(),public.market_video(uuid,text),public.market_react(uuid,text,text) from public,anon,authenticated;
grant execute on function public.market_video(uuid,text),public.market_react(uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
