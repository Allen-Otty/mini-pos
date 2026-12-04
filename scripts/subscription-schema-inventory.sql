-- READ ONLY: run against an authorized staging clone, never through a public API.
-- No business records, payment data, credentials, or function source bodies are queried.
begin read only;
select table_name,column_name,data_type,is_nullable
from information_schema.columns
where table_schema='public' and table_name in
('businesses','profiles','plan_definitions','subscription_claims','subscription_payments','sales','sale_items','products','branches','payment_requests','etims_settings','etims_invoice_submissions')
order by table_name,ordinal_position;
select c.relname as table_name,t.tgname, p.proname as handler,t.tgenabled
from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
join pg_proc p on p.oid=t.tgfoid
where n.nspname='public' and not t.tgisinternal and
(c.relname in ('businesses','profiles','subscription_claims','subscription_payments','sales','products','branches','payment_requests')
or t.tgname ilike '%subscription%' or t.tgname ilike '%entitlement%')
order by c.relname,t.tgname;
select schemaname,tablename,policyname,permissive,roles,cmd
from pg_policies where schemaname='public' order by tablename,policyname;
select p.proname,pg_get_function_identity_arguments(p.oid) as args,p.prosecdef,
has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname ~ '(subscription|plan|entitlement|payment|etims|stock|sale|profile|business|invoice)'
order by p.proname,args;
rollback;
