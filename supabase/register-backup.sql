-- Snapshot inside the cutover transaction. No credentials or client access.
create schema register_reconciliation;
revoke all on schema register_reconciliation from public, anon, authenticated, service_role;
create table register_reconciliation.manifest (
 source_name text primary key, records bigint not null, captured_at timestamptz default now()
);
do $backup$
declare rel text; n bigint; missing boolean;
begin
 foreach rel in array array['shift_sessions','sales','sale_items','offline_pricing_grants',
  'offline_sale_submissions','payment_ledger','payment_requests','payment_refunds',
  'payment_quotes','payment_initiation_claims','stock_movements','stock_transfers','stock_transfer_items',
  'branch_stock','product_lots','product_serials','etims_submissions','kitchen_tickets','audit_log',
  'products','stock_counts','stock_count_items'] loop
  execute format('create table register_reconciliation.%I as table public.%I',rel,rel);
  get diagnostics n=row_count;
  execute format('select exists(select to_jsonb(s) from public.%I s except all select to_jsonb(b) from register_reconciliation.%I b)',rel,rel) into missing;
  if missing then raise exception 'Backup verification failed for %',rel; end if;
  execute format('alter table register_reconciliation.%I enable row level security',rel);
  insert into register_reconciliation.manifest(source_name,records) values(rel,n);
 end loop;
end $backup$;
alter table register_reconciliation.manifest enable row level security;
revoke all on all tables in schema register_reconciliation from public,anon,authenticated,service_role;
