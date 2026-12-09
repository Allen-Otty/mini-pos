create function public.authoritative_bundle_total(p_qty integer,p_price numeric,p_breaks jsonb)
returns numeric language plpgsql immutable set search_path='' as $$
declare dp numeric[]:=array[0::numeric]; i integer; b jsonb; q integer; v numeric; best numeric;
begin
 if p_qty is null or p_qty<1 or p_qty>20000 or p_price is null or p_price<0 or p_price>1000000000 then raise exception 'Invalid quantity or price'; end if;
 if p_breaks is not null and jsonb_typeof(p_breaks)<>'array' then raise exception 'Invalid bundle configuration'; end if;
 if jsonb_array_length(coalesce(p_breaks,'[]'))>100 then raise exception 'Too many bundle tiers'; end if;
 for i in 1..p_qty loop
 best:=dp[i]+p_price;
 for b in select value from jsonb_array_elements(coalesce(p_breaks,'[]')) loop
 q:=floor((b->>'qty')::numeric); v:=(b->>'price')::numeric;
 if q>=2 and q<=i and v>=0 and v<q*p_price then best:=least(best,dp[i-q+1]+v); end if;
 end loop;
 dp:=array_append(dp,best);
 end loop;
 return round(dp[p_qty+1],2);
end $$;
revoke all on function public.authoritative_bundle_total(integer,numeric,jsonb) from public,anon,authenticated;
create or replace function public.process_sale(
  p_business_id uuid, p_cashier_id uuid, p_receipt_no text, p_customer_id uuid,
  p_subtotal_excl_vat numeric, p_vat_total numeric, p_total numeric, p_offline_uuid text, p_items jsonb,
  p_payment_method text default 'cash'::text, p_shift_id uuid default null::uuid, p_mpesa_receipt_no text default null::text
) returns uuid
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_product record; v_lines jsonb := '[]'; v_line numeric; v_net numeric := 0; v_grand numeric := 0; v_tax numeric := 0; v_rate numeric;
  v_sale_id uuid; v_item jsonb; v_qty int; v_current_stock int; v_product_id uuid;
  v_safe_shift_id uuid; v_safe_customer_id uuid;
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.role() = 'service_role', false);
  v_h record; v_when timestamptz; v_sold timestamptz; v_t time; v_open time; v_close time; v_ok boolean;
begin
  if not v_is_service then
    if v_uid is null then
      raise exception 'Not authenticated' using errcode = '28000';
    end if;
    if p_business_id is distinct from public.current_business_id() then
      raise exception 'You cannot record sales for another business' using errcode = '42501';
    end if;
    if p_cashier_id is not null and p_cashier_id <> v_uid
       and not exists (select 1 from public.profiles where id = p_cashier_id and business_id = p_business_id) then
      raise exception 'Cashier does not belong to this business' using errcode = '42501';
    end if;
  end if;

  if p_offline_uuid is not null then
    select id into v_sale_id from public.sales where offline_uuid = p_offline_uuid and business_id = p_business_id;
    if v_sale_id is not null then return v_sale_id; end if;
  end if;

  -- Trading hours (tellers only; admins and service role exempt)
  if not v_is_service and not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    select hours_enabled, opening_time, closing_time into v_h from public.businesses where id = p_business_id;
    if found and v_h.hours_enabled then
      v_when := now();
      begin
        v_sold := nullif(current_setting('app.sold_at', true), '')::timestamptz;
      exception when others then v_sold := null;
      end;
      if v_sold is not null and v_sold < now() - interval '2 minutes' and v_sold > now() - interval '72 hours' then
        v_when := v_sold;
      end if;
      v_t := (v_when at time zone 'Africa/Nairobi')::time;
      v_open := v_h.opening_time::time; v_close := v_h.closing_time::time;
      v_ok := case when v_open < v_close then (v_t >= v_open and v_t < v_close)
                   when v_open > v_close then (v_t >= v_open or v_t < v_close)
                   else true end;
      if not v_ok then
        raise exception 'Sales are closed. Trading hours are % to %.', v_h.opening_time, v_h.closing_time;
      end if;
    end if;
  end if;

  v_safe_shift_id := null;
  if p_shift_id is not null then
    select id into v_safe_shift_id from public.shift_sessions where id = p_shift_id and business_id = p_business_id;
  end if;
  v_safe_customer_id := null;
  if p_customer_id is not null then
    select id into v_safe_customer_id from public.customers where id = p_customer_id and business_id = p_business_id;
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Invalid sale items'; end if;
  if not v_is_service and p_cashier_id is distinct from v_uid then raise exception 'Invalid cashier' using errcode='42501'; end if;
  -- Lock products in deterministic order before computing prices or deducting stock.
  perform id from public.products where business_id=p_business_id and id in
    (select (value->>'product_id')::uuid from jsonb_array_elements(p_items)) order by id for update;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if (v_item->>'qty') is null or (v_item->>'qty') !~ '^[0-9]+$' then raise exception 'Invalid quantity'; end if;
    v_qty:=(v_item->>'qty')::int;
    select * into v_product from public.products where id=(v_item->>'product_id')::uuid and business_id=p_business_id;
    if not found then raise exception 'Unknown or foreign product'; end if;
    v_rate:=coalesce(v_product.vat_rate,0);
    if v_rate<0 or v_rate>1 then raise exception 'Invalid VAT rate'; end if;
    v_line:=public.authoritative_bundle_total(v_qty,v_product.price,nullif(to_jsonb(v_product)->'price_breaks','null'::jsonb));
    v_grand:=v_grand+v_line; v_net:=v_net+v_line/(1+v_rate);
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('product_id',v_product.id,'qty',v_qty,'code',v_product.code,'name',v_product.name,'unit',coalesce(v_product.unit,'piece'),'price',case when v_line<v_qty*v_product.price-0.001 then round(v_line/v_qty,4) else v_product.price end,'vat_rate',v_rate,'line_total',v_line));
  end loop;
  v_tax:=round(v_grand-v_net,2); v_net:=round(v_net,2);
  if p_total is distinct from round(v_grand,2) or p_subtotal_excl_vat is distinct from v_net or p_vat_total is distinct from v_tax then raise exception 'Sale pricing changed or totals invalid; refresh and reconcile'; end if;
  p_items:=v_lines; p_total:=v_grand; p_subtotal_excl_vat:=v_net; p_vat_total:=v_tax;
  insert into public.sales (
    business_id, cashier_id, customer_id, receipt_no, subtotal_excl_vat, vat_total, total,
    offline_uuid, payment_method, shift_id, mpesa_receipt_no
  ) values (
    p_business_id, p_cashier_id, v_safe_customer_id, p_receipt_no, p_subtotal_excl_vat, p_vat_total, p_total,
    p_offline_uuid, coalesce(p_payment_method, 'cash'), v_safe_shift_id, p_mpesa_receipt_no
  ) returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::int;
    v_product_id := nullif(v_item->>'product_id', '')::uuid;
    if v_product_id is not null
       and not exists (select 1 from public.products where id = v_product_id and business_id = p_business_id) then
      v_product_id := null;
    end if;

    insert into public.sale_items (sale_id, product_id, code, name, qty, price, vat_rate, line_total, unit)
    values (v_sale_id, v_product_id, v_item->>'code', v_item->>'name', v_qty,
            (v_item->>'price')::numeric, (v_item->>'vat_rate')::numeric, (v_item->>'line_total')::numeric,
            coalesce(v_item->>'unit', 'piece'));

    if v_product_id is not null then
      select stock into v_current_stock from public.products
        where id = v_product_id and business_id = p_business_id for update;
      if v_current_stock is not null then
        if v_current_stock < v_qty then
          raise exception 'Insufficient stock for product % (have %, need %)', v_item->>'name', v_current_stock, v_qty;
        end if;
        update public.products set stock = stock - v_qty where id = v_product_id and business_id = p_business_id;
      end if;
    end if;
  end loop;

  insert into public.audit_log (business_id, actor_id, actor_role, action, target_table, target_id, details)
  values (p_business_id, p_cashier_id, null, 'sale.created', 'sales', v_sale_id::text,
          jsonb_build_object('receipt_no', p_receipt_no, 'total', p_total, 'payment_method', p_payment_method));

  return v_sale_id;
end;
$function$;

 then raise exception 'Invalid quantity'; end if;
    v_qty:=(v_item->>'qty')::int;
    select * into v_product from public.products where id=(v_item->>'product_id')::uuid and business_id=p_business_id;
    if not found then raise exception 'Unknown or foreign product'; end if;
    v_rate:=coalesce(v_product.vat_rate,0);
    if v_rate<0 or v_rate>1 then raise exception 'Invalid VAT rate'; end if;
    v_line:=public.authoritative_bundle_total(v_qty,v_product.price,nullif(to_jsonb(v_product)->'price_breaks','null'::jsonb));
    v_grand:=v_grand+v_line; v_net:=v_net+v_line/(1+v_rate);
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('product_id',v_product.id,'qty',v_qty,'code',v_product.code,'name',v_product.name,'unit',coalesce(v_product.unit,'piece'),'price',case when v_line<v_qty*v_product.price-0.001 then round(v_line/v_qty,4) else v_product.price end,'vat_rate',v_rate,'line_total',v_line));
  end loop;
  v_tax:=round(v_grand-v_net,2); v_net:=round(v_net,2);
  if p_total is distinct from round(v_grand,2) or p_subtotal_excl_vat is distinct from v_net or p_vat_total is distinct from v_tax then raise exception 'Sale pricing changed or totals invalid; refresh and reconcile'; end if;
  p_items:=v_lines; p_total:=v_grand; p_subtotal_excl_vat:=v_net; p_vat_total:=v_tax;

  insert into public.sales (
    business_id, cashier_id, customer_id, receipt_no, subtotal_excl_vat, vat_total, total,
    offline_uuid, payment_method, shift_id, mpesa_receipt_no
  ) values (
    p_business_id, p_cashier_id, v_safe_customer_id, p_receipt_no, p_subtotal_excl_vat, p_vat_total, p_total,
    p_offline_uuid, coalesce(p_payment_method, 'cash'), v_safe_shift_id, p_mpesa_receipt_no
  ) returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::int;
    v_product_id := nullif(v_item->>'product_id', '')::uuid;
    if v_product_id is not null
       and not exists (select 1 from public.products where id = v_product_id and business_id = p_business_id) then
      v_product_id := null;
    end if;

    insert into public.sale_items (sale_id, product_id, code, name, qty, price, vat_rate, line_total, unit)
    values (v_sale_id, v_product_id, v_item->>'code', v_item->>'name', v_qty,
            (v_item->>'price')::numeric, (v_item->>'vat_rate')::numeric, (v_item->>'line_total')::numeric,
            coalesce(v_item->>'unit', 'piece'));

    if v_product_id is not null then
      select stock into v_current_stock from public.products
        where id = v_product_id and business_id = p_business_id for update;
      if v_current_stock is not null then
        if v_current_stock < v_qty then
          raise exception 'Insufficient stock for product % (have %, need %)', v_item->>'name', v_current_stock, v_qty;
        end if;
        update public.products set stock = stock - v_qty where id = v_product_id and business_id = p_business_id;
      end if;
    end if;
  end loop;

  insert into public.audit_log (business_id, actor_id, actor_role, action, target_table, target_id, details)
  values (p_business_id, p_cashier_id, null, 'sale.created', 'sales', v_sale_id::text,
          jsonb_build_object('receipt_no', p_receipt_no, 'total', p_total, 'payment_method', p_payment_method));

  return v_sale_id;
end;
$function$;

revoke all on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text) from public,anon;
grant execute on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text) to authenticated,service_role;
