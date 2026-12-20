#!/usr/bin/env bash
# Run only against a fresh, disposable cluster with no application data.
set -euo pipefail
cd "$(dirname "$0")/../.."
sed -e '/^-- MIGRATION$/r supabase/migrations/20261220202921_dogo_identity.sql' \
    -e '/^-- REVIEW$/r supabase/migrations/20261220203423_dogo_application_review.sql' \
    -e '/^-- DRAFTS$/r supabase/migrations/20261220211130_dogo_application_drafts.sql' \
    tests/sql/dogo-id.sql | psql -X -1 -v ON_ERROR_STOP=1
