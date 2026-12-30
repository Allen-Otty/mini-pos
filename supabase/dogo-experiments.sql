-- Dogo Market UX analytics and A/B layout experiments. Additive; apply after marketplace-checkout.sql.
-- Events are anonymous (random browser id). Revenue is always read from marketplace_orders, never from the client.
-- Rollback: supabase/rollback/dogo-experiments.sql
begin;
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

commit;
