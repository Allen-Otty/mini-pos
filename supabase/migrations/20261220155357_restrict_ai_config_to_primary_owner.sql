-- Restrict the existing owner-facing configuration RPCs to the primary owner.
-- Preserve provider settings and existing SECURITY DEFINER privileges; no data rows change.
CREATE OR REPLACE FUNCTION public.ai_get_config()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.ai_config%rowtype;
begin
  if not exists (select 1 from public.platform_admins pa where pa.user_id = (select auth.uid()) and pa.is_primary_owner is true) then raise exception 'primary owner only' using errcode = '42501'; end if;
  select * into c from public.ai_config where id = 1;
  return jsonb_build_object(
    'provider', c.provider, 'model', c.model, 'enabled', c.enabled,
    'admin_enabled', c.admin_enabled, 'business_enabled', c.business_enabled, 'help_enabled', c.help_enabled,
    'temperature', c.temperature, 'daily_limit_per_business', c.daily_limit_per_business,
    'daily_limit_help', c.daily_limit_help, 'knowledge', c.knowledge,
    'key_set', coalesce(c.api_key, '') <> '',
    'key_hint', case when coalesce(c.api_key,'') <> '' then '…' || right(c.api_key, 4) end,
    'calls_today', (select count(*) from public.ai_usage where at > now() - interval '1 day'));
end $function$;

CREATE OR REPLACE FUNCTION public.ai_set_config(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not exists (select 1 from public.platform_admins pa where pa.user_id = (select auth.uid()) and pa.is_primary_owner is true) then raise exception 'primary owner only' using errcode = '42501'; end if;
  update public.ai_config set
    provider = coalesce(p->>'provider', provider),
    model = case when p ? 'model' then nullif(p->>'model','') else model end,
    api_key = case when coalesce(p->>'clear_key','') = 'true' then null
                   when coalesce(p->>'api_key','') <> '' then p->>'api_key' else api_key end,
    enabled = coalesce((p->>'enabled')::boolean, enabled),
    admin_enabled = coalesce((p->>'admin_enabled')::boolean, admin_enabled),
    business_enabled = coalesce((p->>'business_enabled')::boolean, business_enabled),
    help_enabled = coalesce((p->>'help_enabled')::boolean, help_enabled),
    temperature = coalesce((p->>'temperature')::numeric, temperature),
    daily_limit_per_business = coalesce((p->>'daily_limit_per_business')::int, daily_limit_per_business),
    daily_limit_help = coalesce((p->>'daily_limit_help')::int, daily_limit_help),
    knowledge = coalesce(p->>'knowledge', knowledge),
    updated_at = now()
  where id = 1;
end $function$;
