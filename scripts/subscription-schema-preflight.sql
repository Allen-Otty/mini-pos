-- Read-only post-migration check; staging clone only.
begin read only;
do $$
declare x record;
begin
 for x in select * from (values ('businesses','owner_id','uuid'),('businesses','subscription_renews_at','timestamp with time zone'),('businesses','feature_overrides','jsonb'),('profiles','business_id','uuid'),('plan_definitions','flags','jsonb'),('plan_definitions','price_monthly','numeric'),('subscription_payments','checkout_request_id','text'),('subscription_payments','provider_state','text'),('subscription_payments','amount_expected','numeric'),('subscription_claims','verified_amount','numeric'),('subscription_reconciliation_events','payment_id','uuid')) as t(tbl,col,typ) loop
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name=x.tbl and column_name=x.col and data_type=x.typ) then raise exception 'Schema parity failure: %.% expected %',x.tbl,x.col,x.typ;end if;
 end loop;
 if to_regprocedure('public.current_entitlements()') is null or to_regprocedure('public.reconcile_subscription_statement(uuid,text,numeric,text,text)') is null then raise exception 'Missing subscription RPC';end if;
 if has_function_privilege('authenticated','public.apply_subscription_payment(text,text,numeric,text)','EXECUTE') or has_function_privilege('service_role','public.apply_subscription_payment(text,text,numeric,text)','EXECUTE') then raise exception 'Unsafe legacy apply grant';end if;
 if (select count(*) from public.plan_definitions where plan in ('Free','Core','Control','Core Group','Control Group'))<>5 then raise exception 'Missing plans';end if;
 if exists(select 1 from public.plan_definitions where jsonb_typeof(flags) is distinct from 'object' or flags='{}') then raise exception 'Incomplete flags';end if;
end $$;
rollback;
