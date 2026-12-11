#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for i in $(seq 1 12); do
  psql -XAt -v ON_ERROR_STOP=1 -c "select public.claim_payment_initiation('00000000-0000-0000-0000-000000000001','concurrent-key-001','hash')->>'state'" > "$tmp/$i" &
done
wait
test "$(grep -hxc new "$tmp"/* | awk '{s+=$1}END{print s}')" = 1
test "$(grep -hxc pending "$tmp"/* | awk '{s+=$1}END{print s}')" = 11
test "$(psql -XAt -c "select public.claim_payment_initiation('00000000-0000-0000-0000-000000000001','concurrent-key-001','other')->>'state'")" = conflict
test "$(psql -XAt -c "select public.claim_payment_initiation('00000000-0000-0000-0000-000000000002','concurrent-key-001','hash')->>'state'")" = new
