#!/usr/bin/env bash
# Two buyers race for the last unit; exactly one order may be created.
set -u
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
run -c "update public.products set stock=1 where id='00000000-0000-0000-0000-000000000301'; update public.marketplace_orders set stock_state='released' where stock_state='reserved';" || exit 1
( run -c "begin; set local role service_role; select id from public.t_order('1',1); select pg_sleep(1.5); commit;" >/dev/null 2>&1 ) & p1=$!
sleep 0.4
run -c "set role service_role; select id from public.t_order('2',1);" >/dev/null 2>&1; second=$?
wait $p1; first=$?
[ $first -eq 0 ] && [ $second -ne 0 ] || { echo "FAIL first=$first second=$second"; exit 1; }
echo "concurrent reservation: one winner"
