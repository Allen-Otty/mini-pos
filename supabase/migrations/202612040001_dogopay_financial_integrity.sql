-- Staging candidate only. Requires both subscription entitlement migrations.
begin;
alter table public.sale_items add column if not exists unit_cost_at_sale numeric;
alter table public.sales add column if not exists finance_checkout_id uuid;
alter table public.sales drop constraint if exists sales_payment_method_check;
alter table public.sales add constraint sales_payment_method_check check(payment_method in ('cash','mpesa','kcb','paystack','airtel','pochi','till','paybill','pesapal','card','credit')) not valid;

create table public.finance_payment_destinations(
 business_id uuid not null references public.businesses(id),
 method text not null check(method in ('pochi','till','paybill')),
 destination text not null, account_reference text,
 enabled boolean not null default true, updated_by uuid not null, updated_at timestamptz not null default now(),
 primary key(business_id,method)
);
create table public.finance_checkouts(
 id uuid primary key, business_id uuid not null references public.businesses(id),
 initiated_by uuid not null, method text not null check(method in ('cash','pochi','till','paybill','paystack','pesapal')),
 state text not null default 'pending' check(state in ('pending','claimed','dispatching','provider_pending','review','verified','sandbox_verified','settled','cancelled')),
 destination text, account_reference text, ticket_id uuid, table_id uuid references public.tables(id), customer_id uuid, shift_id uuid,
 items jsonb not null, subtotal numeric(18,2) not null, vat numeric(18,2) not null,
 amount numeric(18,2) not null check(amount>0), currency text not null default 'KES' check(currency='KES'),
 receipt_scope text, receipt text, received_amount numeric(18,2), verification_kind text,
 verified_by uuid, verified_at timestamptz, evidence_reference text,
 provider_binding text, provider_tracking text, provider_environment text check(provider_environment in ('sandbox','production')),
 checkout_url text, sale_id uuid unique references public.sales(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(receipt_scope,receipt)
);
alter table public.sales add constraint sales_finance_checkout_fk foreign key(finance_checkout_id) references public.finance_checkouts(id);
create unique index sales_finance_checkout_unique on public.sales(finance_checkout_id) where finance_checkout_id is not null;
create unique index finance_open_cashier_unique on public.finance_checkouts(business_id,initiated_by) where state not in ('settled','cancelled','sandbox_verified');
create unique index finance_open_table_unique on public.finance_checkouts(business_id,table_id) where table_id is not null and state not in ('settled','cancelled','sandbox_verified');
create unique index finance_open_ticket_unique on public.finance_checkouts(business_id,ticket_id) where ticket_id is not null and state not in ('cancelled','sandbox_verified');
create unique index finance_provider_tracking_unique on public.finance_checkouts(method,provider_binding,provider_tracking) where provider_tracking is not null;
create table public.finance_checkout_events(
 id bigint generated always as identity primary key, checkout_id uuid not null references public.finance_checkouts(id),
 business_id uuid not null, actor_id uuid, event_type text not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create index finance_checkouts_tenant on public.finance_checkouts(business_id,created_at desc);
create index finance_events_tenant on public.finance_checkout_events(business_id,checkout_id);
alter table public.finance_payment_destinations enable row level security;
alter table public.finance_checkouts enable row level security;
alter table public.finance_checkout_events enable row level security;
revoke all on public.finance_payment_destinations,public.finance_checkouts,public.finance_checkout_events from public,anon,authenticated;
grant select on public.finance_payment_destinations,public.finance_checkouts,public.finance_checkout_events to authenticated;
grant select on public.finance_checkouts to service_role;
create policy finance_destination_read on public.finance_payment_destinations for select to authenticated using(exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.business_id=finance_payment_destinations.business_id));
create policy finance_checkout_read on public.finance_checkouts for select to authenticated using(exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.business_id=finance_checkouts.business_id and (p.id=finance_checkouts.initiated_by or p.role='admin')));
create policy finance_event_read on public.finance_checkout_events for select to authenticated using(exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.business_id=finance_checkout_events.business_id and p.role='admin'));

create function public.finance_event(p_id uuid,p_event text,p_details jsonb default '{}') returns void language sql security definer set search_path=pg_catalog,public as $$
 insert into public.finance_checkout_events(checkout_id,business_id,actor_id,event_type,details)
 select id,business_id,auth.uid(),p_event,p_details from public.finance_checkouts where id=p_id
$$;
revoke all on function public.finance_event(uuid,text,jsonb) from public,anon,authenticated,service_role;

create function public.set_finance_destination(p_method text,p_destination text,p_account text default null,p_enabled boolean default true)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid:=public.current_business_id(); n text:=regexp_replace(coalesce(p_destination,''),'[ +()-]','','g'); a text:=nullif(btrim(p_account),'');
begin
 if auth.uid() is null or public.is_current_business_owner(b) is distinct from true then raise exception 'Business owner required' using errcode='42501';end if;
 perform public.assert_business_entitlement(b,'mpesaStk');
 if p_method='pochi' then
  if n ~ '^0[17][0-9]{8}$' then n:='254'||substr(n,2);end if;
  if n !~ '^254[17][0-9]{8}$' then raise exception 'Invalid Pochi phone';end if;
 elsif p_method in ('till','paybill') then
  if n !~ '^[0-9]{5,10}$' then raise exception 'Invalid business number';end if;
 else raise exception 'Unknown destination type';end if;
 if a is not null and (p_method<>'paybill' or length(a)>30 or a !~ '^[A-Za-z0-9_-]+$') then raise exception 'Invalid Paybill account';end if;
 insert into public.finance_payment_destinations(business_id,method,destination,account_reference,enabled,updated_by)
 values(b,p_method,n,a,coalesce(p_enabled,false),auth.uid()) on conflict(business_id,method) do update set destination=excluded.destination,account_reference=excluded.account_reference,enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=now();
 insert into public.audit_log(business_id,actor_id,actor_role,action,target_table,target_id,details)
 values(b,auth.uid(),'admin','finance.destination_changed','finance_payment_destinations',p_method,jsonb_build_object('method',p_method,'enabled',p_enabled));
 return jsonb_build_object('method',p_method,'destination',n,'account_reference',a,'enabled',p_enabled);
end $$;
revoke all on function public.set_finance_destination(text,text,text,boolean) from public,anon;
grant execute on function public.set_finance_destination(text,text,text,boolean) to authenticated;

-- Same bounded optimal bundle algorithm as the frontend; reject pathological carts.
create function public.finance_bundle_total(p_qty integer,p_price numeric,p_breaks jsonb) returns numeric language plpgsql immutable set search_path=pg_catalog,public as $$
declare dp numeric[]:=array[0::numeric]; i int; r record; best numeric;
begin
 if p_qty<1 or p_qty>2000 or p_price is null or p_price::text in ('NaN','Infinity','-Infinity') or p_price<0 or p_price>100000000 then raise exception 'Invalid quantity or price';end if;
 if p_breaks is null or jsonb_typeof(p_breaks)<>'array' or jsonb_array_length(p_breaks)=0 then return round(p_qty*p_price,2);end if;
 if jsonb_array_length(p_breaks)>50 then raise exception 'Too many price tiers';end if;
 for i in 1..p_qty loop
  best:=dp[i]+p_price;
  for r in select floor((x->>'qty')::numeric)::int q,(x->>'price')::numeric p from jsonb_array_elements(p_breaks) x loop
   if r.q>=2 and r.q<=i and r.p>=0 and r.p::text not in ('NaN','Infinity','-Infinity') and r.p<r.q*p_price then best:=least(best,dp[i-r.q+1]+r.p);end if;
  end loop;
  dp:=array_append(dp,best);
 end loop;
 return round(dp[p_qty+1],2);
end $$;
revoke all on function public.finance_bundle_total(integer,numeric,jsonb) from public,anon,authenticated;

-- Track quantities and the actual acquisition cost of each eligible lot.
-- Check twice (quote and settlement); no inventory is reserved by a quote.
create function public.finance_lot_unit_cost(p_business uuid,p_product uuid,p_qty numeric)
returns numeric language plpgsql security definer set search_path=pg_catalog,public as $$
declare remaining numeric:=p_qty; take numeric; cost_total numeric:=0; missing_cost boolean:=false; r record;
begin
 if p_qty is null or p_qty::text in ('NaN','Infinity','-Infinity') or p_qty<=0 then raise exception 'Invalid lot quantity';end if;
 for r in select id,qty_remaining,unit_cost from public.product_lots
  where business_id=p_business and product_id=p_product and qty_remaining>0 and (expiry_date is null or expiry_date >= (now() at time zone 'Africa/Nairobi')::date)
  order by expiry_date nulls last,received_at,id for update loop
  exit when remaining<=0;
  take:=least(remaining,r.qty_remaining);remaining:=remaining-take;
  if r.unit_cost is null or r.unit_cost::text in ('NaN','Infinity','-Infinity') or r.unit_cost<0 then missing_cost:=true;else cost_total:=cost_total+take*r.unit_cost;end if;
 end loop;
 if remaining>0 then raise exception 'Insufficient unexpired batch stock';end if;
 if missing_cost then return null;end if;
 return cost_total/p_qty;
end $$;
revoke all on function public.finance_lot_unit_cost(uuid,uuid,numeric) from public,anon,authenticated;

create function public.finance_validate_serials(p_business uuid,p_product uuid,p_qty numeric,p_serials jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v text; n integer;
begin
 if jsonb_typeof(p_serials) is distinct from 'array' or jsonb_array_length(p_serials)<>p_qty then raise exception 'Choose one serial number for each unit';end if;
 if exists(select 1 from jsonb_array_elements(p_serials) as element(value) where jsonb_typeof(element.value)<>'string') then raise exception 'Invalid serial';end if;
 select count(distinct value) into n from jsonb_array_elements_text(p_serials);
 if n<>p_qty then raise exception 'Duplicate serial selection';end if;
 for v in select value from jsonb_array_elements_text(p_serials) order by value loop
  perform 1 from public.product_serials s where s.business_id=p_business and s.product_id=p_product and s.serial_no=v and s.status='in_stock' and s.lot_id is null for update;
  if not found then raise exception 'Serial unavailable or requires lot-specific workflow';end if;
 end loop;
end $$;
revoke all on function public.finance_validate_serials(uuid,uuid,numeric,jsonb) from public,anon,authenticated;

create function public.create_finance_checkout(p_id uuid,p_method text,p_items jsonb,p_customer uuid,p_shift uuid,p_ticket uuid,p_expected numeric,p_table uuid default null)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid:=public.current_business_id(); e jsonb; c public.finance_checkouts; d public.finance_payment_destinations; t public.kitchen_tickets; floor_table public.tables;
 p public.products; x record; h public.businesses; local_t time; opens time; closes time; input jsonb:=p_items; lines jsonb:='[]'; v_total numeric:=0; v_vat numeric:=0; lt numeric; lv numeric; n int; serials jsonb;
begin
 if auth.uid() is null or b is null or p_id is null then raise exception 'Authentication required' using errcode='42501';end if;
 e:=public.assert_business_entitlement(b,'cashSales');
 select * into h from public.businesses where id=b;
 if h.owner_id is distinct from auth.uid() and coalesce(h.hours_enabled,false) then
  local_t:=(now() at time zone 'Africa/Nairobi')::time;
  opens:=h.opening_time::time; closes:=h.closing_time::time;
  if opens is null or closes is null or not (case when opens<closes then local_t>=opens and local_t<closes when opens>closes then local_t>=opens or local_t<closes else true end) then raise exception 'Sales are closed';end if;
 end if;
 if p_method is null or p_method not in ('cash','pochi','till','paybill','paystack','pesapal') then raise exception 'Unsupported checkout method';end if;
 if p_method<>'cash' then perform public.assert_business_entitlement(b,'mpesaStk');end if;
 select * into c from public.finance_checkouts where id=p_id;
 if found then
  if c.business_id<>b or c.initiated_by<>auth.uid() or c.method<>p_method or c.ticket_id is distinct from p_ticket or c.table_id is distinct from p_table or c.customer_id is distinct from p_customer or c.shift_id is distinct from p_shift or c.amount is distinct from p_expected then raise exception 'Checkout identity mismatch' using errcode='42501';end if;
  return c;
 end if;
 if exists(select 1 from public.finance_checkouts where business_id=b and initiated_by=auth.uid() and state not in ('settled','cancelled','sandbox_verified')) then raise exception 'Recover the existing checkout before starting another';end if;
 if p_ticket is not null and p_table is not null then raise exception 'Choose one restaurant order source';end if;
 if p_table is not null then
  perform public.assert_business_entitlement(b,'restaurantKitchen');
  select * into floor_table from public.tables where id=p_table and business_id=b for update;
  if not found or floor_table.status<>'occupied' then raise exception 'Table not available';end if;
  if exists(select 1 from public.finance_checkouts where business_id=b and table_id=p_table and state not in ('settled','cancelled','sandbox_verified')) then raise exception 'Table already has an open checkout';end if;
  -- Legacy floor orders identify items by code. Resolve codes against this tenant, never trust prices.
  select jsonb_agg(jsonb_build_object('product_id',catalogue.id,'qty',v->'qty')) into input
  from jsonb_array_elements(floor_table.current_order) v left join public.products catalogue on catalogue.business_id=b and catalogue.code=v->>'code';
 end if;
 if p_ticket is not null then
  perform public.assert_business_entitlement(b,'restaurantKitchen');
  select * into t from public.kitchen_tickets where id=p_ticket and business_id=b for update;
  if not found or t.paid or t.status='cancelled' then raise exception 'Ticket not available';end if;
  if exists(select 1 from public.finance_checkouts where business_id=b and ticket_id=p_ticket and state not in ('cancelled','sandbox_verified')) then raise exception 'Ticket has an existing checkout; recover it instead';end if;
  input:=t.items;
 end if;
 if p_customer is not null and not exists(select 1 from public.customers where id=p_customer and business_id=b) then raise exception 'Invalid customer';end if;
 if e->'flags'->'shifts'='true'::jsonb and p_shift is null then raise exception 'Open shift required';end if;
 if p_shift is not null and not exists(select 1 from public.shift_sessions where id=p_shift and business_id=b and user_id=auth.uid() and upper(status)='OPEN') then raise exception 'Invalid shift';end if;
 if input is null or jsonb_typeof(input)<>'array' or jsonb_array_length(input) not between 1 and 100 then raise exception 'Invalid cart';end if;
 if exists(select 1 from jsonb_array_elements(input) v where coalesce(v->>'qty','') !~ '^[1-9][0-9]{0,3}$' or coalesce(v->>'product_id',v->>'id','')='') then raise exception 'Positive whole quantities and catalogue products required';end if;
 for x in select coalesce(v->>'product_id',v->>'id')::uuid id,sum((v->>'qty')::integer)::integer qty,jsonb_agg(v) source_lines from jsonb_array_elements(input) v group by 1 order by 1 loop
  select * into p from public.products where id=x.id and business_id=b for update;
  if not found or coalesce(p.archived,false) or p.stock is null or p.stock<x.qty then raise exception 'Product unavailable or insufficient stock';end if;
  if coalesce(p.track_serials,false) and coalesce(p.track_lots,false) then raise exception 'Combined serial and batch tracking requires lot-specific selection';end if;
  serials:='[]'::jsonb;
  if p.track_lots then perform public.finance_lot_unit_cost(b,p.id,x.qty);end if;
  if p.track_serials then
   if p_ticket is not null or p_table is not null or jsonb_array_length(x.source_lines)<>1 then raise exception 'Serial selection must be made on the retail POS';end if;
   serials:=x.source_lines->0->'serials';
   perform public.finance_validate_serials(b,p.id,x.qty,serials);
  end if;
  if p.vat_rate is null or p.vat_rate::text in ('NaN','Infinity','-Infinity') or p.vat_rate<0 or p.vat_rate>1 then raise exception 'Invalid tax configuration';end if;
  n:=x.qty;
  lt:=public.finance_bundle_total(n,p.price,case when p_ticket is null and p_table is null then p.price_breaks else null end);
  lv:=round(lt-lt/(1+p.vat_rate),2);
  v_total:=v_total+lt;v_vat:=v_vat+lv;
  lines:=lines||jsonb_build_array(jsonb_build_object('product_id',p.id,'code',p.code,'name',p.name,'qty',n,'price',round(lt/n,4),'vat_rate',p.vat_rate,'line_total',lt,'unit',coalesce(p.unit,'piece'),'serials',serials));
 end loop;
 if p_expected is null or p_expected::text in ('NaN','Infinity','-Infinity') or p_expected<>v_total or v_total<=0 or v_total>100000000 then raise exception 'Cart price changed or total invalid; refresh before payment';end if;
 if p_method in ('pochi','till','paybill') then
  select * into d from public.finance_payment_destinations where business_id=b and method=p_method and enabled;
  if not found then raise exception 'Payment destination is not configured';end if;
 end if;
 insert into public.finance_checkouts(id,business_id,initiated_by,method,state,destination,account_reference,ticket_id,table_id,customer_id,shift_id,items,subtotal,vat,amount)
 values(p_id,b,auth.uid(),p_method,case when p_method='cash' then 'verified' else 'pending' end,d.destination,case when p_method='paybill' then coalesce(d.account_reference,'DG'||upper(substr(replace(p_id::text,'-',''),1,12))) end,p_ticket,p_table,p_customer,p_shift,lines,v_total-v_vat,v_vat,v_total)
 returning * into c;
 perform public.finance_event(c.id,'checkout_created');
 return c;
end $$;
revoke all on function public.create_finance_checkout(uuid,text,jsonb,uuid,uuid,uuid,numeric,uuid) from public,anon;
grant execute on function public.create_finance_checkout(uuid,text,jsonb,uuid,uuid,uuid,numeric,uuid) to authenticated;

-- References are globally reserved in the new ledger. Historical sale references
-- are checked before accepting them; a text code is NOT proof of payment.
create function public.claim_finance_payment(p_id uuid,p_receipt text)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts; b uuid:=public.current_business_id(); r text:=upper(btrim(p_receipt));
begin
 if auth.uid() is null or b is null then raise exception 'Authentication required' using errcode='42501';end if;
 perform public.assert_business_entitlement(b,'mpesaStk');
 select * into c from public.finance_checkouts where id=p_id and business_id=b for update;
 if not found or c.initiated_by is distinct from auth.uid() or c.method not in ('pochi','till','paybill') then raise exception 'Checkout unavailable' using errcode='42501';end if;
 if r is null or r !~ '^[A-Z0-9]{10}$' then raise exception 'Invalid M-Pesa receipt';end if;
 if c.state='claimed' and c.receipt=r then return c;end if;
 if c.state<>'pending' then raise exception 'Checkout not claimable';end if;
 perform pg_advisory_xact_lock(hashtextextended('subscription-receipt:'||r,0));
 if exists(select 1 from public.sales where upper(btrim(mpesa_receipt_no))=r) or exists(select 1 from public.subscription_payments where upper(btrim(mpesa_receipt))=r) or exists(select 1 from public.subscription_claims where upper(btrim(mpesa_code))=r) then raise exception 'Receipt already recorded';end if;
 update public.finance_checkouts set state='claimed',receipt_scope='mpesa',receipt=r,updated_at=now() where id=p_id returning * into c;
 perform public.finance_event(p_id,'receipt_claimed');
 return c;
end $$;
revoke all on function public.claim_finance_payment(uuid,text) from public,anon;
grant execute on function public.claim_finance_payment(uuid,text) to authenticated;

create function public.review_finance_payment(p_id uuid,p_amount numeric,p_evidence text,p_confirm boolean)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid:=public.current_business_id(); c public.finance_checkouts;
begin
 if auth.uid() is null or public.is_current_business_owner(b) is distinct from true then raise exception 'Business owner required' using errcode='42501';end if;
 perform public.assert_business_entitlement(b,'mpesaStk');
 select * into c from public.finance_checkouts where id=p_id and business_id=b for update;
 if not found or c.method not in ('pochi','till','paybill') or c.state not in ('claimed','review') then raise exception 'Payment not reviewable';end if;
 if length(btrim(coalesce(p_evidence,''))) not between 8 and 500 or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<0 or p_amount>100000000 or round(p_amount,2)<>p_amount then raise exception 'Verified account evidence and actual amount required';end if;
 update public.finance_checkouts set received_amount=p_amount,evidence_reference=btrim(p_evidence),verified_by=auth.uid(),
  state=case when p_confirm is true and p_amount=amount then 'verified' else 'review' end,
  verification_kind=case when p_confirm is true and p_amount=amount then 'merchant_statement' else null end,
  verified_at=case when p_confirm is true and p_amount=amount then now() else null end,updated_at=now()
 where id=p_id returning * into c;
 perform public.finance_event(p_id,'merchant_review',jsonb_build_object('amount',p_amount,'state',c.state));
 return c;
end $$;
revoke all on function public.review_finance_payment(uuid,numeric,text,boolean) from public,anon;
grant execute on function public.review_finance_payment(uuid,numeric,text,boolean) to authenticated;

-- These RPCs are callable exclusively by trusted provider server code after
-- authentication. The browser never decides routing, status, amount or environment.
create function public.reserve_finance_provider(p_id uuid,p_user uuid,p_binding text,p_env text)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts;
begin
 select * into c from public.finance_checkouts where id=p_id for update;
 if not found or p_user is null or c.initiated_by<>p_user or c.method not in ('paystack','pesapal') or not exists(select 1 from public.profiles where id=p_user and active and business_id=c.business_id) then raise exception 'Checkout unavailable' using errcode='42501';end if;
 if p_env is distinct from 'sandbox' or nullif(btrim(p_binding),'') is null then raise exception 'Provider binding required';end if;
 if c.state<>'pending' then raise exception 'Checkout already dispatched; reconcile rather than retry';end if;
 if (public.resolve_business_entitlements(c.business_id)->'flags'->'mpesaStk') is distinct from 'true'::jsonb then raise exception 'Digital checkout not entitled';end if;
 update public.finance_checkouts set state='dispatching',provider_binding=p_binding,provider_environment=p_env,updated_at=now() where id=p_id returning * into c;
 perform public.finance_event(p_id,'provider_reserved');
 return c;
end $$;
revoke all on function public.reserve_finance_provider(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.reserve_finance_provider(uuid,uuid,text,text) to service_role;

create function public.record_finance_provider_dispatch(p_id uuid,p_binding text,p_tracking text,p_url text)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts;
begin
 if nullif(btrim(p_tracking),'') is null or p_url is null or length(p_url)>2048 then raise exception 'Invalid provider response';end if;
 update public.finance_checkouts set state='provider_pending',provider_tracking=p_tracking,checkout_url=p_url,updated_at=now()
 where id=p_id and state='dispatching' and provider_binding=p_binding returning * into c;
 if not found then raise exception 'Unknown dispatch';end if;
 perform public.finance_event(p_id,'provider_dispatched');
 return c;
end $$;
revoke all on function public.record_finance_provider_dispatch(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.record_finance_provider_dispatch(uuid,text,text,text) to service_role;

create function public.record_finance_provider_verification(p_id uuid,p_binding text,p_tracking text,p_receipt text,p_amount numeric,p_currency text)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts; r text:=btrim(p_receipt);
begin
 select * into c from public.finance_checkouts where id=p_id for update;
 if not found or c.method not in ('paystack','pesapal') or c.provider_binding is distinct from p_binding or c.provider_tracking is distinct from p_tracking or c.provider_tracking is null then raise exception 'Provider identity mismatch';end if;
 if p_currency is distinct from 'KES' or r is null or length(r) not between 4 and 150 or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or p_amount>100000000 or round(p_amount,2)<>p_amount then raise exception 'Invalid verified payment evidence';end if;
 if c.state in ('verified','sandbox_verified','settled') then
  if c.receipt=r and c.received_amount=p_amount then return c;end if;
  raise exception 'Confirmed payment evidence cannot change';
 end if;
 if c.state not in ('provider_pending','review') then raise exception 'Payment not verifiable';end if;
 update public.finance_checkouts set receipt_scope=method,receipt=r,received_amount=p_amount,
  state=case when p_amount<>amount then 'review' when provider_environment='sandbox' then 'sandbox_verified' else 'verified' end,
  verification_kind=case when p_amount=amount then 'provider_api' end,verified_at=case when p_amount=amount then now() end,updated_at=now()
 where id=p_id returning * into c;
 perform public.finance_event(p_id,'provider_verification',jsonb_build_object('amount',p_amount,'state',c.state));
 return c;
end $$;
revoke all on function public.record_finance_provider_verification(uuid,text,text,text,numeric,text) from public,anon,authenticated;
grant execute on function public.record_finance_provider_verification(uuid,text,text,text,numeric,text) to service_role;

-- One atomic transaction: sale, immutable cost snapshot, stock and ticket.
-- Verified money remains recoverable if stock or entitlement changes before finalization.
create function public.finalize_finance_checkout(p_id uuid)
returns public.finance_checkouts language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid:=public.current_business_id(); c public.finance_checkouts; p public.products; x jsonb; sid uuid; t public.kitchen_tickets; floor_table public.tables; e jsonb;
begin
 if auth.uid() is null or b is null then raise exception 'Authentication required' using errcode='42501';end if;
 e:=public.assert_business_entitlement(b,'cashSales');
 select * into c from public.finance_checkouts where id=p_id and business_id=b for update;
 if not found or (c.initiated_by is distinct from auth.uid() and public.is_current_business_owner(b) is distinct from true) then raise exception 'Checkout unavailable' using errcode='42501';end if;
 if c.state='settled' then return c;end if;
 if c.method<>'cash' then perform public.assert_business_entitlement(b,'mpesaStk');end if;
 if c.state<>'verified' or (c.method<>'cash' and (c.received_amount is distinct from c.amount or c.receipt is null or c.verified_at is null)) or c.provider_environment='sandbox' then raise exception 'Payment is not verified';end if;
 if c.shift_id is not null and not exists(select 1 from public.shift_sessions where id=c.shift_id and business_id=b and user_id=c.initiated_by and upper(status)='OPEN') then raise exception 'Original shift is closed; payment retained for support';end if;
 if c.table_id is not null then
  perform public.assert_business_entitlement(b,'restaurantKitchen');
  select * into floor_table from public.tables where id=c.table_id and business_id=b for update;
  if not found or floor_table.status<>'occupied' then raise exception 'Table order unavailable';end if;
 end if;
 if c.ticket_id is not null then
  perform public.assert_business_entitlement(b,'restaurantKitchen');
  select * into t from public.kitchen_tickets where id=c.ticket_id and business_id=b for update;
  if not found or t.paid or t.status='cancelled' then raise exception 'Ticket already settled or cancelled';end if;
 end if;
 if c.method in ('pochi','till','paybill') then
  perform pg_advisory_xact_lock(hashtextextended('subscription-receipt:'||c.receipt,0));
  if exists(select 1 from public.sales where upper(btrim(mpesa_receipt_no))=c.receipt) then raise exception 'Receipt already used';end if;
 end if;
 -- The tenant is locked by assert_business_entitlement; acquire catalogue locks deterministically.
 for x in select value from jsonb_array_elements(c.items) order by value->>'product_id' loop
  select * into p from public.products where id=(x->>'product_id')::uuid and business_id=b for update;
  if not found or coalesce(p.archived,false) or p.stock is null or p.stock<(x->>'qty')::numeric then raise exception 'Stock changed; payment retained for review';end if;
  if p.track_serials and p.track_lots then raise exception 'Combined tracking requires review';end if;
  if p.track_lots then perform public.finance_lot_unit_cost(b,p.id,(x->>'qty')::numeric);end if;
  if p.track_serials then perform public.finance_validate_serials(b,p.id,(x->>'qty')::numeric,x->'serials');
  elsif jsonb_array_length(coalesce(x->'serials','[]'::jsonb))>0 then raise exception 'Serial tracking changed after quote';end if;
 end loop;
 insert into public.sales(business_id,cashier_id,customer_id,receipt_no,subtotal_excl_vat,vat_total,total,offline_uuid,payment_method,shift_id,mpesa_receipt_no,finance_checkout_id,table_id)
 values(b,c.initiated_by,c.customer_id,'DG-'||upper(replace(c.id::text,'-','')),c.subtotal,c.vat,c.amount,c.id::text,c.method,c.shift_id,c.receipt,c.id,c.table_id)
 returning id into sid;
 for x in select value from jsonb_array_elements(c.items) order by value->>'product_id' loop
  select * into p from public.products where id=(x->>'product_id')::uuid and business_id=b;
  insert into public.sale_items(sale_id,product_id,code,name,qty,price,vat_rate,line_total,unit,unit_cost_at_sale)
  values(sid,p.id,x->>'code',x->>'name',(x->>'qty')::numeric,(x->>'price')::numeric,(x->>'vat_rate')::numeric,(x->>'line_total')::numeric,x->>'unit',p.cost);
  if p.track_serials then
   update public.product_serials set status='sold',sale_id=sid where business_id=b and product_id=p.id and status='in_stock' and serial_no in (select jsonb_array_elements_text(x->'serials'));
   if not found then raise exception 'Serial settlement failed';end if;
  end if;
  update public.products set stock=stock-(x->>'qty')::numeric where id=p.id;
 end loop;
 if c.ticket_id is not null then update public.kitchen_tickets set paid=true,sale_id=sid where id=c.ticket_id;end if;
 if c.table_id is not null then update public.tables set current_order='[]',status='free' where id=c.table_id;end if;
 update public.finance_checkouts set state='settled',sale_id=sid,updated_at=now() where id=p_id returning * into c;
 perform public.finance_event(p_id,'sale_settled',jsonb_build_object('sale_id',sid));
 return c;
end $$;
revoke all on function public.finalize_finance_checkout(uuid) from public,anon;
grant execute on function public.finalize_finance_checkout(uuid) to authenticated;

-- Cancel only an untouched direct checkout or an undispatched provider order.
-- Cash checkout can be cancelled before settlement; receipt claims/uncertain
-- dispatches remain in the ledger until an authorized resolution workflow.
create function public.cancel_finance_checkout(p_id uuid) returns public.finance_checkouts
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts; b uuid:=public.current_business_id();
begin
 if auth.uid() is null or b is null then raise exception 'Authentication required' using errcode='42501';end if;
 perform public.assert_business_entitlement(b,null);
 select * into c from public.finance_checkouts where id=p_id and business_id=b for update;
 if not found or auth.uid() is null or (c.initiated_by is distinct from auth.uid() and public.is_current_business_owner(b) is distinct from true) then raise exception 'Checkout unavailable' using errcode='42501';end if;
 if not (c.state='pending' or (c.method='cash' and c.state='verified')) then raise exception 'Payment may already exist; reconcile before closing';end if;
 update public.finance_checkouts set state='cancelled',updated_at=now() where id=p_id returning * into c;
 perform public.finance_event(p_id,'checkout_cancelled');return c;
end $$;
revoke all on function public.cancel_finance_checkout(uuid) from public,anon;
grant execute on function public.cancel_finance_checkout(uuid) to authenticated;

-- Capture cost for legacy sales too; do not retroactively guess historical costs.
create function public.capture_sale_unit_cost() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if tg_op='INSERT' then
  select case when p.track_lots then public.finance_lot_unit_cost(s.business_id,p.id,new.qty) else p.cost end into new.unit_cost_at_sale
 from public.products p join public.sales s on s.business_id=p.business_id where p.id=new.product_id and s.id=new.sale_id;
 elsif new.unit_cost_at_sale is distinct from old.unit_cost_at_sale then raise exception 'Historical cost is immutable';end if;
 return new;
end $$;
revoke all on function public.capture_sale_unit_cost() from public,anon,authenticated;
create trigger finance_capture_cost before insert or update on public.sale_items for each row execute function public.capture_sale_unit_cost();
-- A legacy payment path cannot book one of the new managed/direct methods without
-- the verified ledger. Existing Daraja/KCB/Airtel routes are a separate cutover task.
create function public.guard_finance_sale() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts;
begin
 if tg_op='DELETE' then
  if old.finance_checkout_id is not null then raise exception 'Posted finance sale cannot be deleted';end if;
  return old;
 end if;
 if tg_op='UPDATE' and old.finance_checkout_id is not null and (new.finance_checkout_id is distinct from old.finance_checkout_id or new.business_id is distinct from old.business_id or new.total is distinct from old.total or new.vat_total is distinct from old.vat_total or new.subtotal_excl_vat is distinct from old.subtotal_excl_vat or new.mpesa_receipt_no is distinct from old.mpesa_receipt_no or new.payment_method is distinct from old.payment_method) then raise exception 'Posted finance sale is immutable';end if;
 if tg_op='INSERT' and new.payment_method is distinct from 'cash' and new.finance_checkout_id is null then raise exception 'Verified finance checkout required';end if;
 if tg_op='INSERT' and new.finance_checkout_id is not null then
  select * into c from public.finance_checkouts where id=new.finance_checkout_id;
  if not found or c.state<>'verified' or c.business_id<>new.business_id or c.amount<>new.total or c.method<>new.payment_method or c.receipt is distinct from new.mpesa_receipt_no or c.provider_environment='sandbox' then raise exception 'Finance checkout mismatch';end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_finance_sale() from public,anon,authenticated;
create trigger finance_guard_sale before insert or update or delete on public.sales for each row execute function public.guard_finance_sale();
create function public.guard_finance_sale_item() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if tg_op<>'INSERT' and exists(select 1 from public.sales where id=old.sale_id and finance_checkout_id is not null) then raise exception 'Posted finance line cannot change';end if;
 if tg_op='UPDATE' and exists(select 1 from public.sales where id=new.sale_id and finance_checkout_id is not null) then raise exception 'Cannot append to posted finance sale';end if;
 if tg_op='INSERT' and exists(select 1 from public.sales s join public.finance_checkouts c on c.id=s.finance_checkout_id where s.id=new.sale_id and c.state='settled') then raise exception 'Cannot append to posted finance sale';end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
revoke all on function public.guard_finance_sale_item() from public,anon,authenticated;
create trigger finance_guard_sale_item before insert or update or delete on public.sale_items for each row execute function public.guard_finance_sale_item();
-- Prevent paid merchant and subscription collections from consuming the same
-- receipt even under concurrent requests. Both paths share the existing lock key.
create function public.guard_subscription_finance_reference() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare r text;
begin
 if tg_table_name='subscription_claims' then
  if new.status<>'approved' or (tg_op='UPDATE' and old.status='approved') then return new;end if;
  r:=upper(btrim(new.mpesa_code));
 else
  if new.status not in ('paid','underpaid') or (tg_op='UPDATE' and old.status=new.status) then return new;end if;
  r:=upper(btrim(new.mpesa_receipt));
 end if;
 if r is not null and r<>'' then
  perform pg_advisory_xact_lock(hashtextextended('subscription-receipt:'||r,0));
  if exists(select 1 from public.finance_checkouts where receipt_scope='mpesa' and receipt=r and state<>'cancelled') or exists(select 1 from public.sales where upper(btrim(mpesa_receipt_no))=r) then
   raise exception 'Receipt already reserved for a merchant payment';end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_subscription_finance_reference() from public,anon,authenticated;
create trigger z_finance_subscription_claim_reference before insert or update on public.subscription_claims for each row execute function public.guard_subscription_finance_reference();
create trigger z_finance_subscription_payment_reference before insert or update on public.subscription_payments for each row execute function public.guard_subscription_finance_reference();

create function public.guard_finance_ticket() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts;
begin
 select * into c from public.finance_checkouts where ticket_id=old.id and business_id=old.business_id and state not in ('cancelled','sandbox_verified') limit 1;
 if not found then return case when tg_op='DELETE' then old else new end;end if;
 if tg_op='DELETE' then raise exception 'Ticket has a durable checkout';end if;
 if new.business_id is distinct from old.business_id or new.items is distinct from old.items or (new.status='cancelled' and old.status is distinct from 'cancelled') then raise exception 'Ticket has a durable checkout';end if;
 if new.paid is distinct from old.paid or new.sale_id is distinct from old.sale_id then
  if c.state<>'verified' or new.paid is distinct from true or not exists(select 1 from public.sales where id=new.sale_id and finance_checkout_id=c.id and business_id=c.business_id) then raise exception 'Ticket settlement must use its verified checkout';end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_finance_ticket() from public,anon,authenticated;
create trigger finance_guard_ticket before update or delete on public.kitchen_tickets for each row execute function public.guard_finance_ticket();

-- Lock the floor order until its own durable verified sale exists.
create function public.guard_finance_table() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.finance_checkouts;
begin
 select * into c from public.finance_checkouts where table_id=old.id and business_id=old.business_id and state not in ('settled','cancelled','sandbox_verified') limit 1;
 if not found then return case when tg_op='DELETE' then old else new end;end if;
 if tg_op='DELETE' then raise exception 'Table has an open checkout';end if;
 if new.business_id is distinct from old.business_id or new.current_order is distinct from old.current_order or new.status is distinct from old.status then
  if c.state<>'verified' or new.business_id is distinct from old.business_id or new.current_order is distinct from '[]'::jsonb or new.status<>'free' or not exists(select 1 from public.sales where finance_checkout_id=c.id and business_id=c.business_id) then raise exception 'Table has an open checkout';end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_finance_table() from public,anon,authenticated;
create trigger finance_guard_table before update or delete on public.tables for each row execute function public.guard_finance_table();

-- Match deployed FEFO semantics, preserve stock journal tagging, and require
-- complete unexpired lot allocation instead of silently consuming partial stock.
create or replace function public.trg_sale_items_stock() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_track boolean; v_left numeric; r record; v_take numeric; b uuid;
begin
 if new.product_id is null then return new;end if;
 select business_id into b from public.sales where id=new.sale_id;
 update public.stock_movements set type='sale',ref_type='sale',ref_id=new.sale_id::text,note=null
 where txid=txid_current() and product_id=new.product_id and business_id=b and type='adjustment' and ref_id is null;
 perform set_config('app.stock_reason','sale',true);
 perform set_config('app.stock_ref',new.sale_id::text,true);
 select track_lots into v_track from public.products where id=new.product_id and business_id=b;
 if coalesce(v_track,false) then
  v_left:=new.qty;
  for r in select id,qty_remaining from public.product_lots where business_id=b and product_id=new.product_id and qty_remaining>0
   and (expiry_date is null or expiry_date >= (now() at time zone 'Africa/Nairobi')::date)
   order by expiry_date nulls last,received_at,id for update loop
   exit when v_left<=0;
   v_take:=least(r.qty_remaining,v_left);
   update public.product_lots set qty_remaining=qty_remaining-v_take where id=r.id;
   v_left:=v_left-v_take;
  end loop;
  if v_left>0 then raise exception 'Insufficient unexpired batch stock';end if;
 end if;
 return new;
end $$;
revoke all on function public.trg_sale_items_stock() from public,anon,authenticated;
drop trigger if exists trg_sale_items_stock on public.sale_items;
create trigger trg_sale_items_stock after insert on public.sale_items for each row execute function public.trg_sale_items_stock();
-- Separate post-sale serial mutation is no longer an authorized client operation.
revoke execute on function public.sell_serials(uuid,jsonb) from public,anon,authenticated;

-- Legacy cash/offline clients still use process_sale. Validate the complete
-- transaction at commit, after the RPC has inserted its item rows. Do not allow
-- any legacy digital tender to be represented as verified through this RPC.
create function public.validate_legacy_cash_sale() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.sales; p public.products; it record; lt numeric; grand numeric:=0; tax numeric:=0; n int:=0;
begin
 select * into s from public.sales where id=new.id;
 if not found or s.finance_checkout_id is not null then return null;end if;
 if s.payment_method is distinct from 'cash' then raise exception 'Digital sale requires verified ledger checkout';end if;
 if s.cashier_id is null or (auth.uid() is not null and s.cashier_id<>auth.uid()) then raise exception 'Cashier identity mismatch';end if;
 if s.offline_uuid is null or btrim(s.offline_uuid)='' then raise exception 'Stable sale idempotency key required';end if;
 for it in select * from public.sale_items where sale_id=s.id loop
  n:=n+1;
  select * into p from public.products where id=it.product_id and business_id=s.business_id;
  if not found or p.archived or it.qty is null or it.qty::text in ('NaN','Infinity','-Infinity') or it.qty<1 or it.qty>2000 or trunc(it.qty)<>it.qty or p.vat_rate is null or p.vat_rate::text in ('NaN','Infinity','-Infinity') or p.vat_rate<0 or p.vat_rate>1 or it.vat_rate is distinct from p.vat_rate then raise exception 'Legacy cash sale has invalid catalogue item';end if;
  if p.track_serials or p.track_lots then raise exception 'Tracked stock requires the shared online checkout';end if;
  lt:=public.finance_bundle_total(it.qty::int,p.price,p.price_breaks);
  if it.line_total is distinct from lt or it.price is null or it.price::text in ('NaN','Infinity','-Infinity') or abs(it.price*it.qty-lt)>greatest(0.01,it.qty*0.00005) then raise exception 'Legacy cash sale price mismatch';end if;
  grand:=grand+lt;tax:=tax+lt-lt/(1+p.vat_rate);
 end loop;
 if n<1 or n>100 or grand<=0 or s.total is distinct from round(grand,2) or s.vat_total is distinct from round(tax,2) or s.subtotal_excl_vat is distinct from round(grand-tax,2) then raise exception 'Legacy cash sale totals mismatch';end if;
 return null;
end $$;
revoke all on function public.validate_legacy_cash_sale() from public,anon,authenticated;
create constraint trigger finance_validate_legacy_cash after insert on public.sales deferrable initially deferred for each row execute function public.validate_legacy_cash_sale();

-- Direct authenticated writes must go through RPCs, not bypass cart validation.
revoke insert,update,delete on public.sales,public.sale_items from public,anon,authenticated;
commit;
