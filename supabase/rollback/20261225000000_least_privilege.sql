begin;
grant truncate, references, trigger on all tables in schema public to anon, authenticated;
alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated;
-- Tables that were already locked down before the migration must stay locked down:
do $$ declare t text; begin
  foreach t in array array['ai_config','ai_usage','dogo_application_drafts','dogo_application_events','dogo_applications','dogo_ops_cases','marketplace_listing_reviews','marketplace_listings','marketplace_moderation','marketplace_stores','offline_pricing_grants','offline_sale_submissions','payment_gateway_settings','payment_initiation_claims','payment_ledger','payment_quotes','payment_refunds','platform_payment_destination','product_price_versions','sale_items','sales'] loop
    if to_regclass('public.'||t) is not null then execute format('revoke truncate, references, trigger on public.%I from anon, authenticated', t); end if;
  end loop;
end $$;
do $$ begin
  if to_regprocedure('public.clear_pending_plan()') is not null then
    grant execute on function public.clear_pending_plan() to public, anon, authenticated;
  end if;
end $$;
commit;
