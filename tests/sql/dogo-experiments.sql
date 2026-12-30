-- Runs after dogo-commerce.sql on the disposable database.
\set ON_ERROR_STOP on
begin;
update public.platform_admins set is_primary_owner=true;
select set_config('request.jwt.claim.sub',(select user_id::text from public.platform_admins limit 1),true);
do $$ begin
 perform public.dogo_ux_save('layout-test','grid','list',50,'running',14,30);
 if (public.dogo_ux_config()->>'treatment')<>'list' then raise exception 'config missing'; end if;
end $$;
do $$ declare v uuid:=gen_random_uuid(); ev uuid:=gen_random_uuid(); batch jsonb; r jsonb; begin
 batch:=jsonb_build_array(
  jsonb_build_object('id',ev,'event','view','layout','list','experiment','layout-test','variant','treatment'),
  jsonb_build_object('id',ev,'event','view','layout','list'),
  jsonb_build_object('id',gen_random_uuid(),'event','order_placed','layout','list','order_id',gen_random_uuid()),
  jsonb_build_object('id','bad','event','nonsense','layout','x'));
 if public.dogo_ux_track(v,batch)<>1 then raise exception 'duplicates, unknown orders and bad events must be dropped'; end if;
 r:=public.dogo_ux_report(30);
 if (r->'groups'->0->>'visitors')::int<>1 or (r->'groups'->0->>'revenue')::numeric<>0 then raise exception 'report wrong: %',r; end if;
end $$;
select set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
do $$ begin
 begin perform public.dogo_ux_report(30); raise exception 'non-owner read the report';
 exception when insufficient_privilege then null; end;
 begin perform public.dogo_ux_save('layout-x','grid','list',50,'running',14,30); raise exception 'non-owner changed an experiment';
 exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
 begin perform * from marketplace_private.ux_events; raise exception 'anon read events';
 exception when insufficient_privilege then null; end;
 begin perform public.dogo_ux_report(30); raise exception 'anon ran the report';
 exception when insufficient_privilege then null; end;
end $$;
do $$ begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'dogo_ux_%' and p.prosecdef) then raise exception 'Privileged analytics implementation exposed in API schema';end if;
end $$;
rollback;
