set -euo pipefail
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
pids=()
for i in $(seq 1 8); do
 psql -XAt -v ON_ERROR_STOP=1 -c "select public.record_confirmed_payment_sale('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000040',null,'atomic-receipt',null,null)" > "$tmp/$i" &
 pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done
test "$(cat "$tmp"/* | sort -u | wc -l)" = 1
test "$(psql -XAt -c "select count(*) from public.sales where offline_uuid='payment:00000000-0000-0000-0000-000000000040'")" = 1
test "$(psql -XAt -c "select stock from public.products where code='A'")" = 7
