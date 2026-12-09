update public.products set price=120 where code='A';
do $$ begin
 if (select count(*) from public.product_price_versions where product_id='00000000-0000-0000-0000-000000000030')<>2 then raise exception 'Price history missing'; end if;
 if not exists(select 1 from public.product_price_versions where price=116) then raise exception 'Original price missing'; end if;
 begin update public.product_price_versions set price=1; raise exception 'Mutation accepted'; exception when raise_exception then if sqlerrm='Mutation accepted' then raise; end if; end;
end $$;
