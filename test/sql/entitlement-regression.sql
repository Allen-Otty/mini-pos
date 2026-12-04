-- Exercise the actual staged migration against synthetic fixtures.
begin;
insert into public.businesses(id,owner_id) values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011');
insert into public.profiles values('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','admin',true);
select set_config('fixture.uid','00000000-0000-0000-0000-000000000011',true);
do $$
declare b uuid:='00000000-0000-0000-0000-000000000001'; u uuid:='00000000-0000-0000-0000-000000000011'; s jsonb; i int; p text; receipt_id uuid; old_expiry timestamptz; q jsonb;
begin
 s:=public.current_entitlements(); if s->'allowed' is distinct from 'true'::jsonb or (s->>'max_products')::int<>5 then raise exception 'Free catalog mismatch %',s; end if;
 for i in 1..5 loop insert into public.products(business_id) values(b); end loop;
 begin insert into public.products(business_id) values(b); raise exception 'quota bypass'; exception when insufficient_privilege then null; end;
 insert into public.sales(business_id,payment_method) values(b,'cash');
 begin insert into public.sales(business_id,payment_method) values(b,'mpesa'); raise exception 'digital bypass'; exception when insufficient_privilege then null; end;
 begin insert into public.customer_invoices(business_id) values(b); raise exception 'invoicing bypass'; exception when insufficient_privilege then null; end;
 begin insert into public.profiles values(gen_random_uuid(),b,'teller',true); raise exception 'staff bypass'; exception when insufficient_privilege then null; end;
 update public.businesses set extra_products=1,feature_overrides='{"invoicing":true}' where id=b;
 insert into public.products(business_id) values(b);
 insert into public.customer_invoices(business_id) values(b);
 begin insert into public.products(business_id) values(b); raise exception 'override quota bypass'; exception when insufficient_privilege then null; end;
 update public.businesses set feature_overrides='{"invoicing":false}' where id=b;
 foreach p in array array['Core','Control','Core Group','Control Group'] loop
  update public.businesses set subscription_plan=p,subscription_status='active',subscription_renews_at=now()+interval '1 day' where id=b;
  s:=public.current_entitlements();
  if s->'allowed' is distinct from 'true'::jsonb or s->>'plan'<>p or s->'flags'->'invoicing' is distinct from 'false'::jsonb then raise exception 'Plan or override failure %',s; end if;
 end loop;
 update public.businesses set subscription_renews_at=now() where id=b;
 s:=public.current_entitlements(); if s->>'reason'<>'expired' then raise exception 'Expiry failure %',s; end if;
 begin insert into public.sales(business_id) values(b); raise exception 'Expired write bypass'; exception when insufficient_privilege then null; end;
 update public.businesses set subscription_plan='Free',subscription_status='free',subscription_renews_at=null,pending_plan='Core' where id=b;
 s:=public.current_entitlements(); if s->>'reason'<>'payment_pending' then raise exception 'Pending signup bypass'; end if;
 perform public.cancel_pending_plan(); s:=public.current_entitlements(); if s->'allowed' is distinct from 'true'::jsonb then raise exception 'Cancel pending signup failed'; end if;
 update public.businesses set subscription_started_at=null where id=b;
 s:=public.start_free_trial('Core'); if s->>'status'<>'trial' then raise exception 'trial failure'; end if;
 begin perform public.start_free_trial('Control'); raise exception 'trial replay'; exception when insufficient_privilege then null; end;
 -- Actual existing M-Pesa apply function plus staged quote/receipt guard.
 insert into public.subscription_payments(business_id,plan,billing,amount_expected,phone,env,checkout_request_id) values(b,'Core','monthly',999,'fixture','production','checkout-one') returning id into receipt_id;
 q:=public.apply_subscription_payment('checkout-one','RECEIPT001',998,'fixture');
 if q->>'status'<>'underpaid' then raise exception 'underpayment accepted %',q; end if;
 insert into public.subscription_payments(business_id,plan,billing,amount_expected,phone,env,checkout_request_id) values(b,'Core','monthly',999,'fixture','production','checkout-two');
 select subscription_renews_at into old_expiry from public.businesses where id=b;
 q:=public.apply_subscription_payment('checkout-two','RECEIPT002',999,'fixture');
 if q->>'status'<>'paid' or (select subscription_renews_at from public.businesses where id=b)<>old_expiry+interval '30 days' then raise exception 'renewal failure %',q; end if;
 q:=public.apply_subscription_payment('checkout-two','RECEIPT002',999,'fixture');
 if q->'already' is distinct from 'true'::jsonb then raise exception 'idempotency failure %',q; end if;
 insert into public.subscription_claims(business_id,submitted_by,plan,billing,amount,mpesa_code,status) values(b,u,'Core','monthly',1,'receipt002','approved');
 if not exists(select 1 from public.subscription_claims where mpesa_code='RECEIPT002' and amount=999 and status='pending') then raise exception 'manual claim trust failure'; end if;
 begin update public.subscription_claims set status='approved' where mpesa_code='RECEIPT002'; raise exception 'nonplatform approval bypass'; exception when insufficient_privilege then null; end;
 perform set_config('fixture.platform','yes',true);
 begin
  update public.subscription_claims set status='approved',verified_amount=999,reviewer_note='fixture statement' where mpesa_code='RECEIPT002';
  raise exception 'duplicate receipt bypass';
 exception when raise_exception then
  if sqlerrm <> 'Duplicate subscription receipt' then raise; end if;
 end;
 perform set_config('fixture.platform','no',true);
 insert into public.subscription_claims(business_id,plan,billing,mpesa_code) values(b,'Control','yearly','RECEIPT003');
 perform set_config('fixture.platform','yes',true);
 begin update public.subscription_claims set status='approved',verified_amount=1,reviewer_note='fixture' where mpesa_code='RECEIPT003'; raise exception 'underpaid manual claim bypass'; exception when insufficient_privilege then null; end;
 update public.subscription_claims set status='approved',verified_amount=19999,reviewer_note='fixture statement' where mpesa_code='RECEIPT003';
 if (select subscription_plan from public.businesses where id=b)<>'Control' or (select subscription_renews_at from public.businesses where id=b)<>now()+interval '365 days' then raise exception 'manual plan transition failed'; end if;
 perform set_config('fixture.platform','no',true);
 insert into public.subscription_payments(business_id,plan,billing,amount_expected,phone,env,checkout_request_id) values(b,'Core','monthly',999,'fixture','sandbox','sandbox-one');
 begin
  perform public.apply_subscription_payment('sandbox-one','RECEIPT004',999,'fixture');
  raise exception 'sandbox payment bypass';
 exception when raise_exception then if sqlerrm<>'Verified full payment and receipt required' then raise; end if; end;
 if (select subscription_plan from public.businesses where id=b)<>'Control' then raise exception 'sandbox rollback failure'; end if;
end $$;
-- Real authenticated role, restrictive policy in addition to tenant policy.
grant usage on schema auth to authenticated;
grant select on public.customer_invoices to authenticated;
grant select,update on public.businesses,public.profiles to authenticated;
grant insert on public.profiles to authenticated;
create policy fixture_invoice_own on public.customer_invoices for select to authenticated using(business_id=public.current_business_id());
set local role authenticated;
do $$ begin
 if exists(select 1 from public.customer_invoices) then raise exception 'disabled invoice read bypass'; end if;
 if has_function_privilege(current_user,'public.apply_subscription_payment(text,text,numeric,text)','EXECUTE') then raise exception 'client payment apply grant'; end if;
 begin
  update public.businesses set subscription_plan='Control Group' where id='00000000-0000-0000-0000-000000000001';
  raise exception 'direct plan upgrade bypass';
 exception when insufficient_privilege then null; end;
 begin
  update public.businesses set owner_id=gen_random_uuid() where id='00000000-0000-0000-0000-000000000001';
  raise exception 'ownership bypass';
 exception when insufficient_privilege then null; end;
 begin
  update public.profiles set business_id=gen_random_uuid() where id=auth.uid();
  raise exception 'membership bypass';
 exception when insufficient_privilege then null; end;
 begin
  insert into public.profiles values(gen_random_uuid(),'00000000-0000-0000-0000-000000000001','admin',true);
  raise exception 'admin provisioning bypass';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
