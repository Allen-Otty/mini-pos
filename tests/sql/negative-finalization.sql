do $$ begin
 if not exists(select 1 from public.sales where offline_uuid='payment:00000000-0000-0000-0000-000000000040' and total=120) then raise exception 'Snapshot total lost'; end if;
 begin perform public.record_confirmed_payment_sale('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000040',null,'bad',null,null); raise exception 'Foreign payment accepted'; exception when no_data_found then null; end;
end $$;
