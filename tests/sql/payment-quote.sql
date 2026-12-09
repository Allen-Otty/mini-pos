do $$ declare items jsonb:='[{"product_id":"00000000-0000-0000-0000-000000000030","qty":2,"price":1}]'; begin
 if public.quote_payment_cart('00000000-0000-0000-0000-000000000001',items)<>232 then raise exception 'Quote mismatch'; end if;
 begin perform public.quote_payment_cart('00000000-0000-0000-0000-000000000002',items); raise exception 'Foreign cart accepted'; exception when raise_exception then if sqlerrm='Foreign cart accepted' then raise; end if; end;
end $$;
