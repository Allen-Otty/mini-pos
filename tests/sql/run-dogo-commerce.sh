#!/usr/bin/env bash
# Disposable database only. Uses PG* variables.
set -euo pipefail
run() { psql -X -q -v ON_ERROR_STOP=1 -f "$1" >/dev/null; }
for f in tests/sql/marketplace-fixture.sql supabase/marketplace-phase1.sql tests/sql/marketplace-admin-role-matrix.sql supabase/marketplace-admin-operations.sql \
  supabase/marketplace-checkout.sql supabase/marketplace-reservations.sql supabase/dogo-storefronts.sql supabase/marketplace-issues.sql tests/sql/dogo-commerce.sql supabase/dogo-experiments.sql tests/sql/dogo-experiments.sql supabase/rollback/dogo-experiments.sql supabase/dogo-experiments.sql; do echo "== $f"; run "$f"; done
bash tests/sql/concurrent-reservation.sh
run supabase/marketplace-paystack.sql
run tests/sql/marketplace-paystack.sql
run supabase/marketplace-experience.sql
run supabase/dogo-revenue.sql
run tests/sql/marketplace-experience.sql
