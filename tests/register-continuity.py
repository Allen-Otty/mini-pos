"""Emit SQL for an empty disposable CI database with the three Supabase roles."""
from pathlib import Path
import subprocess,sys
read=lambda p:Path(p).read_text()
print(read('tests/sql/financial-fixture.sql').split('\n',1)[1])
for f in ['tests/sql/sales-fixture.sql','tests/sql/register-release-fixture.sql','supabase/migrations/20260929_branches_and_manager_role.sql','supabase/migrations/20261023_stock_transfers_serials_reorder.sql','supabase/migrations/20261213_authoritative_sales.sql','supabase/migrations/20261223_manual_sale_boundary.sql']:
    print(read(f))
print("begin;",read('supabase/migrations/20261215_product_price_history.sql'),"commit;",sep='\n')
print(read('supabase/migrations/20261222_offline_authorization.sql'))
for table in 'payment_ledger payment_requests payment_refunds payment_quotes payment_initiation_claims stock_movements product_lots etims_submissions kitchen_tickets'.split():
    print(f'create table if not exists public.{table}(id uuid);')
tests=read('tests/sql/register-release.sql')
print(tests.split('insert into public.branches')[0])
print("""
insert into public.profiles(id,business_id,role) select ('00000000-0000-0000-0000-00000000004'||i)::uuid,public.current_business_id(),'admin' from generate_series(1,4) i;
insert into public.shift_sessions(id,business_id,user_id,status,opening_float)
 select gen_random_uuid(),case when i>5 then '00000000-0000-0000-0000-000000000002'::uuid else public.current_business_id() end,
 ('00000000-0000-0000-0000-00000000004'||least(i,4))::uuid,'OPEN',i*20 from generate_series(1,7) i;
insert into public.stock_counts(business_id,name) select public.current_business_id(),'count '||i from generate_series(1,2)i;
insert into public.products(id,business_id,price,vat_rate,code,name,unit,stock)
 values('00000000-0000-0000-0000-000000000042',public.current_business_id(),100,0,'Carry','POS item','piece',10);
select set_config('test.cashier','00000000-0000-0000-0000-000000000041',false);
create temp table cached as select public.issue_offline_pricing(id) grant_data from public.shift_sessions where user_id=auth.uid();
""")
migration=subprocess.check_output([sys.executable,'scripts/register-continuity.py'],text=True)
check=read('tests/sql/register-continuity.sql')
print(migration.rsplit('commit;',1)[0],check,"""rollback;
do $$ begin
 assert to_regclass('public.register_tills') is null;
 assert to_regclass('register_reconciliation.manifest') is null;
 assert (select count(*) from public.shift_sessions)=7;
 assert (select count(*) from public.sales)=0;
end $$;""",migration,check,tests.split('-- Count a branch')[0],sep='\n')

# The minimal register fixture lacks the separate payment service. Load its actual
# cart and capture functions and the checkout_scope names used by the migration.
print(read('supabase/migrations/20261214_payment_quote.sql'))
print(read('supabase/migrations/20261216_atomic_payment_sale.sql').split('create function public.capture_payment_quote')[0].replace('create table public.payment_quotes', 'drop table public.payment_quotes; create table public.payment_quotes'))
print(read('supabase/migrations/20261218_quoted_claim_reconciliation.sql').split('create or replace function public.record_confirmed_payment_sale')[0])
print(read('supabase/migrations/20261224121000_checkout_scope.sql').split('alter function public.record_confirmed_payment_sale')[0])
pricing=read('supabase/amount-pricing.sql')
print(pricing.rsplit('commit;',1)[0], "rollback; do $$ begin assert to_regprocedure('public.measured_line_total(jsonb,jsonb,numeric,jsonb)') is null; end $$;")
print(pricing,read('tests/sql/amount-pricing.sql'))
