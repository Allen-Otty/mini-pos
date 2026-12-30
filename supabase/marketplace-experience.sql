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
-- Preserve the legacy role API while enforcing the owner-only platform workspace.
create or replace function public.is_platform_admin()
returns boolean language sql stable security invoker set search_path='' as $$ select marketplace_private.experience_primary_owner(); $$;
revoke all on function public.is_platform_admin() from public,anon,authenticated,service_role;
grant usage on schema marketplace_private to anon,authenticated,service_role;
grant execute on function marketplace_private.experience_primary_owner(),public.is_platform_admin() to anon,authenticated,service_role;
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
-- Keep subscription receiving instructions usable without exposing platform secrets.
-- Older deployments contain a definer view over the mixed public/secret settings row.
do $install$ declare safe_columns text;secret_columns text;begin
 if to_regclass('public.platform_active_business') is not null then
  execute $sql$create or replace function marketplace_private.experience_current_business_id()
  returns uuid language sql stable security definer set search_path='' as $body$
   select coalesce(
    (select s.business_id from public.platform_active_business s
     join public.platform_admins a on a.user_id=s.user_id and a.is_primary_owner
     join public.businesses b on b.id=s.business_id and b.active where s.user_id=auth.uid()),
    (select p.business_id from public.profiles p join public.businesses b on b.id=p.business_id and b.active
     where p.id=auth.uid() and p.active))
  $body$;$sql$;
  execute $sql$create or replace function public.current_business_id() returns uuid language sql stable security invoker set search_path='' as $body$ select marketplace_private.experience_current_business_id(); $body$;$sql$;
  execute 'revoke all on function marketplace_private.experience_current_business_id(),public.current_business_id() from public,anon,authenticated,service_role';
  execute 'grant usage on schema marketplace_private to anon,authenticated,service_role';
  execute 'grant execute on function marketplace_private.experience_current_business_id(),public.current_business_id() to anon,authenticated,service_role';
 end if;
 if to_regclass('public.platform_payment_destination') is not null and to_regclass('public.platform_settings') is not null then
  execute $sql$create or replace function marketplace_private.subscription_payment_instructions()
  returns table(mpesa_mode text,mpesa_till text,mpesa_paybill text,mpesa_account_name text,mpesa_phone text,
    price_core numeric,price_control numeric,price_core_group numeric,price_control_group numeric)
  language sql stable security definer set search_path='' as $body$
   select s.mpesa_mode,s.mpesa_till,s.mpesa_paybill,s.mpesa_account_name,s.mpesa_phone,
    (select price_monthly from public.plan_definitions where plan='Core'),
    (select price_monthly from public.plan_definitions where plan='Control'),
    (select price_monthly from public.plan_definitions where plan='Core Group'),
    (select price_monthly from public.plan_definitions where plan='Control Group')
   from public.platform_settings s where s.id=true and auth.uid() is not null
  $body$;$sql$;
  execute 'revoke all on function marketplace_private.subscription_payment_instructions() from public,anon,authenticated,service_role';
  execute 'grant execute on function marketplace_private.subscription_payment_instructions() to authenticated';
  execute 'create or replace view public.platform_payment_destination with(security_invoker=true) as select * from marketplace_private.subscription_payment_instructions()';
  execute 'revoke all on public.platform_payment_destination from public,anon';
  execute 'grant select on public.platform_payment_destination to authenticated';
  select string_agg(quote_ident(column_name),',') into safe_columns from information_schema.columns
   where table_schema='public' and table_name='platform_settings' and column_name=any(array['id','mpesa_mode','mpesa_till','mpesa_paybill','mpesa_account_name','mpesa_phone','daraja_env','bank_name','bank_account_name','bank_account_number','paystack_public_key','alert_whatsapp','alert_telegram','price_core','price_control','price_core_group','price_control_group','telegram_bot_username','ga_measurement_id','broadcast_active','broadcast_type','broadcast_title','broadcast_message','updated_at','require_email_verification']);
  select string_agg(quote_ident(column_name),',') into secret_columns from information_schema.columns
   where table_schema='public' and table_name='platform_settings' and column_name=any(array['daraja_consumer_key','daraja_consumer_secret','daraja_passkey','paystack_secret_key','telegram_bot_token']);
  execute 'revoke select on public.platform_settings from public,anon,authenticated';
  if secret_columns is not null then execute 'revoke select ('||secret_columns||') on public.platform_settings from public,anon,authenticated';end if;
  if safe_columns is not null then execute 'grant select ('||safe_columns||') on public.platform_settings to authenticated';end if;
  execute 'grant select,insert,update on public.platform_settings to service_role';
  execute 'drop policy if exists platform_settings_primary_owner_guard on public.platform_settings';
  execute 'create policy platform_settings_primary_owner_guard on public.platform_settings as restrictive for all to authenticated using(marketplace_private.experience_primary_owner()) with check(marketplace_private.experience_primary_owner())';
 end if;
 if to_regprocedure('public.clear_pending_plan()') is not null then
  execute 'revoke all on function public.clear_pending_plan() from public,anon,authenticated';
 end if;
end $install$;
notify pgrst,'reload schema';
commit;
