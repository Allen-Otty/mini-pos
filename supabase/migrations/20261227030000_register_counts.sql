-- Location stock counts preserve intervening sales and transfers.
begin;
do $$ begin
  if exists(select 1 from public.stock_counts where status='open') then
    raise exception 'Finish or cancel existing counts before upgrading location counts';
  end if;
end $$;
alter table public.stock_counts add column branch_id uuid references public.branches(id);
alter table public.stock_counts add column location_count boolean not null default false;

create function public.register_count_access(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.stock_counts c join public.profiles p on p.business_id=c.business_id
    where c.id=p_id and c.business_id=public.current_business_id() and p.id=auth.uid() and p.active
      and (p.role='admin' or (c.location_count and p.branch_id is not distinct from c.branch_id)))
$$;
revoke all on function public.register_count_access(uuid) from public,anon;
grant execute on function public.register_count_access(uuid) to authenticated;
create policy register_count_location_read on public.stock_counts as restrictive for select to authenticated using(public.register_count_access(id));
create policy register_count_item_location_read on public.stock_count_items as restrictive for select to authenticated using(public.register_count_access(count_id));
create policy register_count_item_location_update on public.stock_count_items as restrictive for update to authenticated
 using(public.register_count_access(count_id)) with check(public.register_count_access(count_id));
-- Only count RPCs may create snapshots or finalize counts.
revoke insert,delete,truncate on public.stock_counts,public.stock_count_items from public,anon,authenticated;
create function public.register_count_item_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare c record;
begin
  select * into strict c from public.stock_counts where id=old.count_id for share;
  if c.status<>'open' or not public.register_count_access(old.count_id) then raise exception 'Count is closed or not assigned to your location'; end if;
  if (new.id,new.count_id,new.business_id,new.product_id,new.product_name,new.system_qty)
    is distinct from (old.id,old.count_id,old.business_id,old.product_id,old.product_name,old.system_qty) then
     raise exception 'Count snapshot is immutable';
  end if;
  if new.counted_qty is not null and (new.counted_qty<0 or new.counted_qty<>round(new.counted_qty,3)) then raise exception 'Invalid counted quantity'; end if;
  return new;
end $$;
revoke all on function public.register_count_item_guard() from public,anon,authenticated;
create trigger register_count_item_guard before update on public.stock_count_items for each row execute function public.register_count_item_guard();
create function public.register_count_header_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('authenticated','anon') then
    if not public.register_can_manage(old.business_id) or not public.register_count_access(old.id)
       or old.status<>'open' or new.status<>'cancelled'
       or (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status') then
      raise exception 'Use stock count RPC to finalize; only cancellation is permitted';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.register_count_header_guard() from public,anon,authenticated;
create trigger register_count_header_guard before update on public.stock_counts for each row execute function public.register_count_header_guard();

create or replace function public.start_stock_count(p_business_id uuid,p_name text,p_product_ids uuid[] default null,p_created_by uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare cid uuid; loc uuid; label text:='Main store';
begin
  if not coalesce(public.register_can_manage(p_business_id),false) or (p_created_by is not null and p_created_by is distinct from auth.uid()) then raise exception 'Manager required' using errcode='42501'; end if;
  select branch_id into loc from public.profiles where id=auth.uid() and business_id=p_business_id;
  if loc is not null then select name into strict label from public.branches where id=loc and business_id=p_business_id and active; end if;
  insert into public.stock_counts(business_id,name,created_by,branch_id,location_count)
    values(p_business_id,left(coalesce(nullif(btrim(p_name),''),'Stock count')||' — '||label,200),auth.uid(),loc,true) returning id into cid;
  insert into public.stock_count_items(count_id,business_id,product_id,product_name,system_qty)
    select cid,p_business_id,p.id,p.name,public.register_available_qty(p_business_id,p.id,loc,p.stock)
    from public.products p where p.business_id=p_business_id and not coalesce(p.archived,false) and p.stock is not null
    and not p.track_lots and not p.track_serials and (p_product_ids is null or p.id=any(p_product_ids));
  return cid;
end $$;
create or replace function public.finalize_stock_count(p_count_id uuid,p_user uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c record; r record; p record; delta numeric; avail numeric; adj integer:=0; shortage numeric:=0; overage numeric:=0;
begin
  select * into strict c from public.stock_counts where id=p_count_id and business_id=public.current_business_id() for update;
  if not coalesce(public.register_can_manage(c.business_id),false) or not public.register_count_access(c.id)
    or (p_user is not null and p_user is distinct from auth.uid()) then raise exception 'Manager required' using errcode='42501'; end if;
  if c.status<>'open' or not c.location_count then raise exception 'Count is closed or predates location counts'; end if;
  perform id from public.products where business_id=c.business_id and id in(select product_id from public.stock_count_items where count_id=c.id and counted_qty is not null) order by id for update;
  perform set_config('app.stock_reason','count',true);
  perform set_config('app.stock_ref',c.id::text,true);
  for r in select * from public.stock_count_items where count_id=c.id and counted_qty is not null and counted_qty<>system_qty loop
    select * into strict p from public.products where id=r.product_id and business_id=c.business_id;
    delta:=r.counted_qty-r.system_qty;
    if p.track_lots or p.track_serials or p.stock is null then raise exception 'Tracked or non-stock product requires separate reconciliation'; end if;
    if r.counted_qty<>trunc(r.counted_qty) and (lower(coalesce(p.unit,'piece')) not in ('kg','g','litre','ml','metre') or coalesce((to_jsonb(p)->>'portion_size')::numeric,0)>0) then raise exception 'Whole quantity required'; end if;
    avail:=public.register_available_qty(c.business_id,p.id,c.branch_id,p.stock);
    if avail+delta<0 then raise exception 'Count conflicts with later stock movement; recount'; end if;
    if c.branch_id is not null then
      if delta<0 then
        update public.branch_stock set qty=qty+delta,updated_at=now() where business_id=c.business_id and product_id=p.id and branch_id=c.branch_id;
        if not found then raise exception 'Branch allocation missing'; end if;
      else
        insert into public.branch_stock(business_id,branch_id,product_id,qty) values(c.business_id,c.branch_id,p.id,delta)
        on conflict(branch_id,product_id) do update set qty=public.branch_stock.qty+excluded.qty,updated_at=now();
      end if;
    end if;
    update public.products set stock=stock+delta where id=p.id and business_id=c.business_id;
    adj:=adj+1; shortage:=shortage+least(delta,0); overage:=overage+greatest(delta,0);
  end loop;
  update public.stock_counts set status='finalized',finalized_at=now(),finalized_by=auth.uid() where id=c.id;
  return jsonb_build_object('adjusted',adj,'short_units',shortage,'over_units',overage);
end $$;
revoke all on function public.start_stock_count(uuid,text,uuid[],uuid),public.finalize_stock_count(uuid,uuid) from public,anon;
grant execute on function public.start_stock_count(uuid,text,uuid[],uuid),public.finalize_stock_count(uuid,uuid) to authenticated;
-- Existing lot/serial mutation policies were tenant-only. Protect them from tellers;
-- the authoritative register RPC and stock triggers still perform their atomic writes.
do $$ declare rel text; op text; begin
  foreach rel in array array['product_lots','product_serials'] loop
    if to_regclass('public.'||rel) is not null then
      foreach op in array array['INSERT','UPDATE','DELETE'] loop
        execute format('create policy register_manager_%s on public.%I as restrictive for %s to authenticated %s',
          lower(op),rel,op,case op when 'INSERT' then 'with check (public.register_can_manage(public.current_business_id()))'
          when 'UPDATE' then 'using (public.register_can_manage(public.current_business_id())) with check (public.register_can_manage(public.current_business_id()))'
          else 'using (public.register_can_manage(public.current_business_id()))' end);
      end loop;
    end if;
  end loop;
end $$;
commit;
