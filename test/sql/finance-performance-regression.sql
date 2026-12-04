begin;
insert into auth.users values('00000000-0000-0000-0000-000000000091'),('00000000-0000-0000-0000-000000000092');
insert into public.businesses(id,owner_id) values('00000000-0000-0000-0000-000000000093','00000000-0000-0000-0000-000000000091'),('00000000-0000-0000-0000-000000000094','00000000-0000-0000-0000-000000000092');
insert into public.profiles values('00000000-0000-0000-0000-000000000091','00000000-0000-0000-0000-000000000093','admin',true),('00000000-0000-0000-0000-000000000092','00000000-0000-0000-0000-000000000094','admin',true);
-- Aggregate fixture rows only; no posted sales are produced in a live database.
alter table public.sales disable trigger finance_validate_legacy_cash;
insert into public.sales(business_id,total,created_at) values('00000000-0000-0000-0000-000000000093',123,now()),('00000000-0000-0000-0000-000000000093',77,now()-interval '2 months'),('00000000-0000-0000-0000-000000000094',999,now());
alter table public.sales enable trigger finance_validate_legacy_cash;
alter table public.sales enable row level security;
grant select on public.sales to authenticated;
create policy fixture_sales_read on public.sales for select to authenticated using(business_id=public.current_business_id());
set local role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000091',true);
do $$ declare s jsonb;begin
 s:=public.finance_dashboard_summary();
 if (s->>'today_total')::numeric<>123 or (s->>'month_total')::numeric<>123 or (s->>'sale_count')::int<>2 then raise exception 'Dashboard aggregation/tenant mismatch %',s;end if;
 if has_function_privilege('anon','public.finance_dashboard_summary()','EXECUTE') then raise exception 'Anonymous summary exposed';end if;
end $$;
reset role;
rollback;
