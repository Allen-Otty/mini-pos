create function public.quote_payment_cart(p_business uuid,p_items jsonb)
returns numeric language plpgsql security invoker set search_path='' as $$
declare item jsonb; product record; total numeric:=0; qty numeric;
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Invalid cart'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
 if coalesce(item->>'qty','') !~ '^[0-9]+([.][0-9]{1,3})?$' then raise exception 'Invalid quantity'; end if;
 qty:=(item->>'qty')::numeric;
 select * into product from public.products where business_id=p_business and id=(item->>'product_id')::uuid;
 if not found then raise exception 'Unknown or foreign product'; end if;
 total:=total+public.authoritative_bundle_total(qty,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb));
 end loop;
 return total;
end $$;
revoke all on function public.quote_payment_cart(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.quote_payment_cart(uuid,jsonb) to service_role;
grant execute on function public.authoritative_bundle_total(numeric,numeric,jsonb) to service_role;
