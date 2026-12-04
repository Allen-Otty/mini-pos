begin;
update public.plan_definitions set flags='{}';
\ir ../../supabase/migrations/20261009_plan_definitions_flags.sql
\ir ../../supabase/migrations/20261021_plan_feature_flags.sql
insert into auth.users values('00000000-0000-0000-0000-000000000021');
insert into public.businesses(id,owner_id) values('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000021');
insert into public.profiles values('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000031','admin',true);
select set_config('fixture.uid','00000000-0000-0000-0000-000000000021',true);
do $$
declare u uuid:='00000000-0000-0000-0000-000000000021'; b uuid:='00000000-0000-0000-0000-000000000031';
 p text; q jsonb; q2 jsonb; s jsonb; pid uuid; n int:=0; expected numeric; checkout text; receipt text; before_exp timestamptz;
begin
 s:=public.current_entitlements(); if s->>'plan'<>'Free' or s->'flags'->'cashSales'<>'true'::jsonb then raise exception 'Free regression'; end if;
 foreach p in array array['Core','Control','Core Group','Control Group'] loop
 n:=n+1; checkout:='test-checkout-'||n; receipt:='TESTRECEIPT'||n;
 select price_monthly into expected from public.plan_definitions where plan=p;
 q:=public.reserve_subscription_checkout(u,p,'monthly','254712345678','production'); pid:=(q->>'payment_id')::uuid;
 if (q->>'amount')::numeric<>expected or q->'reused'<>'false'::jsonb then raise exception 'Incorrect quote %',q; end if;
 q2:=public.reserve_subscription_checkout(u,p,'monthly','254712345678','production');
 if q2->>'payment_id'<>pid::text or q2->'reused'<>'true'::jsonb then raise exception 'Duplicate prompt'; end if;
 perform public.record_subscription_dispatch(pid,checkout,'merchant-'||n,false);
 if public.record_subscription_callback_hint(checkout,'wrong',0) then raise exception 'Merchant mismatch'; end if;
 if not public.record_subscription_callback_hint(checkout,'merchant-'||n,0) then raise exception 'Callback lost'; end if;
 perform public.record_subscription_query_hint(pid,checkout,0);
 if (select status from public.subscription_payments where id=pid)<>'pending' then raise exception 'Unverified activation'; end if;
 begin perform public.reconcile_subscription_statement(pid,receipt,expected,'statement fixture',checkout);raise exception 'Non-admin reconciliation';exception when insufficient_privilege then null;end;
 perform set_config('fixture.platform','yes',true);
 q2:=public.reconcile_subscription_statement(pid,receipt,expected,'statement fixture',checkout);
 if q2->>'status'<>'paid' then raise exception 'Payment not applied %',q2; end if;
 s:=public.current_entitlements();if s->>'plan'<>p or s->'allowed'<>'true'::jsonb then raise exception 'Plan not applied %',s; end if;
 select subscription_renews_at into before_exp from public.businesses where id=b;
 q2:=public.reconcile_subscription_statement(pid,receipt,expected,'statement fixture',checkout);
 if q2->'already'<>'true'::jsonb or (select subscription_renews_at from public.businesses where id=b)<>before_exp then raise exception 'Duplicate renewal';end if;
 perform set_config('fixture.platform','no',true);
 end loop;
 q:=public.reserve_subscription_checkout(u,'Core','monthly','254712345678','sandbox');pid:=(q->>'payment_id')::uuid;
 perform public.record_subscription_dispatch(pid,null,null,true);
 q2:=public.reserve_subscription_checkout(u,'Control','monthly','254712345678','sandbox');
 if q2->'same_selection'<>'false'::jsonb or q2->>'payment_id'<>pid::text then raise exception 'Conflicting checkout';end if;
 perform set_config('fixture.platform','yes',true);
 begin perform public.reconcile_subscription_statement(pid,'TESTSANDBOX',999,'statement fixture','sandbox-x');raise exception 'Sandbox activation';exception when raise_exception then if sqlerrm<>'Production payment required' then raise;end if;end;
 perform public.close_subscription_checkout(pid,'verified no funds fixture');
 if (select status from public.subscription_payments where id=pid)<>'failed' then raise exception 'Close failed';end if;
 if (select count(*) from public.subscription_reconciliation_events where action='statement_verified')<>4 then raise exception 'Audit replay';end if;
 -- A quote remains immutable across subsequent pricing edits; underpayment is retained.
 perform set_config('fixture.platform','no',true);
 q:=public.reserve_subscription_checkout(u,'Core','yearly','254712345678','production');pid:=(q->>'payment_id')::uuid;
 expected:=(q->>'amount')::numeric;
 update public.plan_definitions set price_yearly=price_yearly+1 where plan='Core';
 perform public.record_subscription_dispatch(pid,'underpaid-checkout','merchant-u',false);
 perform set_config('fixture.platform','yes',true);
 q2:=public.reconcile_subscription_statement(pid,'UNDERPAID001',expected-1,'statement underpayment','underpaid-checkout');
 if q2->>'status'<>'underpaid' or (select subscription_plan from public.businesses where id=b)<>'Control Group' then raise exception 'Underpayment activated plan';end if;
 q:=public.reserve_subscription_checkout(u,'Core','yearly','254712345678','production');pid:=(q->>'payment_id')::uuid;
 if (q->>'amount')::numeric<>expected+1 then raise exception 'Stale catalog quote';end if;
 perform public.record_subscription_dispatch(pid,'duplicate-checkout','merchant-d',false);
 begin
  q2:=public.reconcile_subscription_statement(pid,'testreceipt1',expected+1,'statement duplicate','duplicate-checkout');
  if q2->>'reason' is distinct from 'duplicate_receipt' then raise exception 'Duplicate receipt accepted';end if;
 exception when raise_exception then if sqlerrm<>'Duplicate subscription receipt' then raise;end if;end;
 if (select subscription_plan from public.businesses where id=b)<>'Control Group' then raise exception 'Duplicate changed plan';end if;
 if has_function_privilege('service_role','public.apply_subscription_payment(text,text,numeric,text)','execute') then raise exception 'Legacy apply bypass';end if;
 if has_function_privilege('authenticated','public.reserve_subscription_checkout(uuid,text,text,text,text)','execute') then raise exception 'Client reservation bypass';end if;
end $$;
rollback;
