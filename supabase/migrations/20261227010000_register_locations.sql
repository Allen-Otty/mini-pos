-- Apply in staging after the branch/stock and checkout-scope migrations.
-- Close all shifts and reconcile offline queues first. No historical stock is rewritten.
begin;
do $$ begin
  if exists(select 1 from public.products p where
      coalesce((select sum(qty) from public.branch_stock where product_id=p.id),0)>coalesce(p.stock,0)) then
    raise exception 'Reconcile branch allocation totals before upgrading';
  end if;
  if exists(select 1 from public.branch_stock a join public.products p on p.id=a.product_id where a.qty>0 and (p.track_lots or p.track_serials)) then
    raise exception 'Reconcile tracked stock at branches before upgrading';
  end if;
  if exists(select 1 from public.shift_sessions where status='OPEN') then
    raise exception 'Close all shifts and reconcile offline queues before upgrading register locations';
  end if;
end $$;
create table public.register_tills (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  branch_id uuid references public.branches(id),
  name text not null check(length(trim(name)) between 1 and 60),
  active boolean not null default true
);
create unique index register_till_name on public.register_tills
  (business_id,coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid),lower(trim(name)));
alter table public.register_tills enable row level security;
create policy register_tills_read on public.register_tills for select to authenticated
  using(business_id=public.current_business_id());
create function public.register_can_manage(p_business uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.business_id=p_business
    and p.active and p.role in ('admin','manager'))
    and p_business is not null and p_business=public.current_business_id()
$$;
revoke all on function public.register_can_manage(uuid) from public,anon;
grant execute on function public.register_can_manage(uuid) to authenticated;
create or replace function public.stock_is_manager() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.register_can_manage(public.current_business_id()),false)
$$;
revoke all on function public.stock_is_manager() from public,anon;
grant execute on function public.stock_is_manager() to authenticated;
create policy register_tills_create on public.register_tills for insert to authenticated
  with check(public.register_can_manage(business_id) and
    (branch_id is null or exists(select 1 from public.branches b where b.id=branch_id and b.business_id=register_tills.business_id and b.active)));
grant select,insert on public.register_tills to authenticated;
revoke update,delete,truncate on public.register_tills from public,anon,authenticated;
alter table public.shift_sessions add column if not exists till_id uuid references public.register_tills(id);
alter table public.shift_sessions add column if not exists branch_id uuid references public.branches(id);
alter table public.sales add column if not exists branch_id uuid references public.branches(id);
alter table public.sales add column if not exists till_id uuid references public.register_tills(id);
create unique index register_one_open_per_till on public.shift_sessions(till_id) where status='OPEN' and till_id is not null;
create unique index register_one_open_per_cashier on public.shift_sessions(business_id,user_id) where status='OPEN';

create function public.register_shift_scope() returns trigger
language plpgsql security definer set search_path='' as $$
declare p record; t record;
begin
  if tg_op='UPDATE' then
    if (new.business_id,new.user_id,new.till_id,new.branch_id,new.opening_float)
        is distinct from (old.business_id,old.user_id,old.till_id,old.branch_id,old.opening_float)
      or (old.status<>'OPEN' and new.status='OPEN') then
      raise exception 'Shift identity, register and opening float are immutable' using errcode='42501';
    end if;
    if auth.role()='authenticated' and (old.business_id is distinct from public.current_business_id()
      or (old.user_id is distinct from auth.uid() and not public.register_can_manage(old.business_id))) then
      raise exception 'Cannot change another cashier shift' using errcode='42501';
    end if;
    return new;
  end if;
  select * into strict p from public.profiles where id=new.user_id and business_id=new.business_id and active;
  if auth.role()='authenticated' and (new.user_id is distinct from auth.uid() or new.business_id is distinct from public.current_business_id()) then
    raise exception 'Invalid cashier or business' using errcode='42501';
  end if;
  if new.status is distinct from 'OPEN' or new.opening_float is null or new.opening_float<0 then
    raise exception 'Invalid opening shift';
  end if;
  new.branch_id:=p.branch_id;
  if new.branch_id is not null and not exists(select 1 from public.branches where id=new.branch_id and business_id=new.business_id and active) then
    raise exception 'Invalid cashier branch';
  end if;
  if new.till_id is null then
    insert into public.register_tills(business_id,branch_id,name) values(new.business_id,new.branch_id,'Till 1') on conflict do nothing;
    select id into new.till_id from public.register_tills where business_id=new.business_id and branch_id is not distinct from new.branch_id and lower(trim(name))='till 1' and active;
  end if;
  select * into strict t from public.register_tills where id=new.till_id and business_id=new.business_id and active;
  if t.branch_id is distinct from new.branch_id then raise exception 'Till belongs to another branch' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function public.register_shift_scope() from public,anon,authenticated;
create trigger register_shift_scope before insert or update on public.shift_sessions
for each row execute function public.register_shift_scope();

-- Transit is still business-owned stock, but cannot be sold from either location.
alter table public.stock_transfers add column status text not null default 'received' check(status in ('in_transit','received','cancelled'));
alter table public.stock_transfers add column completed_at timestamptz;
alter table public.stock_transfers add column completed_by uuid;
create index stock_transfers_in_transit on public.stock_transfers(business_id,id) where status='in_transit';
create index if not exists register_transfer_product on public.stock_transfer_items(product_id,transfer_id);
create function public.register_transit_qty(p_business uuid,p_product uuid) returns numeric
language sql stable security definer set search_path='' as $$
  select coalesce(sum(i.qty),0) from public.stock_transfer_items i
  join public.stock_transfers t on t.id=i.transfer_id and t.business_id=i.business_id
  where i.business_id=p_business and i.product_id=p_product and t.status='in_transit'
$$;
revoke all on function public.register_transit_qty(uuid,uuid) from public,anon,authenticated;

create function public.register_available_qty(p_business uuid,p_product uuid,p_branch uuid,p_stock numeric)
returns numeric language sql stable security definer set search_path='' as $$
  select case when p_stock is null then null
    when p_branch is null then p_stock-coalesce((select sum(qty) from public.branch_stock where business_id=p_business and product_id=p_product),0)
      -public.register_transit_qty(p_business,p_product)
    else coalesce((select qty from public.branch_stock where business_id=p_business and product_id=p_product and branch_id=p_branch),0)
  end
$$;
revoke all on function public.register_available_qty(uuid,uuid,uuid,numeric) from public,anon,authenticated;
create function public.register_stock(p_shift uuid default null)
returns table(product_id uuid,available numeric) language plpgsql stable security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); loc uuid;
begin
  select branch_id into loc from public.profiles where id=auth.uid() and business_id=b and active;
  if not found then raise exception 'Invalid register scope' using errcode='42501'; end if;
  if p_shift is not null then
    select branch_id into loc from public.shift_sessions where id=p_shift and business_id=b and user_id=auth.uid() and status='OPEN';
    if not found then raise exception 'Invalid shift' using errcode='42501'; end if;
  end if;
  return query select p.id,public.register_available_qty(b,p.id,loc,p.stock) from public.products p where p.business_id=b;
end $$;
revoke all on function public.register_stock(uuid) from public,anon;
grant execute on function public.register_stock(uuid) to authenticated;

create function public.register_sale_location() returns trigger
language plpgsql security definer set search_path='' as $$
declare s record;
begin
  new.branch_id:=null; new.till_id:=null;
  if new.shift_id is not null then
    select * into strict s from public.shift_sessions where id=new.shift_id and business_id=new.business_id and user_id=new.cashier_id;
    if s.till_id is null then raise exception 'Shift predates register upgrade; reconcile before recording sale'; end if;
    if s.status<>'OPEN' and coalesce(new.offline_uuid,'') not like 'payment:%' then raise exception 'Shift is closed'; end if;
    new.branch_id:=s.branch_id; new.till_id:=s.till_id;
  elsif new.cashier_id is not null then
    select branch_id into new.branch_id from public.profiles where id=new.cashier_id and business_id=new.business_id and active;
    if not found then raise exception 'Invalid sale cashier'; end if;
  end if;
  return new;
end $$;
revoke all on function public.register_sale_location() from public,anon,authenticated;
create trigger register_sale_location before insert on public.sales for each row execute function public.register_sale_location();

-- Every existing authorized sale path inserts its lines before reducing products.stock.
-- Keep that aggregate reduction intact; atomically consume only the correct allocation.
create function public.register_consume_location() returns trigger
language plpgsql security definer set search_path='' as $$
declare s record; p record; available numeric;
begin
  if new.product_id is null then return new; end if;
  select * into strict s from public.sales where id=new.sale_id;
  select * into strict p from public.products where id=new.product_id and business_id=s.business_id for update;
  if new.qty is null or new.qty<=0 or new.qty>20000 or new.qty<>round(new.qty,3) then raise exception 'Invalid quantity'; end if;
  if new.qty<>trunc(new.qty) and (coalesce(p.track_serials,false) or
      coalesce((to_jsonb(p)->>'portion_size')::numeric,0)>0 or lower(coalesce(p.unit,'piece')) not in ('kg','g','litre','ml','metre')) then
      raise exception 'This product requires a whole quantity';
  end if;
  available:=public.register_available_qty(s.business_id,p.id,s.branch_id,p.stock);
  if available is not null and available<new.qty then raise exception 'Insufficient stock at register location (have %, need %)',available,new.qty; end if;
  if s.branch_id is not null and p.stock is not null then
    update public.branch_stock set qty=qty-new.qty,updated_at=now()
      where business_id=s.business_id and product_id=p.id and branch_id=s.branch_id;
    if not found then raise exception 'No stock allocated to this branch'; end if;
  end if;
  return new;
end $$;
revoke all on function public.register_consume_location() from public,anon,authenticated;
create trigger register_consume_location before insert on public.sale_items for each row execute function public.register_consume_location();

-- Prevent counts, marketplace orders, and direct stock adjustments from making
-- physical allocations negative. A conflicting count must be reconciled first.
create function public.register_guard_allocations() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.stock is distinct from old.stock and
     (new.stock is null or public.register_available_qty(new.business_id,new.id,null,new.stock)<0)
     and (exists(select 1 from public.branch_stock where product_id=new.id and qty>0)
          or public.register_transit_qty(new.business_id,new.id)>0) then
    raise exception 'Stock cannot be reduced below branch and in-transit allocations';
  end if;
  return new;
end $$;
revoke all on function public.register_guard_allocations() from public,anon,authenticated;
create trigger register_guard_allocations before update of stock on public.products for each row execute function public.register_guard_allocations();

-- Transfer: reserve from source now, receive or cancel exactly once later.
create function public.dispatch_register_stock(p_from uuid,p_to uuid,p_items jsonb,p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); tid uuid; f text:='Main store'; dest text:='Main store'; it jsonb; p record; q numeric;
begin
  if not coalesce(public.register_can_manage(b),false) then raise exception 'Stock manager required' using errcode='42501'; end if;
  if not exists(select 1 from public.profiles where id=auth.uid() and business_id=b and
       (role='admin' or branch_id is not distinct from p_from)) then raise exception 'Manager can dispatch only from assigned location' using errcode='42501'; end if;
  if p_from is not null then select name into strict f from public.branches where id=p_from and business_id=b and active; end if;
  if p_to is not null then select name into strict dest from public.branches where id=p_to and business_id=b and active; end if;
  if p_from is not distinct from p_to or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Invalid transfer'; end if;
  if (select count(distinct value->>'product_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then raise exception 'Duplicate products'; end if;
  perform id from public.products where business_id=b and id in(select (value->>'product_id')::uuid from jsonb_array_elements(p_items)) order by id for update;
  insert into public.stock_transfers(business_id,from_branch_id,to_branch_id,from_name,to_name,note,status)
    values(b,p_from,p_to,f,dest,left(p_note,1000),'in_transit') returning id into tid;
  for it in select value from jsonb_array_elements(p_items) loop
    select * into strict p from public.products where business_id=b and id=(it->>'product_id')::uuid;
    if p.track_lots or p.track_serials then raise exception 'Batch or serial tracked stock requires location-level reconciliation before transfer'; end if;
    if coalesce(it->>'qty','') !~ '^[0-9]+([.][0-9]{1,3})?$' then raise exception 'Invalid transfer quantity'; end if;
    q:=(it->>'qty')::numeric;
    if q<>trunc(q) and (lower(coalesce(p.unit,'piece')) not in ('kg','g','litre','ml','metre') or coalesce((to_jsonb(p)->>'portion_size')::numeric,0)>0) then raise exception 'Whole units required'; end if;
    if q<=0 or q>20000 or p.stock is null or q>public.register_available_qty(b,p.id,p_from,p.stock) then raise exception 'Insufficient source stock'; end if;
    if p_from is not null then update public.branch_stock set qty=qty-q,updated_at=now() where product_id=p.id and branch_id=p_from and business_id=b; end if;
    insert into public.stock_transfer_items(transfer_id,business_id,product_id,qty) values(tid,b,p.id,q);
  end loop;
  return tid;
end $$;
create function public.finish_register_transfer(p_transfer uuid,p_receive boolean)
returns void language plpgsql security definer set search_path='' as $$
declare t record; dest uuid; i record;
begin
  select * into strict t from public.stock_transfers where id=p_transfer and business_id=public.current_business_id() for update;
  if not coalesce(public.register_can_manage(t.business_id),false) then raise exception 'Stock manager required' using errcode='42501'; end if;
  if p_receive is null or t.status<>'in_transit' then raise exception 'Transfer is not in transit'; end if;
  dest:=case when p_receive then t.to_branch_id else t.from_branch_id end;
  if not exists(select 1 from public.profiles where id=auth.uid() and business_id=t.business_id and
       (role='admin' or branch_id is not distinct from dest)) then raise exception 'Manager can confirm only at assigned location' using errcode='42501'; end if;
  if dest is not null and not exists(select 1 from public.branches where id=dest and business_id=t.business_id and active) then raise exception 'Destination not available'; end if;
  perform id from public.products where business_id=t.business_id and id in(select product_id from public.stock_transfer_items where transfer_id=t.id) order by id for update;
  if dest is not null then
    for i in select product_id,qty from public.stock_transfer_items where transfer_id=t.id and business_id=t.business_id loop
      insert into public.branch_stock(business_id,branch_id,product_id,qty) values(t.business_id,dest,i.product_id,i.qty)
      on conflict(branch_id,product_id) do update set qty=public.branch_stock.qty+excluded.qty,updated_at=now();
    end loop;
  end if;
  update public.stock_transfers set status=case when p_receive then 'received' else 'cancelled' end,completed_at=now(),completed_by=auth.uid() where id=t.id;
end $$;
revoke all on function public.dispatch_register_stock(uuid,uuid,jsonb,text),public.finish_register_transfer(uuid,boolean) from public,anon;
grant execute on function public.dispatch_register_stock(uuid,uuid,jsonb,text),public.finish_register_transfer(uuid,boolean) to authenticated;
-- Preserve the old RPC's immediate transfer behaviour, but enforce the same stock rules.
create or replace function public.transfer_stock(p_from uuid,p_to uuid,p_items jsonb,p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
  t:=public.dispatch_register_stock(p_from,p_to,p_items,p_note);
  perform public.finish_register_transfer(t,true);
  return t;
end $$;
-- Only active tenant managers may mutate product/purchasing catalogue directly.
-- Existing table RLS continues to restrict tenant ownership and other permissions.
do $$ declare rel text; op text; begin
  foreach rel in array array['products','suppliers','purchase_orders','purchase_order_items','supplier_payments','stock_counts','expenses','loans','fixed_assets','equity_transactions'] loop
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
-- Prevent deleting a location with physical allocations or in-flight shipments.
create function public.register_guard_branch_delete() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.branch_stock where branch_id=old.id and qty>0)
     or exists(select 1 from public.stock_transfers where status='in_transit' and (from_branch_id=old.id or to_branch_id=old.id)) then
    raise exception 'Move or reconcile stock before deleting this branch';
  end if;
  return old;
end $$;
revoke all on function public.register_guard_branch_delete() from public,anon,authenticated;
create trigger register_guard_branch_delete before delete on public.branches for each row execute function public.register_guard_branch_delete();
-- Finance and supplier records are restricted to a manager/admin, not just hidden in navigation.
do $$ declare rel text; begin
  foreach rel in array array['suppliers','purchase_orders','purchase_order_items','supplier_payments','expenses','loans','fixed_assets','equity_transactions'] loop
    if to_regclass('public.'||rel) is not null then
      execute format('create policy register_manager_read on public.%I as restrictive for select to authenticated using (public.register_can_manage(public.current_business_id()))',rel);
    end if;
  end loop;
end $$;
commit;
