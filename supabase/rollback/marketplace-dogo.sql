-- Reverses marketplace-issues.sql, dogo-storefronts.sql and marketplace-reservations.sql.
-- Export marketplace_order_issues and dogo_storefront_billing first: dropping them loses records.
begin;
drop table if exists public.marketplace_order_issues;
drop function if exists marketplace_private.issue_history();
drop function if exists public.storefront_activate(uuid,text,integer,numeric,text), public.storefront_suspend(uuid,boolean,text), public.storefront_set_plan(numeric,integer), public.storefront_resolve(text);
drop function if exists marketplace_private.storefront_activate(uuid,text,integer,numeric,text), marketplace_private.storefront_suspend(uuid,boolean,text), marketplace_private.storefront_set_plan(numeric,integer), marketplace_private.storefront_resolve(text), marketplace_private.reserved_name(text);
drop table if exists public.dogo_storefront_billing, public.dogo_storefronts, public.dogo_storefront_plan;
drop trigger if exists marketplace_order_stock on public.marketplace_orders;
drop function if exists marketplace_private.order_stock(), marketplace_private.stock_covers(uuid,jsonb,uuid,boolean);
alter table public.marketplace_orders drop column if exists buyer_id, drop column if exists stock_state, drop column if exists reserved_until;
commit;
