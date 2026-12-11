create table public.offline_pricing_grants (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  cashier_id uuid not null,
  shift_id uuid not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  versions jsonb not null
);

create table public.offline_sale_submissions (
  business_id uuid not null,
  sale_key uuid not null,
  cashier_id uuid not null,
  payload jsonb not null,
  sale_id uuid not null references public.sales(id),
  primary key (business_id, sale_key)
);

alter table public.offline_pricing_grants enable row level security;
alter table public.offline_sale_submissions enable row level security;
revoke all on public.offline_pricing_grants, public.offline_sale_submissions from public, anon, authenticated, service_role;
create trigger immutable_offline_grants before update or delete on public.offline_pricing_grants
  for each row execute function public.reject_price_version_mutation();
create trigger immutable_offline_submissions before update or delete on public.offline_sale_submissions
  for each row execute function public.reject_price_version_mutation();

create function public.issue_offline_pricing(p_shift uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  cashier uuid := auth.uid();
  tenant uuid := public.current_business_id();
  issued timestamptz;
  expires timestamptz;
  local_time timestamp;
  schedule record;
  versions jsonb;
  grant_id uuid;
begin
  if cashier is null or tenant is null or not exists (
    select 1 from public.shift_sessions where id=p_shift and business_id=tenant and user_id=cashier and status='OPEN'
  ) then raise exception 'An open shift for this cashier is required' using errcode='42501'; end if;

  -- Read catalogue rows and their version IDs in a single snapshot.
  select coalesce(jsonb_object_agg(p.id, jsonb_build_object(
    'version', v.id::text, 'price', v.price, 'vat_rate', v.vat_rate, 'price_breaks', v.price_breaks
  )), '{}'::jsonb) into versions
  from public.products p
  cross join lateral (
    select id, price, vat_rate, price_breaks from public.product_price_versions
    where business_id=tenant and product_id=p.id order by id desc limit 1
  ) v
  where p.business_id=tenant
    and not coalesce((to_jsonb(p)->>'archived')::boolean,false)
    and not coalesce((to_jsonb(p)->>'track_serials')::boolean,false);

  issued := clock_timestamp();
  expires := issued + interval '24 hours';
  select b.hours_enabled, b.opening_time::time as opens, b.closing_time::time as closes, p.role into strict schedule
  from public.businesses b join public.profiles p on p.business_id=b.id
  where b.id=tenant and p.id=cashier and coalesce((to_jsonb(p)->>'active')::boolean,true);
  if schedule.hours_enabled and schedule.role is distinct from 'admin' and schedule.opens <> schedule.closes then
    local_time := issued at time zone 'Africa/Nairobi';
    if not (case when schedule.opens < schedule.closes then local_time::time >= schedule.opens and local_time::time < schedule.closes
      else local_time::time >= schedule.opens or local_time::time < schedule.closes end)
    then raise exception 'Trading hours are closed' using errcode='42501'; end if;
    expires := least(expires, (local_time::date + schedule.closes +
      case when local_time::time >= schedule.closes then interval '1 day' else interval '0' end) at time zone 'Africa/Nairobi');
  end if;

  insert into public.offline_pricing_grants(business_id,cashier_id,shift_id,issued_at,expires_at,versions)
  values(tenant,cashier,p_shift,issued,expires,versions) returning id into grant_id;
  return jsonb_build_object('id',grant_id,'shiftId',p_shift,'issuedAt',issued,'expiresAt',expires,'products',versions);
end $$;

create function public.sync_authorized_offline_sale(
  p_grant uuid, p_sale_key uuid, p_shift uuid, p_customer uuid, p_method text,
  p_items jsonb, p_total numeric, p_net numeric, p_tax numeric
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  cashier uuid := auth.uid();
  tenant uuid := public.current_business_id();
  grant_row public.offline_pricing_grants%rowtype;
  previous public.offline_sale_submissions%rowtype;
  payload jsonb;
  sale uuid;
  item jsonb;
  lines jsonb := '[]';
  product public.products%rowtype;
  version public.product_price_versions%rowtype;
  quantity numeric;
  gross numeric := 0;
  net numeric := 0;
  tax numeric;
  line_total numeric;
begin
  if tenant is null or cashier is null or not exists (
    select 1 from public.profiles p where p.id=cashier and p.business_id=tenant
      and coalesce((to_jsonb(p)->>'active')::boolean,true)
  ) then raise exception 'Active cashier membership required' using errcode='42501'; end if;
  if p_sale_key is null or p_method is null or p_method not in ('cash','card','credit')
     or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200
     or (p_method='credit' and p_customer is null)
  then raise exception 'Invalid offline sale' using errcode='22023'; end if;

  payload := jsonb_build_object('grant',p_grant,'shift',p_shift,'customer',p_customer,
    'method',p_method,'items',p_items,'total',p_total,'net',p_net,'tax',p_tax);
  perform pg_advisory_xact_lock(hashtextextended(tenant::text || ':' || p_sale_key::text, 0));
  select * into previous from public.offline_sale_submissions where business_id=tenant and sale_key=p_sale_key;
  if found then
    if previous.cashier_id is distinct from cashier or previous.payload is distinct from payload then
      raise exception 'Offline sale key conflict' using errcode='42501';
    end if;
    return previous.sale_id;
  end if;

  select * into grant_row from public.offline_pricing_grants
  where id=p_grant and business_id=tenant and cashier_id=cashier and shift_id=p_shift;
  if not found or clock_timestamp() >= grant_row.expires_at then
    raise exception 'Offline pricing authorization is invalid or expired' using errcode='42501';
  end if;
  perform 1 from public.shift_sessions where id=p_shift and business_id=tenant and user_id=cashier and status='OPEN' for share;
  if not found then raise exception 'Offline sale shift is closed or invalid' using errcode='42501'; end if;
  if p_customer is not null and not exists(select 1 from public.customers where id=p_customer and business_id=tenant) then
    raise exception 'Invalid offline customer' using errcode='42501';
  end if;

  if (select count(distinct value->>'product_id') from jsonb_array_elements(p_items)) <> jsonb_array_length(p_items) then
    raise exception 'Offline products must be unique' using errcode='22023';
  end if;
  perform id from public.products where business_id=tenant and id in
    (select (value->>'product_id')::uuid from jsonb_array_elements(p_items)) order by id for update;

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object' or item - array['product_id','qty','version'] <> '{}'::jsonb
       or jsonb_typeof(item->'qty') is distinct from 'number' or coalesce(item->>'qty','') !~ '^[0-9]{1,5}([.][0-9]{1,3})?$'
       or jsonb_typeof(item->'version') is distinct from 'string' then
      raise exception 'Invalid offline line' using errcode='22023';
    end if;
    quantity := (item->>'qty')::numeric;
    select * into strict product from public.products where business_id=tenant and id=(item->>'product_id')::uuid;
    if coalesce((to_jsonb(product)->>'track_serials')::boolean,false) then
      raise exception 'Serialized products require online checkout' using errcode='22023';
    end if;
    if (grant_row.versions->product.id::text->>'version') is null or
       (grant_row.versions->product.id::text->>'version') is distinct from (item->>'version') then
      raise exception 'Invalid offline price version' using errcode='42501';
    end if;
    select * into strict version from public.product_price_versions
      where id=(item->>'version')::bigint and business_id=tenant and product_id=product.id;
    if version.vat_rate not between 0 and 1 then raise exception 'Invalid VAT rate'; end if;
    if product.stock is not null and product.stock<quantity then raise exception 'Insufficient stock'; end if;
    line_total := public.authoritative_bundle_total(quantity,version.price,version.price_breaks);
    gross := gross + line_total;
    net := net + line_total/(1+version.vat_rate);
    lines := lines || jsonb_build_array(jsonb_build_object(
      'id',product.id,'code',product.code,'name',product.name,'qty',quantity,
      'price',case when line_total<quantity*version.price-0.001 then round(line_total/quantity,4) else version.price end,
      'vat',version.vat_rate,'total',line_total,'unit',coalesce(product.unit,'piece')));
  end loop;

  tax := round(gross-net,2);
  net := round(net,2);
  if (p_total,p_net,p_tax) is distinct from (gross,net,tax) then
    raise exception 'Offline totals do not match authorized pricing' using errcode='22023';
  end if;

  if clock_timestamp() >= grant_row.expires_at then
    raise exception 'Offline pricing authorization expired during synchronization' using errcode='42501';
  end if;

  insert into public.sales(business_id,cashier_id,customer_id,receipt_no,subtotal_excl_vat,vat_total,total,
    offline_uuid,payment_method,shift_id)
  values(tenant,cashier,p_customer,'OFF-'||p_sale_key::text,net,tax,gross,
    'authorized:'||p_sale_key::text,p_method,p_shift) returning id into sale;
  for item in select value from jsonb_array_elements(lines) loop
    insert into public.sale_items(sale_id,product_id,code,name,qty,price,vat_rate,line_total,unit)
    values(sale,(item->>'id')::uuid,item->>'code',item->>'name',(item->>'qty')::numeric,
      (item->>'price')::numeric,(item->>'vat')::numeric,(item->>'total')::numeric,item->>'unit');
    update public.products set stock=stock-(item->>'qty')::numeric
      where business_id=tenant and id=(item->>'id')::uuid and stock is not null;
  end loop;
  insert into public.offline_sale_submissions values(tenant,p_sale_key,cashier,payload,sale);
  insert into public.audit_log(business_id,actor_id,action,target_table,target_id,details)
    values(tenant,cashier,'sale.created','sales',sale::text,jsonb_build_object('offline_grant',p_grant,'total',gross,'payment_method',p_method));
  return sale;
end $$;

revoke all on function public.issue_offline_pricing(uuid),
  public.sync_authorized_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric) from public,anon,service_role;
grant execute on function public.issue_offline_pricing(uuid),
  public.sync_authorized_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric) to authenticated;

-- Existing device queues remain available for reconciliation, but cannot use the old RPC.
do $$
declare legacy regprocedure;
begin
  for legacy in select p.oid::regprocedure from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='process_sale_offline'
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',legacy);
  end loop;
end $$;
