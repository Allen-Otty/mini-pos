-- Review and stage as a Supabase migration before deployment.
-- New tables only; no modification of existing product, sales or payment tables.
begin;
create schema if not exists marketplace_private;
revoke all on schema marketplace_private from public;
grant usage on schema marketplace_private to authenticated, anon;

-- A pilot operator must be independently verified by the platform operator.
-- A self-editable POS profile is not sufficient to grant marketplace access.
create table marketplace_private.merchant_authorizations (
 business_id uuid not null references public.businesses(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 primary key(business_id,user_id)
);
alter table marketplace_private.merchant_authorizations enable row level security;
revoke all on marketplace_private.merchant_authorizations from public,anon,authenticated;
grant usage on schema marketplace_private to service_role;
grant select,insert,delete on marketplace_private.merchant_authorizations to service_role;

create function marketplace_private.merchant_admin(bid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists (
   select 1 from public.profiles p join public.businesses b on b.id=p.business_id
   join marketplace_private.merchant_authorizations a on a.user_id=p.id and a.business_id=p.business_id
   where p.id=auth.uid() and p.business_id=bid and p.active and p.role='admin' and b.active
 );
$$;
create function marketplace_private.moderator() returns boolean
language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists (select 1 from public.platform_admins where user_id=auth.uid());
$$;
revoke all on function marketplace_private.merchant_admin(uuid), marketplace_private.moderator() from public, anon, authenticated;
grant execute on function marketplace_private.merchant_admin(uuid), marketplace_private.moderator() to authenticated;

create table public.marketplace_stores (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
 name text not null check (char_length(name) between 1 and 100),
 town text not null default '' check (char_length(town)<=100),
 about text not null default '' check (char_length(about)<=600),
 whatsapp text not null check (whatsapp ~ '^254[17][0-9]{8}$'),
 published boolean not null default false
);
create table public.marketplace_listings (
 business_id uuid not null references public.marketplace_stores(business_id) on delete cascade,
 product_id uuid not null references public.products(id) on delete cascade,
 show_price boolean not null default true,
 primary key(business_id,product_id)
);
create table public.marketplace_moderation (
 business_id uuid primary key references public.marketplace_stores(business_id) on delete cascade,
 approved boolean not null default false
);
create index marketplace_listings_product_id_idx on public.marketplace_listings(product_id);
alter table public.marketplace_stores enable row level security;
alter table public.marketplace_listings enable row level security;
alter table public.marketplace_moderation enable row level security;
revoke all on public.marketplace_stores,public.marketplace_listings,public.marketplace_moderation from anon, authenticated, public;
grant select,insert,update on public.marketplace_stores to authenticated;
grant select,insert,update,delete on public.marketplace_listings to authenticated;
grant select,insert,update on public.marketplace_moderation to authenticated;
create policy market_stores_read on public.marketplace_stores for select to authenticated
 using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());
create policy market_stores_insert on public.marketplace_stores for insert to authenticated
 with check (marketplace_private.merchant_admin(business_id));
create policy market_stores_update on public.marketplace_stores for update to authenticated
 using (marketplace_private.merchant_admin(business_id)) with check (marketplace_private.merchant_admin(business_id));
create policy market_listings_read on public.marketplace_listings for select to authenticated
 using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());
create policy market_listings_insert on public.marketplace_listings for insert to authenticated
 with check (marketplace_private.merchant_admin(business_id) and exists (
   select 1 from public.products p where p.id=product_id and p.business_id=marketplace_listings.business_id and not p.archived
 ));
create policy market_listings_update on public.marketplace_listings for update to authenticated
 using (marketplace_private.merchant_admin(business_id))
 with check (marketplace_private.merchant_admin(business_id) and exists (
   select 1 from public.products p where p.id=product_id and p.business_id=marketplace_listings.business_id and not p.archived
 ));
create policy market_listings_delete on public.marketplace_listings for delete to authenticated
 using (marketplace_private.merchant_admin(business_id));
create policy market_moderation_read on public.marketplace_moderation for select to authenticated
 using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());
create policy market_moderation_insert on public.marketplace_moderation for insert to authenticated
 with check (marketplace_private.moderator());
create policy market_moderation_update on public.marketplace_moderation for update to authenticated
 using (marketplace_private.moderator()) with check (marketplace_private.moderator());

-- Anonymous clients only read these deliberately narrow projections.
-- Public invoker wrappers delegate to internal functions; private schema is not exposed via PostgREST.
create function marketplace_private.stores(q text, store_slug text, take integer, skip integer)
returns table(slug text,name text,town text,about text,whatsapp text)
language sql stable security definer set search_path='' as $$
 select s.slug,s.name,s.town,s.about,s.whatsapp
 from public.marketplace_stores s join public.businesses b on b.id=s.business_id
 join public.marketplace_moderation m on m.business_id=s.business_id
 where s.published and b.active and m.approved
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(s.name||' '||s.town),lower(left(q,100)))>0)
 order by s.name,s.slug limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;
create function marketplace_private.products(q text, store_slug text, take integer, skip integer)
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
 where s.published and b.active and m.approved and not p.archived
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(p.name||' '||coalesce(p.category,'')||' '||s.name||' '||s.town),lower(left(q,100)))>0)
 order by p.name,p.id limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;
create function public.marketplace_browse_stores(q text default '',store_slug text default '',take integer default 24,skip integer default 0)
returns table(slug text,name text,town text,about text,whatsapp text)
language sql stable security invoker set search_path='' as $$ select * from marketplace_private.stores(q,store_slug,take,skip); $$;
create function public.marketplace_browse_products(q text default '',store_slug text default '',take integer default 24,skip integer default 0)
returns table(product_id uuid,slug text,store_name text,town text,whatsapp text,name text,category text,price numeric,unit text,photo_url text,description text)
language sql stable security invoker set search_path='' as $$ select * from marketplace_private.products(q,store_slug,take,skip); $$;
revoke all on function marketplace_private.stores(text,text,integer,integer),marketplace_private.products(text,text,integer,integer),public.marketplace_browse_stores(text,text,integer,integer),public.marketplace_browse_products(text,text,integer,integer) from public,anon,authenticated;
grant execute on function marketplace_private.stores(text,text,integer,integer),marketplace_private.products(text,text,integer,integer),public.marketplace_browse_stores(text,text,integer,integer),public.marketplace_browse_products(text,text,integer,integer) to anon,authenticated;
-- Moderators can inspect only marketplace-selected item metadata; no raw product access.
create function marketplace_private.review_store(bid uuid)
returns table(name text,category text,show_price boolean,archived boolean)
language sql stable security definer set search_path='' as $$
 select p.name,p.category,l.show_price,p.archived
 from public.marketplace_listings l join public.products p on p.id=l.product_id and p.business_id=l.business_id
 where marketplace_private.moderator() and l.business_id=bid
 order by p.name,p.id limit 100;
$$;
create function public.marketplace_review_store(bid uuid)
returns table(name text,category text,show_price boolean,archived boolean)
language sql stable security invoker set search_path='' as $$ select * from marketplace_private.review_store(bid); $$;
revoke all on function marketplace_private.review_store(uuid),public.marketplace_review_store(uuid) from public,anon,authenticated;
grant execute on function marketplace_private.review_store(uuid),public.marketplace_review_store(uuid) to authenticated;
commit;
