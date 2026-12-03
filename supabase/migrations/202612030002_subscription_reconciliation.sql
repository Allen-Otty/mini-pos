-- Staging only. Requires 202612030001. Do not apply to production.
begin;
alter table public.subscription_payments add column if not exists provider_state text not null default 'legacy';
alter table public.subscription_payments add column if not exists callback_received_at timestamptz;
alter table public.subscription_payments add column if not exists callback_result_code integer;
alter table public.subscription_payments add column if not exists query_checked_at timestamptz;
alter table public.subscription_payments add column if not exists query_result_code integer;
alter table public.subscription_payments add column if not exists account_reference text;
create table if not exists public.subscription_reconciliation_events (
 id uuid primary key default gen_random_uuid(), payment_id uuid not null references public.subscription_payments(id),
 reviewer_id uuid not null, action text not null check(action in ('statement_verified','no_funds_confirmed')),
 verified_amount numeric, receipt text, statement_reference text not null, created_at timestamptz not null default now()
);
alter table public.subscription_reconciliation_events enable row level security;
revoke all on public.subscription_reconciliation_events from public,anon,authenticated;
grant select on public.subscription_reconciliation_events to authenticated;
drop policy if exists subscription_reconciliation_admin_read on public.subscription_reconciliation_events;
create policy subscription_reconciliation_admin_read on public.subscription_reconciliation_events for select to authenticated using(public.is_platform_admin());

-- Service-only reservation; caller identity must come from verified JWT.
create or replace function public.reserve_subscription_checkout(p_user uuid,p_plan text,p_billing text,p_phone text,p_env text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.businesses; d public.plan_definitions; sp public.subscription_payments; v_amount numeric; v_id uuid:=gen_random_uuid();
begin
 if p_billing is null or p_billing not in ('monthly','yearly') or p_env is null or p_env not in ('sandbox','production')
 or p_phone is null or p_phone !~ '^254[17][0-9]{8}$' then raise exception 'Invalid checkout request'; end if;
 select x.* into b from public.businesses x join public.profiles p on p.business_id=x.id
 where p.id=p_user and p.active=true and p.role='admin' and x.owner_id=p.id and x.active=true for update of x;
 if not found then raise exception 'Active business owner required' using errcode='42501'; end if;
 if b.pending_plan is not null and (b.pending_plan is distinct from p_plan or coalesce(b.pending_billing,'monthly') is distinct from p_billing) then
 raise exception 'Pending signup selection must be reconciled first' using errcode='42501'; end if;
 select * into sp from public.subscription_payments where business_id=b.id and status='pending' order by created_at desc limit 1;
 if found then return jsonb_build_object('payment_id',sp.id,'amount',sp.amount_expected,'status',sp.status,'reused',true,
 'same_selection',sp.plan=p_plan and sp.billing=p_billing,'provider_state',sp.provider_state); end if;
 select * into d from public.plan_definitions where plan=p_plan and active=true and plan<>'Free';
 if not found then raise exception 'Unavailable plan'; end if;
 v_amount:=case when p_billing='yearly' then d.price_yearly else d.price_monthly end;
 if v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount<=0 or trunc(v_amount)<>v_amount or v_amount>150000 then raise exception 'Invalid M-Pesa catalog price'; end if;
 insert into public.subscription_payments(id,business_id,requested_by,plan,billing,amount_expected,phone,env,provider_state,account_reference)
 values(v_id,b.id,p_user,p_plan,p_billing,v_amount,p_phone,p_env,'reserved','DG'||upper(substr(replace(v_id::text,'-',''),1,10)));
 return jsonb_build_object('payment_id',v_id,'amount',v_amount,'status','pending','reused',false,'account_reference','DG'||upper(substr(replace(v_id::text,'-',''),1,10)));
end $$;
revoke all on function public.reserve_subscription_checkout(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_subscription_checkout(uuid,text,text,text,text) to service_role;
create or replace function public.record_subscription_dispatch(p_payment uuid,p_checkout text,p_merchant text,p_uncertain boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_uncertain is null or (not p_uncertain and (nullif(btrim(p_checkout),'') is null or nullif(btrim(p_merchant),'') is null)) then raise exception 'Provider identifiers required'; end if;
 update public.subscription_payments set checkout_request_id=case when p_uncertain then checkout_request_id else p_checkout end,
 merchant_request_id=case when p_uncertain then merchant_request_id else p_merchant end,
 provider_state=case when p_uncertain then 'dispatch_uncertain' else 'dispatched' end,needs_review=p_uncertain
 where id=p_payment and status='pending' and provider_state='reserved';
 if not found then raise exception 'Checkout no longer reservable'; end if;
end $$;
revoke all on function public.record_subscription_dispatch(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.record_subscription_dispatch(uuid,text,text,boolean) to service_role;
-- Untrusted callbacks and provider queries are hints, never settlement.
create or replace function public.record_subscription_callback_hint(p_checkout text,p_merchant text,p_code integer)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 update public.subscription_payments set callback_received_at=coalesce(callback_received_at,now()),callback_result_code=coalesce(callback_result_code,p_code),
 needs_review=case when status='paid' then needs_review else true end
 where checkout_request_id=p_checkout and merchant_request_id=p_merchant and p_code is not null;
 return found;
end $$;
revoke all on function public.record_subscription_callback_hint(text,text,integer) from public,anon,authenticated;
grant execute on function public.record_subscription_callback_hint(text,text,integer) to service_role;
create or replace function public.record_subscription_query_hint(p_payment uuid,p_checkout text,p_code integer)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 update public.subscription_payments set query_checked_at=now(),query_result_code=p_code,needs_review=case when status='paid' then needs_review else true end
 where id=p_payment and checkout_request_id=p_checkout and p_code is not null;
 if not found then raise exception 'Unknown checkout'; end if;
end $$;
revoke all on function public.record_subscription_query_hint(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.record_subscription_query_hint(uuid,text,integer) to service_role;
-- Platform reviewer attests to independently verified receiving account,
-- checkout/account reference, receipt and amount, not a customer SMS.
create or replace function public.reconcile_subscription_statement(p_payment uuid,p_receipt text,p_amount numeric,p_reference text,p_checkout text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare sp public.subscription_payments; b public.businesses; r jsonb;
begin
 if auth.uid() is null or not public.is_platform_admin() then raise exception 'Platform review required' using errcode='42501'; end if;
 if p_receipt is null or upper(btrim(p_receipt)) !~ '^[A-Z0-9]{6,40}$' or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0
 or length(btrim(coalesce(p_reference,'')))<8 or length(p_reference)>500 or nullif(btrim(p_checkout),'') is null then raise exception 'Verified statement evidence required'; end if;
 select * into sp from public.subscription_payments where id=p_payment for update;
 if not found or sp.env<>'production' then raise exception 'Production payment required'; end if;
 if sp.status='paid' then
  if upper(btrim(p_receipt))=sp.mpesa_receipt and p_amount=sp.amount_paid and p_checkout=sp.checkout_request_id then return jsonb_build_object('ok',true,'already',true,'status','paid'); end if;
  raise exception 'Paid payment evidence cannot change'; end if;
 if sp.status='underpaid' then raise exception 'Underpayment needs separate support reconciliation'; end if;
 if sp.checkout_request_id is not null and sp.checkout_request_id<>p_checkout then raise exception 'Checkout mismatch'; end if;
 if sp.checkout_request_id is null and sp.provider_state not in ('reserved','dispatch_uncertain','legacy') then raise exception 'Checkout mismatch'; end if;
 select * into b from public.businesses where id=sp.business_id for update;
 if not found or b.active is distinct from true then raise exception 'Inactive business; reconcile without activating'; end if;
 if b.subscription_started_at is not null and b.subscription_plan<>sp.plan and (
 exists(select 1 from public.subscription_payments other where other.business_id=b.id and other.id<>sp.id and other.status='paid' and other.applied_at>sp.created_at)
 or exists(select 1 from public.subscription_claims other where other.business_id=b.id and other.status='approved' and other.reviewed_at>sp.created_at)
 ) then raise exception 'Conflicting later plan payment; support review required'; end if;
 if sp.checkout_request_id is null then update public.subscription_payments set checkout_request_id=p_checkout where id=sp.id; end if;
 r:=public.apply_subscription_payment(p_checkout,upper(btrim(p_receipt)),p_amount,'Verified platform statement');
 if r->>'status' in ('paid','underpaid') then
 insert into public.subscription_reconciliation_events(payment_id,reviewer_id,action,verified_amount,receipt,statement_reference)
 values(sp.id,auth.uid(),'statement_verified',p_amount,upper(btrim(p_receipt)),btrim(p_reference));
 update public.subscription_payments set provider_state='statement_verified' where id=sp.id;
 end if;
 return r;
end $$;
revoke all on function public.reconcile_subscription_statement(uuid,text,numeric,text,text) from public,anon;
grant execute on function public.reconcile_subscription_statement(uuid,text,numeric,text,text) to authenticated;
create or replace function public.close_subscription_checkout(p_payment uuid,p_reference text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null or not public.is_platform_admin() then raise exception 'Platform review required' using errcode='42501'; end if;
 if length(btrim(coalesce(p_reference,'')))<8 or length(p_reference)>500 then raise exception 'No-funds verification reference required'; end if;
 update public.subscription_payments set status='failed',provider_state='no_funds_confirmed',needs_review=false
 where id=p_payment and status='pending';
 if not found then raise exception 'Pending checkout required'; end if;
 insert into public.subscription_reconciliation_events(payment_id,reviewer_id,action,statement_reference) values(p_payment,auth.uid(),'no_funds_confirmed',btrim(p_reference));
end $$;
revoke all on function public.close_subscription_checkout(uuid,text) from public,anon;
grant execute on function public.close_subscription_checkout(uuid,text) to authenticated;
-- Atomic cutover required: unreviewed legacy callback may not bypass review.
revoke all on function public.apply_subscription_payment(text,text,numeric,text) from service_role;
revoke all on function public.fail_subscription_payment(text,text,integer,text) from service_role;
commit;
