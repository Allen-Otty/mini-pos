-- Dogo Market and POS operations: service-only data, manual parcel records and support cases.
-- Does not enable checkout, move funds, change a sale, or change an online order.
create table public.dogo_ops_cases (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete restrict,
 kind text not null check(kind in ('parcel','complaint')),
 source text not null check(source in ('market','pos')),
 category text not null check(char_length(category) between 1 and 60),
 subject text not null check(char_length(subject) between 1 and 160),
 reference text not null default '' check(char_length(reference)<=100),
 carrier text not null default '' check(char_length(carrier)<=100),
 tracking_code text not null default '' check(char_length(tracking_code)<=100),
 priority text not null default 'normal' check(priority in ('normal','high','urgent')),
 status text not null,
 events jsonb not null default '[]'::jsonb check(jsonb_typeof(events)='array'),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check((kind='parcel' and status in ('registered','collected','in_transit','out_for_delivery','delivered','exception','returned'))
    or (kind='complaint' and status in ('open','investigating','awaiting_response','resolved','closed')))
);
create index dogo_ops_cases_business_updated on public.dogo_ops_cases(business_id,updated_at desc,id);
create index dogo_ops_cases_kind_status on public.dogo_ops_cases(kind,status);
alter table public.dogo_ops_cases enable row level security;
revoke all on public.dogo_ops_cases from public,anon,authenticated;
grant select,insert,update on public.dogo_ops_cases to service_role;

-- Append a status event atomically; the optimistic timestamp prevents lost concurrent edits.
-- Caller/tenant authorization is enforced by the authenticated Edge Function before service access.
create function public.dogo_ops_change(p_id uuid,p_business uuid,p_actor uuid,p_expected timestamptz,p_status text,p_note text)
returns public.dogo_ops_cases language plpgsql security invoker set search_path='' as $$
declare c public.dogo_ops_cases;
begin
 if p_actor is null or char_length(coalesce(p_note,''))>1000 then raise exception 'invalid event'; end if;
 select * into c from public.dogo_ops_cases where id=p_id and (p_business is null or business_id=p_business) for update;
 if not found or c.updated_at is distinct from p_expected then raise exception 'case unavailable or changed'; end if;
 if jsonb_array_length(c.events)>=250 then raise exception 'event history limit reached'; end if;
 update public.dogo_ops_cases set status=p_status, updated_at=clock_timestamp(),
   events=c.events||jsonb_build_array(jsonb_build_object('status',p_status,'at',clock_timestamp(),'note',coalesce(p_note,''),'actor',p_actor))
 where id=c.id returning * into c;
 return c;
end $$;
revoke all on function public.dogo_ops_change(uuid,uuid,uuid,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.dogo_ops_change(uuid,uuid,uuid,timestamptz,text,text) to service_role;

-- Count exact records in a single bounded date window, using East Africa calendar days.
create function public.dogo_ops_snapshot(p_business uuid,p_days integer)
returns jsonb language plpgsql security invoker stable set search_path='' as $$
declare start_day date; end_day date; start_at timestamptz; end_at timestamptz;
 sales_series jsonb; pos_total jsonb; market_totals jsonb; queue_totals jsonb; order_stats jsonb; order_available boolean;
begin
 if p_days not in (7,30,90) then raise exception 'invalid reporting period'; end if;
 end_day=(now() at time zone 'Africa/Nairobi')::date;
 start_day=end_day-(p_days-1);
 start_at=start_day::timestamp at time zone 'Africa/Nairobi';
 end_at=(end_day+1)::timestamp at time zone 'Africa/Nairobi';
 with s as (
   select (created_at at time zone 'Africa/Nairobi')::date as day,count(*) as count,coalesce(sum(total),0) as gmv
   from public.sales where (p_business is null or business_id=p_business) and created_at>=start_at and created_at<end_at group by 1
 ), dates as (select start_day + n as day from generate_series(0,p_days-1) n)
 select jsonb_agg(jsonb_build_object('date',d.day,'sales',coalesce(s.count,0),'gmv',coalesce(s.gmv,0)) order by d.day),
 jsonb_build_object('sales',coalesce(sum(s.count),0),'gmv',coalesce(sum(s.gmv),0))
 into sales_series,pos_total from dates d left join s using(day);
 select jsonb_build_object(
 'configured_listings',(select count(*) from public.marketplace_listings where p_business is null or business_id=p_business),
 'published_stores',(select count(*) from public.marketplace_stores where published and (p_business is null or business_id=p_business)),
 'approved_stores',(select count(*) from public.marketplace_moderation where approved and (p_business is null or business_id=p_business)),
 'approved_listing_reviews',(select count(*) from public.marketplace_listing_reviews where approved and (p_business is null or business_id=p_business))
 ) into market_totals;
 select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'status',status,'count',n) order by kind,status),'[]'::jsonb) into queue_totals
 from (select kind,status,count(*) n from public.dogo_ops_cases where p_business is null or business_id=p_business group by kind,status) q;
 order_available=to_regclass('public.marketplace_orders') is not null;
 if order_available then
   execute 'select jsonb_build_object(''count'',count(*),''by_status'',coalesce((select jsonb_agg(jsonb_build_object(''status'',status,''count'',n) order by status) from (select status,count(*) n from public.marketplace_orders where ($1 is null or business_id=$1) and created_at>=$2 and created_at<$3 group by status) q),''[]''::jsonb)) from public.marketplace_orders where ($1 is null or business_id=$1) and created_at>=$2 and created_at<$3'
   into order_stats using p_business,start_at,end_at;
 else order_stats=null; end if;
 return jsonb_build_object('as_of',now(),'from',start_day,'through',end_day,'timezone','Africa/Nairobi','pos',pos_total,'daily',sales_series,'market',market_totals,'queue',queue_totals,'online_orders',order_stats);
end $$;
revoke all on function public.dogo_ops_snapshot(uuid,integer) from public,anon,authenticated;
grant execute on function public.dogo_ops_snapshot(uuid,integer) to service_role;
