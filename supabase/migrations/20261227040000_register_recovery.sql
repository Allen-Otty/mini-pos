begin;
-- The same advisory lock as checkout ensures reconciliation waits for an
-- in-flight register submission instead of guessing from a client timeout.
create function public.register_sale_status(p_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); u uuid:=auth.uid(); result jsonb;
begin
 if p_key is null or u is null or b is null or not exists(select 1 from public.profiles where id=u and business_id=b and active) then
   raise exception 'Invalid register scope' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(b::text||':register:'||p_key::text,0));
 select jsonb_build_object('found',true,'sale_id',s.id,'receipt',s.receipt_no,'total',s.total)
 into result from public.register_sale_requests r join public.sales s on s.id=r.sale_id and s.business_id=r.business_id
 where r.business_id=b and r.sale_key=p_key and r.cashier_id=u;
 return coalesce(result,jsonb_build_object('found',false));
end $$;
revoke all on function public.register_sale_status(uuid) from public,anon,service_role;
grant execute on function public.register_sale_status(uuid) to authenticated;
create unique index stock_count_open_per_location
 on public.stock_counts(business_id,coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid)) where status='open' and location_count;
revoke delete,truncate on public.shift_sessions from public,anon,authenticated;
-- Register delivery stays attached to its authoritative sale and is managed
-- beside marketplace orders, without creating a second stock/payment record.
alter table public.sales add column register_delivery_status text
 check(register_delivery_status in ('preparing','out_for_delivery','completed'));
update public.sales set register_delivery_status='preparing' where register_delivery is not null;
create function public.register_delivery_init() returns trigger language plpgsql set search_path='' as $$
begin
 if new.register_delivery is not null and old.register_delivery is null then new.register_delivery_status:='preparing'; end if;
 return new;
end $$;
revoke all on function public.register_delivery_init() from public,anon,authenticated;
create trigger register_delivery_init before update of register_delivery on public.sales for each row execute function public.register_delivery_init();
create function public.register_list_deliveries()
returns table(id uuid,receipt_no text,total numeric,delivery jsonb,status text)
language plpgsql stable security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); actor record;
begin
 if not coalesce(public.register_can_manage(b),false) then raise exception 'Manager required' using errcode='42501'; end if;
 select p.* into strict actor from public.profiles p where p.id=auth.uid() and p.business_id=b;
 return query select s.id,s.receipt_no::text,s.total,s.register_delivery,s.register_delivery_status
   from public.sales s where s.business_id=b and s.register_delivery is not null
     and (actor.role='admin' or actor.branch_id is not distinct from s.branch_id)
   order by (s.register_delivery_status='completed'),s.id desc limit 100;
end $$;
create function public.register_update_delivery(p_sale uuid,p_status text) returns void
language plpgsql security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); actor record; s record;
begin
 if not coalesce(public.register_can_manage(b),false) then raise exception 'Manager required' using errcode='42501'; end if;
 select p.* into strict actor from public.profiles p where p.id=auth.uid() and p.business_id=b;
 select * into strict s from public.sales where id=p_sale and business_id=b and register_delivery is not null for update;
 if actor.role<>'admin' and actor.branch_id is distinct from s.branch_id then raise exception 'Wrong location' using errcode='42501'; end if;
 if not coalesce((s.register_delivery_status='preparing' and p_status='out_for_delivery')
    or (s.register_delivery_status='out_for_delivery' and p_status='completed'),false) then raise exception 'Invalid delivery transition'; end if;
 update public.sales set register_delivery_status=p_status where id=s.id and business_id=b;
 insert into public.audit_log(business_id,actor_id,action,target_table,target_id,details)
 values(b,auth.uid(),'sale.delivery_status','sales',s.id::text,jsonb_build_object('status',p_status));
end $$;
revoke all on function public.register_list_deliveries(),public.register_update_delivery(uuid,text) from public,anon;
grant execute on function public.register_list_deliveries(),public.register_update_delivery(uuid,text) to authenticated;
commit;
