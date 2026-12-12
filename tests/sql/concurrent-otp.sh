set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tenant=00000000-0000-0000-0000-000000000001
challenge=00000000-0000-0000-0000-000000000111
psql -XqAt -v ON_ERROR_STOP=1 -c "select public.issue_internal_otp('$challenge','$tenant',repeat('f',64),'race-test',repeat('e',64))" > "$tmp/issued"
test -n "$(cat "$tmp/issued")"
pids=()
for i in $(seq 1 8); do
  psql -XqAt -v ON_ERROR_STOP=1 -c "select public.consume_internal_otp('$challenge','$tenant',repeat('f',64),'race-test',repeat('e',64))" > "$tmp/result-$i" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
awk '
  $0 == "t" { consumed++ }
  $0 == "f" { rejected++ }
  END { exit !(NR == 8 && consumed == 1 && rejected == 7) }
' "$tmp"/result-*
