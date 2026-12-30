-- Disposable fixture only; run after the Paystack binding migration.
begin;
do $$ begin
 assert not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'b2b_%' and p.prosecdef),'privileged wholesale body in API schema';
 assert not has_function_privilege('anon','public.b2b_place_order(uuid,jsonb,text,text,text,uuid)','execute'),'anonymous order access';
 assert not has_function_privilege('authenticated','public.b2b_settle_gateway(uuid,uuid,text,numeric,text)','execute'),'client gateway settlement';
 assert has_function_privilege('service_role','public.b2b_settle_gateway(uuid,uuid,text,numeric,text)','execute'),'server gateway settlement unavailable';
 assert not has_function_privilege('anon','b2b_private.b2b_place_order(uuid,jsonb,text,text,text,uuid)','execute'),'anonymous private implementation access';
end $$;
set local role service_role;
do $$ begin
 begin
  perform public.b2b_settle_gateway(gen_random_uuid(),gen_random_uuid(),'success',1,'fixture');
  raise exception 'Missing attempt accepted' using errcode='XX000';
 exception when no_data_found then null;end;
end $$;
reset role;
insert into public.platform_admins(user_id,is_primary_owner) values('00000000-0000-0000-0000-000000000299',false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000299',true);
set local role authenticated;
do $$ begin assert not b2b_private.platform_admin(),'delegated admin inherited owner access';end $$;
rollback;
