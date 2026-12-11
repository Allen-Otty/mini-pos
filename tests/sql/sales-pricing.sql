do $$ begin
 if public.authoritative_bundle_total(6,100,'[{"qty":3,"price":250},{"qty":4,"price":310}]')<>500 then raise exception 'Bundle calculation failed'; end if;
 begin perform public.authoritative_bundle_total(-1,100,null); raise exception 'Negative quantity accepted'; exception when raise_exception then if sqlerrm='Negative quantity accepted' then raise; end if; end;
end $$;
insert into public.products values ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000001',116,0.16,null,'A','Test','piece',10);
do $$ declare sid uuid; items jsonb:='[{"product_id":"00000000-0000-0000-0000-000000000030","qty":2,"price":1,"line_total":2}]'; begin
 sid:=public.process_sale('00000000-0000-0000-0000-000000000001',null,'test',null,200,32,232,'sale-test',items,'cash',null,null);
 if not exists(select 1 from public.sale_items where sale_id=sid and price=116 and line_total=232) then raise exception 'Client price trusted'; end if;
 begin perform public.process_sale('00000000-0000-0000-0000-000000000001',null,'bad',null,2,0,2,'bad-sale',items,'cash',null,null); raise exception 'Tampered totals accepted'; exception when raise_exception then if sqlerrm='Tampered totals accepted' then raise; end if; end;
 if (select stock from public.products where code='A')<>8 then raise exception 'Stock rollback failed'; end if;
end $$;
