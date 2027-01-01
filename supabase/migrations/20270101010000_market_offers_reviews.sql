begin;
alter table public.products add column if not exists gallery jsonb check (gallery is null or jsonb_array_length(gallery)<=4),
 add column if not exists was_price numeric(12,2), add column if not exists offer_ends timestamptz, add column if not exists size_guide text;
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
create function public.marketplace_extras(ids uuid[]) returns setof jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('product_id',p.id,'group',p.variant_group,'gallery',p.gallery,'size_guide',p.size_guide,
  'was_price',case when l.show_price and p.was_price>p.price then p.was_price end,'offer_ends',p.offer_ends,
  'rating',(select round(avg(r.rating),1) from public.marketplace_reviews r where r.product_id=p.id),
  'reviews',(select coalesce(jsonb_agg(x),'[]') from (select r.rating,r.comment from public.marketplace_reviews r where r.product_id=p.id order by r.created_at desc limit 5) x))
 from public.products p join public.marketplace_listings l on l.product_id=p.id and l.business_id=p.business_id
 where p.id=any(ids[1:60]) and not p.archived $$;
create function public.marketplace_offers() returns setof jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(b) from public.products p cross join lateral marketplace_private.products(p.name,'',60,0) b
 where b.product_id=p.id and b.price is not null and p.was_price>p.price and (p.offer_ends is null or p.offer_ends>now())
 order by p.offer_ends nulls last limit 12 $$;
create function public.expire_offers() returns void language sql security definer set search_path='' as $$
 update public.products set price=was_price, was_price=null, offer_ends=null where offer_ends<=now() and was_price is not null $$;
revoke all on function public.expire_offers(), public.marketplace_extras(uuid[]), public.marketplace_offers() from public,anon,authenticated;
grant execute on function public.marketplace_extras(uuid[]), public.marketplace_offers() to anon,authenticated;
create extension if not exists pg_cron;
select cron.schedule('dogo-expire-offers','*/5 * * * *','select public.expire_offers()');
commit;
