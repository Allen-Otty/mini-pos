-- Review on a restored staging copy after checkout_scope and register_finance.
-- Run in a single transaction. Refuse a drifted pricing path rather than overwrite it.
begin;
create function public.measured_line_total(item jsonb, product jsonb, unit_price numeric, tiers jsonb)
returns numeric language plpgsql immutable set search_path='' as $$
declare q numeric:=(item->>'qty')::numeric; amount numeric;
begin
 if not (item ? 'amount') then return public.authoritative_bundle_total(q,unit_price,tiers); end if;
 if jsonb_typeof(item->'amount') is distinct from 'number' or item->>'amount' !~ '^[0-9]{1,9}([.][0-9]{1,2})?$'
    or lower(coalesce(product->>'unit','')) not in ('kg','g','litre','ml','metre')
    or coalesce((product->>'track_lots')::boolean,false)
    or coalesce((product->>'track_serials')::boolean,false) or coalesce((product->>'portion_size')::numeric,0)>0
    or coalesce(tiers,'null'::jsonb) not in ('[]'::jsonb,'null'::jsonb)
    or unit_price is null or unit_price<=0 or unit_price>1000000000 or unit_price<>round(unit_price,2)
 then raise exception 'Amount pricing unavailable for this item' using errcode='22023'; end if;
 amount:=(item->>'amount')::numeric;
 -- Inventory records thousandths. Never round an amount below one increment up to a sale.
 if amount*1000<unit_price or q is distinct from round(amount/unit_price,3) or q>20000 then
   raise exception 'Amount and measured quantity disagree' using errcode='22023';
 end if;
 return amount;
end $$;
revoke all on function public.measured_line_total(jsonb,jsonb,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.measured_line_total(jsonb,jsonb,numeric,jsonb) to service_role;

-- Only replace the pricing expressions. Keep installed locks, RLS boundaries,
-- idempotency checks, shift reconciliation, triggers, grants and quote snapshots.
do $migration$
declare change record; definition text; target regprocedure;
begin
 for change in select * from (values
 ('process_priced_sale', 'public.authoritative_bundle_total(v_qty,v_product.price,',
   'public.measured_line_total(v_item,to_jsonb(v_product),v_product.price,'),
 ('process_register_sale','base:=public.authoritative_bundle_total(qty,p.price,p.price_breaks);',
   $patch$if it ? 'amount' and (p_mode<>'retail' or p_discount<>0) then raise exception 'Amount lines require retail without discount'; end if;
    base:=public.measured_line_total(it,to_jsonb(p),p.price,p.price_breaks);$patch$),
 ('quote_payment_cart','public.authoritative_bundle_total(qty,product.price,',
   'public.measured_line_total(item,to_jsonb(product),product.price,'),
 ('capture_payment_quote','public.authoritative_bundle_total(q,product.price,',
   'public.measured_line_total(item,to_jsonb(product),product.price,'),
 ('issue_active_shift_pricing',$patch$'version', v.id::text,$patch$,
   $patch$'amount_unit',p.unit,'version', v.id::text,$patch$),
 ('sync_priced_offline_sale',$patch$array['product_id','qty','version']$patch$,
   $patch$array['product_id','qty','version','amount']$patch$),
 ('sync_priced_offline_sale','line_total := public.authoritative_bundle_total(quantity,version.price,version.price_breaks);',
   $patch$if item ? 'amount' and (grant_row.versions->product.id::text->>'amount_unit') is distinct from product.unit then
      raise exception 'Recheck the authorized unit' using errcode='22023';
    end if;
    line_total := public.measured_line_total(item,to_jsonb(product),version.price,version.price_breaks);$patch$)
 ) as edits(fn,old_sql,new_sql) loop
  -- Some deployments still use the original entry points without checkout_scope wrappers.
  if not exists(select from pg_proc where pronamespace='public'::regnamespace and proname=change.fn) then
    change.fn:=case change.fn when 'issue_active_shift_pricing' then 'issue_offline_pricing'
                              when 'sync_priced_offline_sale' then 'sync_authorized_offline_sale' else change.fn end;
  end if;
  select oid::regprocedure into strict target from pg_proc where pronamespace='public'::regnamespace and proname=change.fn;
  definition:=pg_get_functiondef(target);
  if array_length(string_to_array(definition,change.old_sql),1) is distinct from 2 then
    raise exception 'Expected exactly one pricing expression in %',target;
  end if;
  execute replace(definition,change.old_sql,change.new_sql);
 end loop;
end $migration$;
commit;
