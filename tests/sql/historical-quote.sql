do $$ declare b uuid:='00000000-0000-0000-0000-000000000001'; p uuid:='00000000-0000-0000-0000-000000000030'; v record;
begin
 select * into v from public.product_price_versions where product_id=p order by id limit 1;
 if public.historical_line_quote(b,p,v.id,2,v.recorded_at)<>232 then raise exception 'Historical price mismatch'; end if;
 begin perform public.historical_line_quote(b,p,v.id,2,clock_timestamp()-interval '2 days'); raise exception 'Expired quote accepted'; exception when raise_exception then if sqlerrm='Expired quote accepted' then raise; end if; end;
end $$;
