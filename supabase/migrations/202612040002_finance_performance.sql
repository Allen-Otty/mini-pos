-- Staging only; read-only aggregation and targeted access paths.
begin;
create index if not exists idx_sales_finance_receipt_normalized on public.sales(upper(btrim(mpesa_receipt_no)));
create index if not exists idx_finance_products_tenant_id on public.products(business_id,id);
create index if not exists idx_finance_kitchen_tenant_created on public.kitchen_tickets(business_id,created_at desc);
create index if not exists idx_finance_shift_tenant_created on public.shift_sessions(business_id,created_at desc);

-- SECURITY INVOKER: retain caller's RLS and grants. No cross-tenant input.
-- Nairobi calendar boundaries, not browser timezone. One result instead of
-- downloading every monthly sale; totals are not cached financial balances.
create function public.finance_dashboard_summary() returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare e jsonb; b uuid; d timestamptz; m timestamptz; t numeric; mt numeric; n bigint;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 e:=public.current_entitlements();
 if e->'allowed' is distinct from 'true'::jsonb or e->>'user_id' is distinct from auth.uid()::text then raise exception 'Subscription verification required' using errcode='42501';end if;
 b:=(e->>'business_id')::uuid;
 d:=date_trunc('day',now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 m:=date_trunc('month',now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select coalesce(sum(total) filter(where created_at>=d),0),coalesce(sum(total),0) into t,mt from public.sales where business_id=b and created_at>=m and created_at<=now();
 select count(*) into n from public.sales where business_id=b;
 return jsonb_build_object('today_total',t,'month_total',mt,'sale_count',n,'as_of',now());
end $$;
revoke all on function public.finance_dashboard_summary() from public,anon;
grant execute on function public.finance_dashboard_summary() to authenticated;
commit;
