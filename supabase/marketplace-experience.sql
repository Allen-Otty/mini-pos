-- Additive Experience 2.0 helpers. Rehearse after marketplace-admin-operations.sql.
-- Existing operator authorization, listing reviews and tenant RLS stay required.
begin;
create or replace function marketplace_private.experience_primary_owner()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.platform_admins a where a.user_id=auth.uid() and a.is_primary_owner);
$$;
create or replace function public.dogo_is_primary_owner()
returns boolean language sql stable security invoker set search_path='' as $$ select marketplace_private.experience_primary_owner(); $$;
revoke all on function marketplace_private.experience_primary_owner() from public,anon,authenticated;
grant execute on function marketplace_private.experience_primary_owner() to authenticated;
revoke all on function public.dogo_is_primary_owner() from public,anon,authenticated;
grant execute on function public.dogo_is_primary_owner() to authenticated;
create or replace function marketplace_private.experience_merchant_readiness()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare bid uuid; result jsonb;
begin
 select p.business_id into bid from public.profiles p join public.businesses b on b.id=p.business_id
 where p.id=auth.uid() and p.active and p.role='admin' and b.active;
 if bid is null then raise exception 'Active business admin required' using errcode='42501'; end if;
 select jsonb_build_object('operator_authorized',marketplace_private.merchant_admin(bid),
 'location_schema_available',exists(select 1 from information_schema.columns where table_schema='public' and table_name='marketplace_stores' and column_name='branch_id'),
 'branch_id',(select to_jsonb(s)->'branch_id' from public.marketplace_stores s where s.business_id=bid),
 'profile_complete',exists(select 1 from public.marketplace_stores s where s.business_id=bid),
 'published',coalesce((select s.published from public.marketplace_stores s where s.business_id=bid),false),
 'approved',coalesce((select m.approved from public.marketplace_moderation m where m.business_id=bid),false),
 'selected_count',(select count(*) from public.marketplace_listings l join public.products p on p.id=l.product_id and p.business_id=l.business_id where l.business_id=bid and not p.archived),
 'reviewed_count',(select count(*) from public.marketplace_listings l join public.products p on p.id=l.product_id and p.business_id=l.business_id
 join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id
 where l.business_id=bid and not p.archived and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url)),
 'payment_schema_available',to_regclass('public.marketplace_payment_destinations') is not null) into result;
 return result;
end $$;

create or replace function marketplace_private.experience_publish_products(p_products uuid[],p_publish boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare bid uuid; affected integer;
begin
 select p.business_id into bid from public.profiles p where p.id=auth.uid() and p.active and p.role='admin';
 if bid is null or not marketplace_private.merchant_admin(bid) then raise exception 'Verified merchant operator required' using errcode='42501'; end if;
 if p_publish is null or coalesce(cardinality(p_products),0) not between 1 and 50 or array_position(p_products,null) is not null then raise exception 'Select 1 to 50 products'; end if;
 -- Validate the whole selection before mutating anything. No partial cross-tenant batch.
 if exists(select 1 from unnest(p_products) x(id) where not exists(select 1 from public.products p where p.id=x.id and p.business_id=bid and not p.archived)) then
  raise exception 'Selection contains unavailable products' using errcode='42501';
 end if;
 if p_publish and exists(select 1 from public.products p where p.business_id=bid and p.id=any(p_products)
  and (coalesce((to_jsonb(p)->>'track_lots')::boolean,false) or coalesce((to_jsonb(p)->>'track_serials')::boolean,false))) then
  raise exception 'Lot/serial products require authoritative POS fulfilment; online publication is unavailable';
 end if;
 if p_publish then
  insert into public.marketplace_listings(business_id,product_id,show_price)
  select bid,id,true from (select distinct unnest(p_products) id) chosen on conflict(business_id,product_id) do nothing;
 else
  delete from public.marketplace_listings where business_id=bid and product_id=any(p_products);
 end if;
 get diagnostics affected=row_count;
 return affected;
end $$;
create or replace function public.marketplace_merchant_readiness()
returns jsonb language sql stable security invoker set search_path='' as $$ select marketplace_private.experience_merchant_readiness(); $$;
create or replace function marketplace_private.experience_listing_statuses(p_products uuid[])
returns table(product_id uuid,status text) language plpgsql stable security definer set search_path='' as $$
declare bid uuid;
begin
 select p.business_id into bid from public.profiles p where p.id=auth.uid() and p.active and p.role='admin';
 if bid is null or not marketplace_private.merchant_admin(bid) then raise exception 'Verified merchant operator required' using errcode='42501'; end if;
 if coalesce(cardinality(p_products),0)>50 then raise exception 'At most 50 products'; end if;
 return query select p.id,case when coalesce((to_jsonb(p)->>'track_lots')::boolean,false) or coalesce((to_jsonb(p)->>'track_serials')::boolean,false) then 'POS only — lot/serial fulfilment'
 when l.product_id is null then 'POS only' when r.product_id is null then 'Awaiting review'
 when not r.approved then 'Not approved' when r.fingerprint<>marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url) then 'Changed — review required' else 'Approved listing' end
 from public.products p left join public.marketplace_listings l on l.business_id=p.business_id and l.product_id=p.id
 left join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id
 where p.business_id=bid and p.id=any(p_products) and not p.archived;
end $$;
create or replace function public.marketplace_my_listing_statuses(p_products uuid[])
returns table(product_id uuid,status text) language sql stable security invoker set search_path='' as $$ select * from marketplace_private.experience_listing_statuses(p_products); $$;
revoke all on function marketplace_private.experience_listing_statuses(uuid[]),public.marketplace_my_listing_statuses(uuid[]) from public,anon,authenticated;
grant execute on function marketplace_private.experience_listing_statuses(uuid[]),public.marketplace_my_listing_statuses(uuid[]) to authenticated;
create or replace function public.marketplace_publish_products(p_products uuid[],p_publish boolean)
returns integer language sql security invoker set search_path='' as $$ select marketplace_private.experience_publish_products(p_products,p_publish); $$;
create or replace function marketplace_private.moderator()
returns boolean language sql stable security invoker set search_path='' as $$ select marketplace_private.experience_primary_owner(); $$;
revoke all on function marketplace_private.experience_merchant_readiness(),marketplace_private.experience_publish_products(uuid[],boolean) from public,anon,authenticated;
grant execute on function marketplace_private.experience_merchant_readiness(),marketplace_private.experience_publish_products(uuid[],boolean) to authenticated;
revoke all on function public.marketplace_merchant_readiness(),public.marketplace_publish_products(uuid[],boolean) from public,anon,authenticated;
grant execute on function public.marketplace_merchant_readiness(),public.marketplace_publish_products(uuid[],boolean) to authenticated;
notify pgrst,'reload schema';
commit;
