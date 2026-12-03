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
 if p.id is distinct from (select owner_id from public.businesses where id=p.business_id) and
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
 if tg_table_name='sales' and tg_op='INSERT' then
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
create or replace function public.guard_subscription_claim()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare d public.plan_definitions; code text;
begin
 if tg_op='INSERT' then
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and business_id=new.business_id and role='admin' and active=true) then
   raise exception 'Only the business owner may submit a claim' using errcode='42501'; end if;
  select * into d from public.plan_definitions where plan=new.plan and active=true and plan<>'Free';
  if not found or new.billing not in ('monthly','yearly') then raise exception 'Invalid subscription selection'; end if;
  new.amount:=case when new.billing='yearly' then d.price_yearly else d.price_monthly end;
  if new.amount<=0 then raise exception 'Invalid catalog price'; end if;
  new.status:='pending'; new.submitted_by:=auth.uid(); new.reviewed_at:=null;
  new.reviewer_note:=null; new.created_at:=now();
  new.mpesa_code:=upper(btrim(new.mpesa_code));
  if new.mpesa_code is null or new.mpesa_code !~ '^[A-Z0-9]{6,40}$' then raise exception 'Invalid receipt'; end if;
 else
  if not public.is_platform_admin() then raise exception 'Platform review required' using errcode='42501'; end if;
  if old.status<>'pending' or new.status not in ('approved','rejected') or
     (to_jsonb(new)-array['status','reviewer_note','reviewed_at']) is distinct from (to_jsonb(old)-array['status','reviewer_note','reviewed_at']) then
   raise exception 'Claim is immutable after submission or review' using errcode='42501'; end if;
  if new.status='approved' then
   if new.amount is null or new.amount<=0 or new.plan not in ('Core','Control','Core Group','Control Group') or new.billing not in ('monthly','yearly') then raise exception 'Invalid legacy claim; reconcile manually'; end if;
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
  if new.status is distinct from 'pending' or not exists (
    select 1 from public.plan_definitions d where d.plan=new.plan and d.active=true and d.plan<>'Free'
      and new.billing in ('monthly','yearly') and new.amount_expected>0
      and new.amount_expected=case when new.billing='yearly' then d.price_yearly else d.price_monthly end
  ) then raise exception 'Subscription payment must use the active catalog quote'; end if;
  return new;
 end if;
 if (to_jsonb(new)->'business_id',to_jsonb(new)->'plan',to_jsonb(new)->'billing',to_jsonb(new)->'amount_expected')
     is distinct from (to_jsonb(old)->'business_id',to_jsonb(old)->'plan',to_jsonb(old)->'billing',to_jsonb(old)->'amount_expected') then
   raise exception 'Subscription quote is immutable'; end if;
 if old.status='paid' and new.status is distinct from 'paid' then raise exception 'Paid payment cannot be reopened'; end if;
 if new.status in ('paid','underpaid') and old.status is distinct from new.status and new.mpesa_receipt is not null then
  code:=upper(btrim(new.mpesa_receipt));
  if code='' then raise exception 'Empty receipt'; end if;
  perform pg_advisory_xact_lock(hashtextextended('subscription-receipt:'||code,0));
  if exists(select 1 from public.subscription_claims where status='approved' and upper(btrim(mpesa_code))=code)
     or exists(select 1 from public.subscription_payments where id<>new.id and status in ('paid','underpaid') and upper(btrim(mpesa_receipt))=code) then
   raise exception 'Duplicate subscription receipt'; end if;
  new.mpesa_receipt:=code;
 end if;
 if new.status='paid' and old.status is distinct from 'paid' and (new.amount_paid is null or new.amount_paid<new.amount_expected or new.mpesa_receipt is null) then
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
language plpgsql security definer set search_path=pg_catalog,public as $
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
end $;
revoke all on function public.start_free_trial(text) from public,anon;
grant execute on function public.start_free_trial(text) to authenticated;

-- Use platform authorization rather than a hardcoded reviewer email.
drop policy if exists claims_super_admin_update on public.subscription_claims;
create policy claims_super_admin_update on public.subscription_claims for update to authenticated
 using(public.is_platform_admin()) with check(public.is_platform_admin());
drop policy if exists claims_super_admin_select_all on public.subscription_claims;
create policy claims_super_admin_select_all on public.subscription_claims for select to authenticated using(public.is_platform_admin());

commit;
