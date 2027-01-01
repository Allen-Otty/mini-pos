#!/usr/bin/env bash
# Run against an EMPTY disposable database (PG* variables). Never point this at a real project.
set -euo pipefail
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
m=supabase/migrations
run -f tests/sql/financial-fixture.sql
for f in 20261209_payment_ledger_foundation 20261210_payment_initiation_claims 20261211_durable_payment_records 20261212_tenant_gateway_admin; do run -f $m/$f.sql; done
run -f tests/sql/sales-fixture.sql
for f in 20261213_authoritative_sales 20261214_payment_quote; do run -f $m/$f.sql; done
run -1 -f $m/20261215_product_price_history.sql
run -f $m/20261216_atomic_payment_sale.sql
for f in 20261217_snapshot_finalization 20261218_quoted_claim_reconciliation 20261219_strict_confirmation 20261220_recovery_refunds 20261221_historical_quote; do run -f $m/$f.sql; done
run -1 -f $m/20261222_offline_authorization.sql
run -1 -f $m/20261223_manual_sale_boundary.sql
run -c "alter table public.businesses add column active boolean not null default true"
run -1 -f $m/20261224121000_checkout_scope.sql
sed '/alter table public.businesses add column active/d' tests/sql/register-release-fixture.sql | run
for f in 20260929_branches_and_manager_role 20261023_stock_transfers_serials_reorder 20261227010000_register_locations 20261227020000_register_finance; do run -f $m/$f.sql; done
run -f $m/20270101000000_sell_by_amount.sql
run -f tests/sql/sell-by-amount.sql
echo "sell-by-amount SQL checks passed"
