create function public.set_tenant_gateway_enabled(p_business uuid,p_gateway text,p_enabled boolean)
returns void language sql security invoker set search_path='' as $$
 insert into public.payment_gateway_settings(business_id,gateway,enabled) values(p_business,p_gateway,p_enabled)
 on conflict(business_id,gateway) do update set enabled=excluded.enabled;
$$;
revoke all on function public.set_tenant_gateway_enabled(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.set_tenant_gateway_enabled(uuid,text,boolean) to service_role;
