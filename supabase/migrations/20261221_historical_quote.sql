grant select on public.product_price_versions to service_role;
create function public.historical_line_quote(p_business uuid,p_product uuid,p_version bigint,p_qty integer,p_issued timestamptz) returns numeric language plpgsql security invoker set search_path='' as $$
declare v public.product_price_versions%rowtype;
begin
 if p_issued is null or p_issued>clock_timestamp() or p_issued<clock_timestamp()-interval '24 hours' then raise exception 'Offline price window expired'; end if;
 select * into strict v from public.product_price_versions where business_id=p_business and product_id=p_product and recorded_at<=p_issued order by recorded_at desc,id desc limit 1;
 if v.id is distinct from p_version then raise exception 'Invalid price version'; end if;
 return public.authoritative_bundle_total(p_qty,v.price,v.price_breaks);
end $$;
revoke all on function public.historical_line_quote(uuid,uuid,bigint,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.historical_line_quote(uuid,uuid,bigint,integer,timestamptz) to service_role;
