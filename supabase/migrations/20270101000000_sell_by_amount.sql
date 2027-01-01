-- Exact sell-by-amount (cents) and M-Pesa round-up. NOT applied to production.
-- A cart line may carry "amount": that figure is charged exactly, qty only drives stock.
-- Existing functions are edited in place; any unexpected definition aborts the whole migration.
begin;

create function public.sale_line_total(p_item jsonb,p_qty numeric,p_price numeric,p_breaks jsonb,p_unit text)
returns numeric language plpgsql immutable set search_path='' as $$
declare a numeric;
begin
  if p_item->>'amount' is null then return public.authoritative_bundle_total(p_qty,p_price,p_breaks); end if;
  if p_item->>'amount' !~ '^[0-9]{1,9}([.][0-9]{1,2})?$' then raise exception 'Invalid amount'; end if;
  a:=(p_item->>'amount')::numeric;
  if lower(coalesce(p_unit,'')) not in ('kg','g','litre','ml','metre')
     or jsonb_array_length(case when jsonb_typeof(p_breaks)='array' then p_breaks else '[]'::jsonb end)>0
  then raise exception 'Selling by amount is only for measured products without offers'; end if;
  if a<=0 or p_price is null or p_price<=0 or p_qty is null or p_qty<=0 or p_qty>20000 or p_qty is distinct from round(a/p_price,3)
  then raise exception 'Amount does not match quantity; refresh and try again'; end if;
  return a;
end $$;
revoke all on function public.sale_line_total(jsonb,numeric,numeric,jsonb,text) from public,anon,authenticated;
grant execute on function public.sale_line_total(jsonb,numeric,numeric,jsonb,text) to service_role;

-- The till offers amount entry only when this exists.
create function public.sale_amounts_supported() returns boolean language sql immutable set search_path='' as 'select true';
revoke all on function public.sale_amounts_supported() from public,anon;
grant execute on function public.sale_amounts_supported() to authenticated;

create function pg_temp.patch(p_fn regprocedure,p_old text,p_new text) returns void language plpgsql as $$
declare d text:=pg_get_functiondef(p_fn);
begin
  if (length(d)-length(replace(d,p_old,'')))<>length(p_old) then raise exception 'Unexpected definition of %: %',p_fn,p_old; end if;
  execute replace(d,p_old,p_new);
end $$;

-- Online sale
select pg_temp.patch('public.process_priced_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)',
 $o$public.authoritative_bundle_total(v_qty,v_product.price,nullif(to_jsonb(v_product)->'price_breaks','null'::jsonb));$o$,
 $n$public.sale_line_total(v_item,v_qty,v_product.price,nullif(to_jsonb(v_product)->'price_breaks','null'::jsonb),v_product.unit);$n$);
select pg_temp.patch('public.process_priced_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)',
 $o$case when v_line<v_qty*v_product.price-0.001$o$, $n$case when v_item->>'amount' is null and v_line<v_qty*v_product.price-0.001$n$);

-- Payment quotes
select pg_temp.patch('public.quote_payment_cart(uuid,jsonb)',
 $o$public.authoritative_bundle_total(qty,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb));$o$,
 $n$public.sale_line_total(item,qty,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb),product.unit);$n$);
select pg_temp.patch('public.capture_payment_quote(uuid,text,jsonb,numeric)',
 $o$public.authoritative_bundle_total(q,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb));$o$,
 $n$public.sale_line_total(item,q,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb),product.unit);$n$);
select pg_temp.patch('public.capture_payment_quote(uuid,text,jsonb,numeric)',
 $o$'price',round(line/q,4),$o$,
 $n$'price',case when item->>'amount' is null then round(line/q,4) else product.price end,'unit_price',case when item->>'amount' is null then null else product.price end,$n$);
select pg_temp.patch('public.record_ledger_payment_sale(uuid,uuid,uuid,text,uuid,uuid)',
 $o$(item->>'line_total')::numeric/qty,$o$, $n$coalesce((item->>'unit_price')::numeric,(item->>'line_total')::numeric/qty),$n$);

-- Offline sync
select pg_temp.patch('public.sync_priced_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric)',
 $o$array['product_id','qty','version']$o$, $n$array['product_id','qty','version','amount']$n$);
select pg_temp.patch('public.sync_priced_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric)',
 $o$public.authoritative_bundle_total(quantity,version.price,version.price_breaks);$o$,
 $n$public.sale_line_total(item,quantity,version.price,version.price_breaks,product.unit);$n$);
select pg_temp.patch('public.sync_priced_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric)',
 $o$case when line_total<quantity*version.price-0.001$o$, $n$case when item->>'amount' is null and line_total<quantity*version.price-0.001$n$);

-- Register checkout
select pg_temp.patch('public.process_register_sale(uuid,uuid,uuid,jsonb,text,numeric,jsonb,jsonb,numeric,jsonb)',
 $o$base:=public.authoritative_bundle_total(qty,p.price,p.price_breaks);$o$,
 $n$if it->>'amount' is not null and (p_mode<>'retail' or p_discount>0) then raise exception 'Amount entry needs retail price and no discount'; end if;
    base:=public.sale_line_total(it,qty,p.price,p.price_breaks,p.unit);$n$);
select pg_temp.patch('public.process_register_sale(uuid,uuid,uuid,jsonb,text,numeric,jsonb,jsonb,numeric,jsonb)',
 $o$jsonb_build_object('product_id',p.id,'qty',qty,'total',amount)$o$,
 $n$jsonb_build_object('product_id',p.id,'qty',qty,'total',amount,'unit_price',case when it->>'amount' is null then null else p.price end)$n$);
select pg_temp.patch('public.process_register_sale(uuid,uuid,uuid,jsonb,text,numeric,jsonb,jsonb,numeric,jsonb)',
 $o$price=round((it->>'total')::numeric/(it->>'qty')::numeric,4)$o$,
 $n$price=coalesce((it->>'unit_price')::numeric,round((it->>'total')::numeric/(it->>'qty')::numeric,4))$n$);

-- M-Pesa (including Pochi) is collected in whole shillings: total stays exact, the round-up is recorded apart.
alter table public.sales add column mpesa_rounding numeric(6,2) not null default 0 check (mpesa_rounding>=0 and mpesa_rounding<1);
create function public.set_mpesa_rounding() returns trigger language plpgsql set search_path='' as $$
begin
  new.mpesa_rounding:=case when new.payment_method in ('mpesa','pochi') then ceil(round(new.total,2))-round(new.total,2) else 0 end;
  return new;
end $$;
create trigger set_mpesa_rounding before insert or update of total,payment_method on public.sales
  for each row execute function public.set_mpesa_rounding();

notify pgrst, 'reload schema';
commit;
