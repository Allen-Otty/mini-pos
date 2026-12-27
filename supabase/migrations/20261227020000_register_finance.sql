-- Online manual register checkout; digital payments retain the ledger flow.
begin;
alter table public.products add column if not exists wholesale_price numeric check(wholesale_price is null or wholesale_price>=0);
alter table public.sales add column register_cash_amount numeric;
alter table public.sales add column register_tenders jsonb;
alter table public.sales add column register_price_mode text check(register_price_mode in ('retail','wholesale'));
alter table public.sales add column register_discount_percent numeric check(register_discount_percent between 0 and 100);
alter table public.sales add column register_delivery jsonb;
alter table public.sales drop constraint if exists sales_payment_method_check;
alter table public.sales add constraint sales_payment_method_check check(payment_method in ('cash','card','credit','pochi','mpesa','kcb','paystack','airtel','split'));
create table public.register_sale_requests(
  business_id uuid not null references public.businesses(id),
  sale_key uuid not null,
  cashier_id uuid not null,
  request jsonb not null,
  sale_id uuid not null references public.sales(id),
  primary key(business_id,sale_key)
);
alter table public.register_sale_requests enable row level security;
revoke all on public.register_sale_requests from public,anon,authenticated;

-- Keep the old sale RPC but reserve the new idempotency namespace for the RPC below.
create or replace function public.process_sale(
  p_business_id uuid, p_cashier_id uuid, p_receipt_no text, p_customer_id uuid,
  p_subtotal_excl_vat numeric, p_vat_total numeric, p_total numeric, p_offline_uuid text, p_items jsonb,
  p_payment_method text default 'cash', p_shift_id uuid default null, p_mpesa_receipt_no text default null
) returns uuid language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null or p_cashier_id is distinct from auth.uid()
       or p_business_id is distinct from public.current_business_id() then
      raise exception 'Invalid sale scope' using errcode='42501';
    end if;
    if not exists(select 1 from public.profiles where id=auth.uid() and business_id=p_business_id and active) then
      raise exception 'Active cashier required' using errcode='42501';
    end if;
    if p_shift_id is not null and not exists(select 1 from public.shift_sessions where id=p_shift_id and business_id=p_business_id and user_id=auth.uid() and status='OPEN') then
      raise exception 'Invalid cashier shift' using errcode='42501';
    end if;
    if coalesce(p_payment_method,'cash') not in ('cash','card','credit','pochi')
       or coalesce(p_offline_uuid,'') ~ '^(payment|authorized|register):'
       or (p_payment_method is distinct from 'pochi' and p_mpesa_receipt_no is not null) then
      raise exception 'Use the payment ledger to record digital payments' using errcode='42501';
    end if;
    if p_payment_method='pochi' then
      if coalesce(p_mpesa_receipt_no,'') !~ '^[A-Z0-9]{10}$' then
        raise exception 'Invalid Pochi reference' using errcode='22023';
      end if;
      perform pg_advisory_xact_lock(hashtextextended(p_business_id::text || ':pochi:' || p_mpesa_receipt_no,0));
      if exists (select 1 from public.sales where business_id=p_business_id and mpesa_receipt_no=p_mpesa_receipt_no
        and (p_offline_uuid is null or offline_uuid is distinct from p_offline_uuid)) then
        raise exception 'Pochi reference was already recorded' using errcode='23505';
      end if;
    end if;
  end if;
  return public.process_priced_sale(p_business_id,p_cashier_id,p_receipt_no,p_customer_id,
    p_subtotal_excl_vat,p_vat_total,p_total,p_offline_uuid,p_items,p_payment_method,p_shift_id,p_mpesa_receipt_no);
end $$;

revoke all on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)
  from public,anon;
grant execute on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)
  to authenticated,service_role;

create function public.process_register_sale(
 p_key uuid,p_shift uuid,p_customer uuid,p_items jsonb,p_mode text,p_discount numeric,
 p_tenders jsonb,p_delivery jsonb,p_total numeric,p_serials jsonb default '[]'
) returns uuid language plpgsql security definer set search_path='' as $$
declare b uuid:=public.current_business_id(); u uuid:=auth.uid(); prior record; request jsonb;
  it jsonb; p record; qty numeric; base numeric; amount numeric; net numeric:=0; gross numeric:=0;
  base_net numeric:=0; base_gross numeric:=0; lines jsonb:='[]'; cash numeric:=0; tender_total numeric:=0;
  method text; m text; sid uuid; serial_item jsonb; selected_serial text; changed integer;
begin
  if u is null or b is null or p_key is null or not exists(select 1 from public.profiles where id=u and business_id=b and active)
     or not exists(select 1 from public.businesses where id=b and active) then
    raise exception 'Active register user required' using errcode='42501';
  end if;
  request:=jsonb_build_object('shift',p_shift,'customer',p_customer,'items',p_items,'mode',p_mode,'discount',p_discount,'tenders',p_tenders,'delivery',p_delivery,'total',p_total,'serials',p_serials);
  perform pg_advisory_xact_lock(hashtextextended(b::text||':register:'||p_key::text,0));
  select * into prior from public.register_sale_requests where business_id=b and sale_key=p_key;
  if found then
    if prior.cashier_id is distinct from u or prior.request is distinct from request then raise exception 'Sale key already used for a different checkout' using errcode='23505'; end if;
    return prior.sale_id;
  end if;
  perform 1 from public.shift_sessions where id=p_shift and business_id=b and user_id=u and status='OPEN' and till_id is not null for share;
  if not found then raise exception 'Open your own register shift first' using errcode='42501'; end if;
  if p_customer is not null and not exists(select 1 from public.customers where id=p_customer and business_id=b) then raise exception 'Invalid customer'; end if;
  if p_mode is null or p_mode not in ('retail','wholesale') or p_discount is null or p_discount<0 or p_discount>=100 or p_discount<>round(p_discount,2) then raise exception 'Invalid price mode or discount'; end if;
  if p_discount>0 and not coalesce(public.register_can_manage(b),false) then raise exception 'A manager must authorize discounts' using errcode='42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Invalid cart'; end if;
  if (select count(distinct value->>'product_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then raise exception 'Duplicate products'; end if;
  if jsonb_typeof(p_serials) is distinct from 'array' or jsonb_array_length(p_serials)>200 then raise exception 'Invalid serial selections'; end if;
  if p_delivery is not null and (jsonb_typeof(p_delivery) is distinct from 'object'
     or p_delivery - array['address','phone'] <> '{}'::jsonb
     or length(trim(coalesce(p_delivery->>'address',''))) not between 1 and 500
     or length(trim(coalesce(p_delivery->>'phone',''))) not between 1 and 50) then raise exception 'Invalid delivery details'; end if;

  perform id from public.products where business_id=b and id in(select (value->>'product_id')::uuid from jsonb_array_elements(p_items)) order by id for update;
  for it in select value from jsonb_array_elements(p_items) loop
    if coalesce(it->>'qty','') !~ '^[0-9]+([.][0-9]{1,3})?$' then raise exception 'Invalid quantity'; end if;
    qty:=(it->>'qty')::numeric;
    select * into strict p from public.products where business_id=b and id=(it->>'product_id')::uuid and not archived;
    base:=public.authoritative_bundle_total(qty,p.price,p.price_breaks);
    amount:=case when p_mode='wholesale' and p.wholesale_price is not null then round(qty*p.wholesale_price,2) else base end;
    amount:=round(amount*(100-p_discount)/100,2);
    gross:=gross+amount; net:=net+amount/(1+coalesce(p.vat_rate,0));
    base_gross:=base_gross+base; base_net:=base_net+base/(1+coalesce(p.vat_rate,0));
    lines:=lines||jsonb_build_array(jsonb_build_object('product_id',p.id,'qty',qty,'total',amount));
    if p.track_serials then
      select value into serial_item from jsonb_array_elements(p_serials) where value->>'product_id'=p.id::text;
      if not found or jsonb_typeof(serial_item->'serials') is distinct from 'array' or jsonb_array_length(serial_item->'serials')<>qty
        or (select count(distinct value) from jsonb_array_elements_text(serial_item->'serials'))<>qty then raise exception 'Select exact serial numbers'; end if;
    end if;
  end loop;
  if p_total is distinct from gross or gross<=0 then raise exception 'Price changed or invalid total'; end if;
  if jsonb_typeof(p_tenders) is distinct from 'array' or jsonb_array_length(p_tenders) not between 1 and 2 then raise exception 'Invalid tender'; end if;
  if (select count(distinct value->>'method') from jsonb_array_elements(p_tenders))<>jsonb_array_length(p_tenders) then raise exception 'Duplicate payment method'; end if;
  for it in select value from jsonb_array_elements(p_tenders) loop
    m:=it->>'method';
    if m is null or m not in ('cash','card','credit') or coalesce(it->>'amount','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Invalid tender'; end if;
    amount:=(it->>'amount')::numeric;
    if amount<=0 or (m='credit' and (p_customer is null or jsonb_array_length(p_tenders)>1)) then raise exception 'Invalid credit or tender amount'; end if;
    tender_total:=tender_total+amount;
    if m='cash' then cash:=amount; end if;
    method:=m;
  end loop;
  if tender_total<>gross then raise exception 'Tender total must equal sale total'; end if;
  if jsonb_array_length(p_tenders)=2 then method:='split'; end if;
  -- Original pricing path preserves trading hours, tax checks and all stock triggers.
  sid:=public.process_priced_sale(b,u,'RC-'||p_key::text,p_customer,round(base_net,2),round(base_gross-base_net,2),
    base_gross,'register:'||p_key::text,p_items,case when method='split' then 'cash' else method end,p_shift,null);
  for it in select value from jsonb_array_elements(lines) loop
    update public.sale_items set line_total=(it->>'total')::numeric,price=round((it->>'total')::numeric/(it->>'qty')::numeric,4)
     where sale_id=sid and product_id=(it->>'product_id')::uuid;
  end loop;
  for serial_item in select value from jsonb_array_elements(p_serials) loop
    if (select count(*) from jsonb_array_elements(p_serials) where value->>'product_id'=serial_item->>'product_id')<>1 or
      not exists(select 1 from public.sale_items i join public.products p on p.id=i.product_id
        where i.sale_id=sid and p.id=(serial_item->>'product_id')::uuid and p.track_serials) then raise exception 'Invalid serial product'; end if;
    for selected_serial in select jsonb_array_elements_text(serial_item->'serials') loop
      update public.product_serials set status='sold',sale_id=sid where business_id=b and product_id=(serial_item->>'product_id')::uuid and serial_no=selected_serial
        and status='in_stock';
      get diagnostics changed=row_count;
      if changed<>1 then raise exception 'Serial unavailable'; end if;
    end loop;
  end loop;
  update public.sales set subtotal_excl_vat=round(net,2),vat_total=round(gross-net,2),total=gross,payment_method=method,
    register_cash_amount=cash,register_tenders=p_tenders,register_price_mode=p_mode,register_discount_percent=p_discount,register_delivery=p_delivery
    where id=sid and business_id=b;
  insert into public.register_sale_requests values(b,p_key,u,request,sid);
  insert into public.audit_log(business_id,actor_id,action,target_table,target_id,details)
    values(b,u,'sale.register_finalized','sales',sid::text,jsonb_build_object('total',gross,'tenders',p_tenders,'discount_percent',p_discount,'price_mode',p_mode));
  return sid;
end $$;
revoke all on function public.process_register_sale(uuid,uuid,uuid,jsonb,text,numeric,jsonb,jsonb,numeric,jsonb) from public,anon,service_role;
grant execute on function public.process_register_sale(uuid,uuid,uuid,jsonb,text,numeric,jsonb,jsonb,numeric,jsonb) to authenticated;
commit;
