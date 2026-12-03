-- Staged only. Apply after verifying the live schema and backing up the staging database.
begin;
alter table public.businesses add column if not exists pending_plan text;
alter table public.businesses add column if not exists pending_billing text;

-- Private resolver. The current plan catalog (including explicit false flags) wins.
-- An inactive catalog row is closed to new purchases, not to existing paid customers.
create or replace function public.resolve_business_entitlements(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare b public.businesses; d public.plan_definitions; f jsonb; ok boolean; why text;
begin
 select * into b from public.businesses where id=p_business;
 if not found then return jsonb_build_object('allowed',false,'reason','business_missing'); end if;
 select * into d from public.plan_definitions where plan=coalesce(b.subscription_plan,'Free');
 why := case
  when b.active is distinct from true then 'business_inactive'
  when d.plan is null then 'plan_missing'
  when b.pending_plan is not null then 'payment_pending'
  when d.plan='Free' and coalesce(b.subscription_status,'free') not in ('free','active') then 'status_invalid'
  when d.plan<>'Free' and (coalesce(b.subscription_status,'') not in ('active','trial') or b.subscription_renews_at is null) then 'status_invalid'
  when d.plan<>'Free' and b.subscription_renews_at<=now() then 'expired'
  else null end;
 ok := why is null;
 f := coalesce(d.flags,'{}'::jsonb) || coalesce(b.feature_overrides,'{}'::jsonb);
 return jsonb_build_object('business_id',b.id,'plan',coalesce(b.subscription_plan,'Free'),
  'status',b.subscription_status,'allowed',ok,'reason',why,'now',now(),'renews_at',b.subscription_renews_at,
  'expired',coalesce(why='expired',false),'pending_plan',b.pending_plan,'pending_billing',b.pending_billing,
  'flags',case when ok then f else '{}'::jsonb end,
  'max_tellers',case when d.max_tellers is null then null else d.max_tellers::bigint+coalesce(b.extra_tellers,0) end,
  'max_branches',case when d.max_branches is null then null else d.max_branches::bigint+coalesce(b.extra_branches,0) end,
  'max_products',case when d.max_products is null then null else d.max_products::bigint+coalesce(b.extra_products,0) end);
end $$;
revoke all on function public.resolve_business_entitlements(uuid) from public,anon,authenticated;

create or replace function public.current_entitlements()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare p public.profiles; s jsonb;
begin
 if auth.uid() is null then return jsonb_build_object('allowed',false,'reason','unauthenticated'); end if;
 select * into p from public.profiles where id=auth.uid();
 if not found or p.active is distinct from true then
  return jsonb_build_object('allowed',false,'reason','profile_inactive');
 end if;
 s:=public.resolve_business_entitlements(p.business_id);
 -- Staff lose operational access when team access is disabled. Owner remains able to resolve billing.
 if (s->'allowed') = 'true'::jsonb and p.id is distinct from (select owner_id from public.businesses where id=p.business_id) and
    ((s->'flags'->'teamAccounts') is distinct from 'true'::jsonb or
     ((s->>'max_tellers') is not null and (select count(*) from public.profiles q where q.business_id=p.business_id and q.active=true and q.id<=p.id and q.id is distinct from (select owner_id from public.businesses where id=p.business_id))>(s->>'max_tellers')::bigint)) then
  s:=s || jsonb_build_object('allowed',false,'reason','staff_not_entitled','flags','{}'::jsonb);
 end if;
 return s || jsonb_build_object('user_id',p.id,'role',p.role,'bypass',false);
end $$;
revoke all on function public.current_entitlements() from public,anon;
grant execute on function public.current_entitlements() to authenticated;

-- Lock the tenant row before counting or writing. All quota-expanding operations use
-- the same lock, including service-role teller creation. Missing flags deny access.
create or replace function public.assert_business_entitlement(p_business uuid,p_feature text default null)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog,public as $$
declare s jsonb;
begin
 perform 1 from public.businesses where id=p_business for update;
 if auth.uid() is not null and not public.is_platform_admin() then
  if not exists(select 1 from public.profiles where id=auth.uid() and business_id=p_business and active=true) then
   raise exception 'ENTITLEMENT_DENIED: invalid membership' using errcode='42501';
  end if;
  s:=public.current_entitlements();
 else s:=public.resolve_business_entitlements(p_business); end if;
 if (s->'allowed') is distinct from 'true'::jsonb then
  raise exception 'ENTITLEMENT_DENIED: %',coalesce(s->>'reason','unknown') using errcode='42501';
 end if;
 if p_feature is not null and (s->'flags'->p_feature) is distinct from 'true'::jsonb then
  raise exception 'ENTITLEMENT_DENIED: % is not included in this plan',p_feature using errcode='42501';
 end if;
 return s;
end $$;
revoke all on function public.assert_business_entitlement(uuid,text) from public,anon,authenticated;

-- No caller-controlled sale timestamp can extend a subscription. Offline records remain
-- queued and can be reconciled after renewal; no unrestricted 48-hour write grace.
create or replace function public.enforce_subscription_active()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v jsonb; oldv jsonb; bid uuid; prev uuid; feature text:=nullif(tg_argv[0],''); method text;
begin
 v:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if tg_table_name='sale_items' then
  select business_id into bid from public.sales where id=(v->>'sale_id')::uuid;
  if tg_op='UPDATE' then select business_id into prev from public.sales where id=old.sale_id; end if;
 else
  bid:=(v->>'business_id')::uuid;
  if tg_op='UPDATE' then prev:=(to_jsonb(old)->>'business_id')::uuid; end if;
 end if;
 if tg_op='UPDATE' and prev is distinct from bid then raise exception 'ENTITLEMENT_DENIED: tenant cannot change' using errcode='42501'; end if;
 -- Maintenance statements without a JWT are not application requests.
 if auth.uid() is null and auth.role() is distinct from 'service_role' then return case when tg_op='DELETE' then old else new end; end if;
 perform public.assert_business_entitlement(bid,feature);
 if tg_table_name in ('stock_transfers','stock_transfer_items') then perform public.assert_business_entitlement(bid,'multiBranch'); end if;
 if tg_table_name='sales' and (tg_op='INSERT' or (tg_op='UPDATE' and (v->>'payment_method') is distinct from (to_jsonb(old)->>'payment_method'))) then
  method:=lower(coalesce(v->>'payment_method','cash'));
  perform public.assert_business_entitlement(bid,case when method='cash' then 'cashSales' else 'mpesaStk' end);
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
revoke all on function public.enforce_subscription_active() from public,anon,authenticated;

-- Explicit table map. No feature gate on derived stock journals or sale-driven lot
-- decrements: these must still maintain inventory integrity on lower tiers.
do $$
declare m record;
begin
 for m in select * from (values
 ('sales',''),('sale_items',''),('products',''),('expenses',''),('branches',''),
 ('customers','customers'),('tables','restaurantKitchen'),('kitchen_tickets','restaurantKitchen'),
 ('shift_sessions','shifts'),('customer_invoices','invoicing'),('customer_invoice_items','invoicing'),
 ('customer_invoice_payments','invoicing'),('suppliers','purchasesSuppliers'),('purchase_orders','purchasesSuppliers'),
 ('supplier_payments','purchasesSuppliers'),('stock_counts','inventoryControl'),('stock_count_items','inventoryControl'),
 ('stock_transfers','inventoryControl'),('stock_transfer_items','inventoryControl')
 ) as v(tbl,flag) loop
  if to_regclass('public.'||m.tbl) is null then raise exception 'Required entitlement table missing: %',m.tbl; end if;
  execute format('drop trigger if exists trg_enforce_subscription_active on public.%I',m.tbl);
  execute format('create trigger trg_enforce_subscription_active before insert or update or delete on public.%I for each row execute function public.enforce_subscription_active(%L)',m.tbl,m.flag);
 end loop;
end $$;

create or replace function public.enforce_team_limit()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare s jsonb; n bigint; lim bigint; owner uuid;
begin
 if tg_op='UPDATE' and new.business_id is distinct from old.business_id and auth.uid() is not null and not public.is_platform_admin() then
  raise exception 'ENTITLEMENT_DENIED: profile tenant cannot change' using errcode='42501';
 end if;
 if new.business_id is null or new.active is false then return new; end if;
 select owner_id into owner from public.businesses where id=new.business_id;
 if new.id=owner and new.role='admin' then return new; end if;
 if tg_op='UPDATE' and old.business_id=new.business_id and old.active is distinct from false and old.id is distinct from owner then return new; end if;
 s:=public.assert_business_entitlement(new.business_id,'teamAccounts');
 lim:=(s->>'max_tellers')::bigint;
 select count(*) into n from public.profiles where business_id=new.business_id and active is distinct from false and id<>new.id and id is distinct from owner;
 if lim is not null and n>=lim then raise exception 'ENTITLEMENT_DENIED: teller limit % reached',lim using errcode='42501'; end if;
 return new;
end $$;
create or replace function public.enforce_branch_limit()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare s jsonb; n bigint; lim bigint;
begin
 if new.active is false then return new; end if;
 if tg_op='UPDATE' and old.business_id=new.business_id and old.active is distinct from false then return new; end if;
 s:=public.assert_business_entitlement(new.business_id,null); lim:=(s->>'max_branches')::bigint;
 select count(*) into n from public.branches where business_id=new.business_id and active is distinct from false and id<>new.id;
 if lim is not null and n>=lim then raise exception 'ENTITLEMENT_DENIED: branch limit % reached',lim using errcode='42501'; end if;
 return new;
end $$;
create or replace function public.enforce_product_limit()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare s jsonb; n bigint; lim bigint;
begin
 s:=public.assert_business_entitlement(new.business_id,null); lim:=(s->>'max_products')::bigint;
 select count(*) into n from public.products where business_id=new.business_id;
 if lim is not null and n>=lim then raise exception 'ENTITLEMENT_DENIED: product limit % reached',lim using errcode='42501'; end if;
 return new;
end $$;
revoke all on function public.enforce_team_limit(),public.enforce_branch_limit(),public.enforce_product_limit() from public,anon,authenticated;
drop trigger if exists trg_enforce_team_limit on public.profiles;
create trigger trg_enforce_team_limit before insert or update of role,active,business_id on public.profiles for each row execute function public.enforce_team_limit();
drop trigger if exists trg_enforce_branch_limit on public.branches;
create trigger trg_enforce_branch_limit before insert or update of active,business_id on public.branches for each row execute function public.enforce_branch_limit();
drop trigger if exists trg_enforce_product_limit on public.products;
create trigger trg_enforce_product_limit before insert on public.products for each row execute function public.enforce_product_limit();

-- Manual payment claims: a tenant can only submit a pending claim. Quote price is
-- server-owned; approval is an explicit platform-admin attestation of actual payment.
-- Serialise receipt use across the manual and automated paths.
alter table public.subscription_claims add column if not exists verified_amount numeric;
alter table public.subscription_claims add column if not exists catalog_quote boolean not null default false;
create or replace function public.guard_subscription_claim()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare d public.plan_definitions; code text;
begin
 if tg_op='INSERT' then
  if auth.uid() is null or not exists(select 1 from public.profiles p join public.businesses b on b.id=p.business_id where p.id=auth.uid() and p.business_id=new.business_id and p.role='admin' and p.active=true and b.owner_id=p.id and b.active=true) then
   raise exception 'Only the business owner may submit a claim' using errcode='42501'; end if;
  select * into d from public.plan_definitions where plan=new.plan and active=true and plan<>'Free';
  if not found or new.billing not in ('monthly','yearly') then raise exception 'Invalid subscription selection'; end if;
  new.amount:=case when new.billing='yearly' then d.price_yearly else d.price_monthly end;
  if new.amount is null or new.amount<=0 or new.amount::text in ('NaN','Infinity','-Infinity') then raise exception 'Invalid catalog price'; end if;
  new.status:='pending'; new.submitted_by:=auth.uid(); new.reviewed_at:=null;
  new.reviewer_note:=null; new.verified_amount:=null; new.catalog_quote:=true; new.created_at:=now();
  new.mpesa_code:=upper(btrim(new.mpesa_code));
  if new.mpesa_code is null or new.mpesa_code !~ '^[A-Z0-9]{6,40}$' then raise exception 'Invalid receipt'; end if;
 else
  if not public.is_platform_admin() then raise exception 'Platform review required' using errcode='42501'; end if;
  if old.status<>'pending' or new.status not in ('approved','rejected') or
     (to_jsonb(new)-array['status','reviewer_note','reviewed_at','verified_amount']) is distinct from (to_jsonb(old)-array['status','reviewer_note','reviewed_at','verified_amount']) then
   raise exception 'Claim is immutable after submission or review' using errcode='42501'; end if;
  if new.status='approved' then
   if new.amount is null or new.amount<=0 or new.amount::text in ('NaN','Infinity','-Infinity') or new.plan not in ('Core','Control','Core Group','Control Group') or new.billing not in ('monthly','yearly') then raise exception 'Invalid legacy claim; reconcile manually'; end if;
   select * into d from public.plan_definitions where plan=new.plan;
   if not found or new.verified_amount is null or new.verified_amount::text in ('NaN','Infinity','-Infinity')
      or new.verified_amount<new.amount or (not new.catalog_quote and new.verified_amount<case when new.billing='yearly' then d.price_yearly else d.price_monthly end)
      or nullif(btrim(new.reviewer_note),'') is null then
    raise exception 'Verified amount and statement reference required' using errcode='42501';
   end if;
   perform 1 from public.businesses where id=new.business_id for update;
   code:=upper(btrim(new.mpesa_code));
   perform pg_advisory_xact_lock(hashtextextended('subscription-receipt:'||code,0));
   if exists(select 1 from public.subscription_claims where id<>new.id and status='approved' and upper(btrim(mpesa_code))=code)
      or exists(select 1 from public.subscription_payments where status in ('paid','underpaid') and upper(btrim(mpesa_receipt))=code) then
    raise exception 'Duplicate subscription receipt'; end if;
  end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_subscription_claim() from public,anon,authenticated;
drop trigger if exists aaa_guard_subscription_claim on public.subscription_claims;
create trigger aaa_guard_subscription_claim before insert or update on public.subscription_claims for each row execute function public.guard_subscription_claim();

create or replace function public.guard_subscription_receipt()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare code text;
begin
 if tg_op='INSERT' then
  -- Serialize quote creation against pending-plan cancellation and tenant changes.
  perform 1 from public.businesses where id=new.business_id and active=true for update;
  if not found then raise exception 'Inactive or missing business'; end if;
  if new.amount_expected::text in ('NaN','Infinity','-Infinity') then raise exception 'Invalid catalog price'; end if;
  if new.status is distinct from 'pending' or new.amount_paid is not null or new.mpesa_receipt is not null or new.applied_at is not null or not exists (
    select 1 from public.plan_definitions d where d.plan=new.plan and d.active=true and d.plan<>'Free'
      and new.billing in ('monthly','yearly') and new.amount_expected>0
      and new.amount_expected=case when new.billing='yearly' then d.price_yearly else d.price_monthly end
  ) then raise exception 'Subscription payment must use the active catalog quote'; end if;
  return new;
 end if;
 if (to_jsonb(new)->'business_id',to_jsonb(new)->'plan',to_jsonb(new)->'billing',to_jsonb(new)->'amount_expected')
     is distinct from (to_jsonb(old)->'business_id',to_jsonb(old)->'plan',to_jsonb(old)->'billing',to_jsonb(old)->'amount_expected') then
   raise exception 'Subscription quote is immutable'; end if;
 if new.env is distinct from old.env then raise exception 'Payment environment is immutable'; end if;
 if old.status='paid' and (new.status is distinct from 'paid' or new.amount_paid is distinct from old.amount_paid or new.mpesa_receipt is distinct from old.mpesa_receipt or new.applied_at is distinct from old.applied_at) then raise exception 'Paid payment cannot be reopened or altered'; end if;
 if new.status in ('paid','underpaid') and old.status is distinct from new.status and new.mpesa_receipt is not null then
  code:=upper(btrim(new.mpesa_receipt));
  if code='' then raise exception 'Empty receipt'; end if;
  perform pg_advisory_xact_lock(hashtextextended('subscription-receipt:'||code,0));
  if exists(select 1 from public.subscription_claims where status='approved' and upper(btrim(mpesa_code))=code)
     or exists(select 1 from public.subscription_payments where id<>new.id and status in ('paid','underpaid') and upper(btrim(mpesa_receipt))=code) then
   raise exception 'Duplicate subscription receipt'; end if;
  new.mpesa_receipt:=code;
 end if;
 if new.status='paid' and old.status is distinct from 'paid' and (new.env<>'production' or new.amount_paid is null or new.amount_paid::text in ('NaN','Infinity','-Infinity') or new.amount_paid<new.amount_expected or new.mpesa_receipt is null) then
  raise exception 'Verified full payment and receipt required';
 end if;
 return new;
end $$;
revoke all on function public.guard_subscription_receipt() from public,anon,authenticated;
drop trigger if exists trg_guard_subscription_receipt on public.subscription_payments;
create trigger trg_guard_subscription_receipt before insert or update on public.subscription_payments for each row execute function public.guard_subscription_receipt();

-- Keep pending signup fields protected even if an older live guard lacks them.
create or replace function public.guard_pending_subscription()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
 if current_user in ('authenticated','anon') and not public.is_platform_admin() then
  if tg_op='INSERT' then new.pending_plan:=null; new.pending_billing:=null;
  elsif new.pending_plan is distinct from old.pending_plan or new.pending_billing is distinct from old.pending_billing then
   raise exception 'Subscription pending state is server-managed' using errcode='42501'; end if;
 end if;
 if tg_op='UPDATE' and new.subscription_status='active' and new.subscription_renews_at is distinct from old.subscription_renews_at then
  new.pending_plan:=null; new.pending_billing:=null;
 end if;
 return new;
end $$;
revoke all on function public.guard_pending_subscription() from public,anon,authenticated;
drop trigger if exists trg_guard_pending_subscription on public.businesses;
create trigger trg_guard_pending_subscription before insert or update on public.businesses for each row execute function public.guard_pending_subscription();

-- Replace legacy trial logic with a single-use, catalog-validated owner operation.
create or replace function public.start_free_trial(p_plan text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.businesses; bid uuid;
begin
 select business_id into bid from public.profiles where id=auth.uid() and role='admin' and active=true;
 select * into b from public.businesses where id=bid for update;
 if not found or b.owner_id is distinct from auth.uid() or b.active is distinct from true then
  raise exception 'Active business owner required' using errcode='42501'; end if;
 if b.subscription_started_at is not null or coalesce(b.subscription_plan,'Free')<>'Free' or b.pending_plan is not null then
  raise exception 'Trial unavailable' using errcode='42501'; end if;
 if not exists(select 1 from public.plan_definitions where plan=p_plan and active=true and plan<>'Free' and price_monthly>0) then
  raise exception 'Unavailable trial plan'; end if;
 update public.businesses set subscription_plan=p_plan,subscription_status='trial',
   subscription_started_at=now(),subscription_renews_at=now()+interval '7 days' where id=bid;
 return public.current_entitlements();
end $$;
revoke all on function public.start_free_trial(text) from public,anon;
grant execute on function public.start_free_trial(text) to authenticated;

-- Use platform authorization rather than a hardcoded reviewer email.
drop policy if exists claims_super_admin_update on public.subscription_claims;
create policy claims_super_admin_update on public.subscription_claims for update to authenticated
 using(public.is_platform_admin()) with check(public.is_platform_admin());
drop policy if exists claims_super_admin_select_all on public.subscription_claims;
create policy claims_super_admin_select_all on public.subscription_claims for select to authenticated using(public.is_platform_admin());

-- Reinstall approval transition explicitly: old production definitions may differ.
create or replace function public.apply_subscription_claim() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.status='approved' and old.status='pending' then
  update public.businesses set subscription_plan=new.plan,subscription_status='active',
   subscription_started_at=coalesce(subscription_started_at,now()),
   subscription_renews_at=(case when subscription_plan=new.plan and subscription_renews_at>now() then subscription_renews_at else now() end)
     +case when new.billing='yearly' then interval '365 days' else interval '30 days' end
  where id=new.business_id;
  new.reviewed_at:=now();
 elsif new.status='rejected' and old.status='pending' then new.reviewed_at:=now();
 end if;
 return new;
end $$;
revoke all on function public.apply_subscription_claim() from public,anon,authenticated;
drop trigger if exists trg_apply_subscription_claim on public.subscription_claims;
create trigger trg_apply_subscription_claim before update on public.subscription_claims for each row execute function public.apply_subscription_claim();

-- A pending signup may revert to Free before a payment attempt; after an attempt,
-- support must reconcile it rather than risk a late callback reopening the plan.
create or replace function public.cancel_pending_plan() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.businesses;
begin
 select x.* into b from public.businesses x join public.profiles p on p.business_id=x.id
 where p.id=auth.uid() and p.role='admin' and p.active=true and x.owner_id=p.id and x.active=true for update of x;
 if not found or b.pending_plan is null or coalesce(b.subscription_plan,'Free')<>'Free' then
  raise exception 'No cancellable pending signup' using errcode='42501'; end if;
 if exists(select 1 from public.subscription_payments where business_id=b.id)
    or exists(select 1 from public.subscription_claims where business_id=b.id and status<>'rejected') then
  raise exception 'Payment attempt exists; contact support for reconciliation' using errcode='42501'; end if;
 update public.businesses set pending_plan=null,pending_billing=null where id=b.id;
 return public.current_entitlements();
end $$;
revoke all on function public.cancel_pending_plan() from public,anon;
grant execute on function public.cancel_pending_plan() to authenticated;

-- Feature-bound reads for dedicated premium tables only. Base sales and product
-- history remain readable under existing tenant RLS; reports derived from them
-- cannot be made secret by hiding a button.
create or replace function public.has_current_entitlement(p_feature text) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select coalesce(public.is_platform_admin(),false) or exists(
  select 1 from public.current_entitlements() s where s->'allowed'='true'::jsonb and s->'flags'->p_feature='true'::jsonb)
$$;
revoke all on function public.has_current_entitlement(text) from public,anon;
grant execute on function public.has_current_entitlement(text) to authenticated;
do $$
declare m record;
begin
 for m in select * from (values
 ('customer_invoices','invoicing'),('customer_invoice_items','invoicing'),('customer_invoice_payments','invoicing'),
 ('suppliers','purchasesSuppliers'),('purchase_orders','purchasesSuppliers'),('supplier_payments','purchasesSuppliers'),
 ('stock_counts','inventoryControl'),('stock_count_items','inventoryControl'),
 ('stock_transfers','inventoryControl'),('stock_transfer_items','inventoryControl'),
 ('kitchen_tickets','restaurantKitchen'),('tables','restaurantKitchen'),('shift_sessions','shifts')
 ) as x(tbl,flag) loop
  execute format('alter table public.%I enable row level security',m.tbl);
  execute format('drop policy if exists entitlement_feature_read on public.%I',m.tbl);
  execute format('create policy entitlement_feature_read on public.%I as restrictive for select to authenticated using ((select public.has_current_entitlement(%L)))',m.tbl,m.flag);
 end loop;
end $$;

-- The application cannot change paid receipt settings or Pochi configuration
-- directly through REST when its entitlement is absent. Internal billing writes
-- and platform maintenance are not customer settings changes.
create or replace function public.guard_business_feature_settings() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
declare a jsonb:=to_jsonb(old); b jsonb:=to_jsonb(new); k text;
begin
 if current_user not in ('authenticated','anon') or public.is_platform_admin() then return new; end if;
 foreach k in array array['receipt_phone','receipt_footer','receipt_show_logo','receipt_show_vat_breakdown'] loop
  if a->k is distinct from b->k and not public.has_current_entitlement('receiptCustomisation') then
   raise exception 'ENTITLEMENT_DENIED: receipt customisation' using errcode='42501'; end if;
 end loop;
 if a->'pochi_number' is distinct from b->'pochi_number' and nullif(b->>'pochi_number','') is not null and not public.has_current_entitlement('mpesaStk') then
  raise exception 'ENTITLEMENT_DENIED: digital payments' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function public.guard_business_feature_settings() from public,anon,authenticated;
drop trigger if exists trg_guard_business_feature_settings on public.businesses;
create trigger trg_guard_business_feature_settings before update on public.businesses for each row execute function public.guard_business_feature_settings();

-- Reinstall the protected billing-field boundary on the actual target table.
-- SECURITY INVOKER is required: trusted definer RPCs and service operations can
-- perform billing transitions; a direct authenticated UPDATE cannot.
create or replace function public.guard_business_subscription() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
declare a jsonb; b jsonb; k text;
begin
 if current_user not in ('authenticated','anon') or public.is_platform_admin() then return new; end if;
 if tg_op='INSERT' then
  if auth.uid() is null or new.owner_id is distinct from auth.uid() then
   raise exception 'ENTITLEMENT_DENIED: invalid owner' using errcode='42501'; end if;
  new.subscription_plan:='Free'; new.subscription_status:='free';
  new.subscription_started_at:=null; new.subscription_renews_at:=null;
  new.extra_tellers:=0; new.extra_branches:=0; new.extra_products:=0;
  new.feature_overrides:='{}'::jsonb; new.active:=true;
  new.pending_plan:=null; new.pending_billing:=null;
  -- Suspended columns exist on some, but not all, captured schemas.
  new:=jsonb_populate_record(new,'{"suspended_reason":null,"suspended_at":null}');
  return new;
 end if;
 a:=to_jsonb(old); b:=to_jsonb(new);
 foreach k in array array['id','owner_id','subscription_plan','subscription_status','subscription_started_at',
 'subscription_renews_at','extra_tellers','extra_branches','extra_products','feature_overrides',
 'active','pending_plan','pending_billing','suspended_reason','suspended_at'] loop
  if a->k is distinct from b->k then
   raise exception 'ENTITLEMENT_DENIED: protected business field %',k using errcode='42501'; end if;
 end loop;
 return new;
end $$;
revoke all on function public.guard_business_subscription() from public,anon,authenticated;
drop trigger if exists trg_guard_business_subscription on public.businesses;
create trigger trg_guard_business_subscription before insert or update on public.businesses for each row execute function public.guard_business_subscription();

create or replace function public.is_current_business_owner(p_business uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.businesses where id=p_business and owner_id=auth.uid() and active=true)
$$;
revoke all on function public.is_current_business_owner(uuid) from public,anon;
grant execute on function public.is_current_business_owner(uuid) to authenticated;

-- Protect membership even if a legacy profile policy allows direct self updates.
-- New staff identities must be provisioned through the authenticated service
-- function; direct owner bootstrap may only bind the actual owner to their tenant.
create or replace function public.guard_profile_membership() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
declare s jsonb;
begin
 if current_user not in ('authenticated','anon') or public.is_platform_admin() then return new; end if;
 if tg_op='INSERT' then
  if new.id is distinct from auth.uid() or new.role is distinct from 'admin' or new.active is distinct from true
     or not public.is_current_business_owner(new.business_id) then
   raise exception 'ENTITLEMENT_DENIED: use authorized account provisioning' using errcode='42501'; end if;
  return new;
 end if;
 if new.id is distinct from old.id or new.business_id is distinct from old.business_id then
  raise exception 'ENTITLEMENT_DENIED: immutable profile membership' using errcode='42501'; end if;
 if new.role is distinct from old.role or new.active is distinct from old.active
    or (to_jsonb(new)->'branch_id') is distinct from (to_jsonb(old)->'branch_id') then
  s:=public.current_entitlements();
  if s->'allowed' is distinct from 'true'::jsonb or s->>'role'<>'admin'
    or s->>'business_id' is distinct from old.business_id::text
    or not public.is_current_business_owner(old.business_id) then
   raise exception 'ENTITLEMENT_DENIED: owner authorization required' using errcode='42501'; end if;
  if new.role='admin' and old.role is distinct from 'admin' then
   raise exception 'ENTITLEMENT_DENIED: platform admin promotion required' using errcode='42501'; end if;
  if old.id=auth.uid() and (new.role is distinct from old.role or new.active is distinct from old.active) then
   raise exception 'ENTITLEMENT_DENIED: owner role and status are protected' using errcode='42501'; end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_profile_membership() from public,anon,authenticated;
drop trigger if exists aaa_guard_profile_membership on public.profiles;
create trigger aaa_guard_profile_membership before insert or update on public.profiles for each row execute function public.guard_profile_membership();

commit;
