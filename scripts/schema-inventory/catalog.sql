-- Phase 2A: catalog metadata only. Run only with explicit authorization.
-- No application table rows, credentials, customer records or writes.
-- Output is PRIVATE: definitions/defaults may contain embedded secrets.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '3s';

SELECT current_database() AS database_name, current_user AS inspection_role,
       current_setting('server_version') AS server_version,
       current_setting('transaction_read_only') AS read_only;

-- Relations, ownership, RLS and view options.
SELECT n.nspname AS schema_name,c.relname,c.relkind,
       pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity,c.relforcerowsecurity,c.reloptions,c.relacl
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')
ORDER BY 1,2;

-- Column types, defaults, generated/identity flags and nullability.
SELECT n.nspname AS schema_name,c.relname,a.attnum,a.attname,
       format_type(a.atttypid,a.atttypmod) AS data_type,a.attnotnull,
       a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid) AS default_expression,a.attacl
FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped
ORDER BY 1,2,3;

SELECT n.nspname AS schema_name,c.relname,k.conname,k.contype,k.convalidated,
       pg_get_constraintdef(k.oid,true) AS definition
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
ORDER BY 1,2,3;

SELECT n.nspname AS schema_name,t.relname AS table_name,i.relname AS index_name,
       x.indisunique,x.indisvalid,x.indisready,pg_get_indexdef(i.oid) AS definition
FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid
JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='public' ORDER BY 1,2,3;

SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies WHERE schemaname IN ('public','storage') ORDER BY 1,2,3;

SELECT n.nspname AS schema_name,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true) AS definition
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY 1,2,3;

-- All overloads and effective privileges, including inherited PUBLIC grants.
SELECT n.nspname AS schema_name,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS result_type,p.prokind,p.prosecdef,p.provolatile,p.proconfig,
       pg_get_userbyid(p.proowner) AS owner,p.proacl,
       CASE WHEN to_regrole('anon') IS NOT NULL THEN has_function_privilege('anon',p.oid,'EXECUTE') END AS anon_execute,
       CASE WHEN to_regrole('authenticated') IS NOT NULL THEN has_function_privilege('authenticated',p.oid,'EXECUTE') END AS authenticated_execute,
       CASE WHEN to_regrole('service_role') IS NOT NULL THEN has_function_privilege('service_role',p.oid,'EXECUTE') END AS service_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind IN ('f','p') ORDER BY 1,2,3;

SELECT n.nspname AS schema_name,c.relname,r.rolname,
       has_table_privilege(r.oid,c.oid,'SELECT') AS can_select,
       has_table_privilege(r.oid,c.oid,'INSERT') AS can_insert,
       has_table_privilege(r.oid,c.oid,'UPDATE') AS can_update,
       has_table_privilege(r.oid,c.oid,'DELETE') AS can_delete
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN pg_roles r
WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
AND r.rolname IN ('anon','authenticated','service_role')
ORDER BY 1,2,3;

SELECT schemaname,viewname,definition FROM pg_views WHERE schemaname='public' ORDER BY 1,2;
SELECT e.extname,e.extversion,n.nspname AS schema_name FROM pg_extension e
JOIN pg_namespace n ON n.oid=e.extnamespace ORDER BY 1;
SELECT n.nspname,t.typname,e.enumsortorder,e.enumlabel FROM pg_enum e
JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace
WHERE n.nspname='public' ORDER BY 1,2,3;

-- Presence check only; no application rows.
SELECT name,to_regclass('public.'||name) IS NOT NULL AS present
FROM unnest(ARRAY['businesses','profiles','products','customers','sales','sale_items',
'payment_requests','mpesa_settings','subscription_payments','shift_sessions','stock_movements',
'branch_stock','product_lots','product_serials','customer_invoices','customer_invoice_payments',
'etims_submissions','audit_log']) AS t(name) ORDER BY name;

ROLLBACK;
