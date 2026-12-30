-- Rehearse after marketplace-experience.sql. No billing or provider activation.
begin;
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
commit;
