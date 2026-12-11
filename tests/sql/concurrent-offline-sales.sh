set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tenant=00000000-0000-0000-0000-000000000001
cashier=00000000-0000-0000-0000-000000000081
shift=00000000-0000-0000-0000-000000000082
product=00000000-0000-0000-0000-000000000083
sale=00000000-0000-0000-0000-000000000084
grant=$(psql -XqAt -v ON_ERROR_STOP=1 <<SQL
create or replace function auth.uid() returns uuid language sql as \$\$ select current_setting('test.cashier')::uuid \$\$;
create or replace function public.current_business_id() returns uuid language sql as \$\$ select current_setting('test.business')::uuid \$\$;
insert into public.profiles values('$cashier','$tenant','admin');
insert into public.shift_sessions(id,business_id,user_id,status) values('$shift','$tenant','$cashier','OPEN');
insert into public.products(id,business_id,price,vat_rate,code,stock) values('$product','$tenant',116,.16,'RACE',10);
set test.cashier='$cashier';
set test.business='$tenant';
select public.issue_offline_pricing('$shift')->>'id';
SQL
)
version=$(psql -XAt -v ON_ERROR_STOP=1 -c "select id from public.product_price_versions where product_id='$product'")
pids=()
for i in $(seq 1 8); do
  psql -XqAt -v ON_ERROR_STOP=1 > "$tmp/$i" <<SQL &
set test.cashier='$cashier';
set test.business='$tenant';
select public.sync_authorized_offline_sale('$grant','$sale','$shift',null,'cash',
  '[{"product_id":"$product","qty":2,"version":"$version"}]',232,200,32);
SQL
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
test "$(cat "$tmp"/* | sort -u | wc -l)" = 1
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "select count(*) from public.sales where offline_uuid='authorized:$sale'")" = 1
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "select stock from public.products where id='$product'")" = 8
