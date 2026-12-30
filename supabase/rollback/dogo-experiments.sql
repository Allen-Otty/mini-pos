-- Removes Dogo UX analytics. Deletes collected analytics events only; no commerce data is touched.
begin;
drop function if exists public.dogo_ux_config(), public.dogo_ux_track(uuid,jsonb), public.dogo_ux_save(text,text,text,integer,text,integer,integer), public.dogo_ux_report(integer);
drop function if exists marketplace_private.dogo_ux_config(), marketplace_private.dogo_ux_report(p_days integer), marketplace_private.dogo_ux_save(p_id text, p_control text, p_treatment text, p_share integer, p_status text, p_days integer, p_min_sample integer), marketplace_private.dogo_ux_track(p_visitor uuid, p_events jsonb);
drop function if exists marketplace_private.require_owner();
drop table if exists marketplace_private.ux_events, marketplace_private.experiments;
commit;
