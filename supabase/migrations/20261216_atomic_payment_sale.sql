create table public.payment_quotes (
 business_id uuid not null references public.businesses(id), request_key text not null,
 items jsonb not null, total numeric not null check(total>0), net numeric not null, tax numeric not null,
 created_at timestamptz not null default now(), primary key(business_id,request_key)
);
alter table public.payment_quotes enable row level security;
revoke all on public.payment_quotes from public,anon,authenticated,service_role;
grant select,insert on public.payment_quotes to service_role;
create trigger immutable_payment_quotes before update or delete on public.payment_quotes for each row execute function public.reject_price_version_mutation();
create function public.capture_payment_quote(p_business uuid,p_key text,p_items jsonb,p_amount numeric)
returns numeric language plpgsql security invoker set search_path='' as $$
declare item jsonb; product record; q integer; line numeric; rate numeric; total numeric:=0; net numeric:=0; lines jsonb:='[]';
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Invalid cart'; end if;
 perform id from public.products where business_id=p_business and id in (select (value->>'product_id')::uuid from jsonb_array_elements(p_items)) order by id for share;
 for item in select value from jsonb_array_elements(p_items) loop
 if coalesce(item->>'qty','') !~ '^[0-9]+$' then raise exception 'Invalid quantity'; end if;
 q:=(item->>'qty')::int;
 select * into product from public.products where id=(item->>'product_id')::uuid and business_id=p_business;
 if not found then raise exception 'Foreign product'; end if;
 rate:=coalesce(product.vat_rate,0);
 if rate<0 or rate>1 then raise exception 'Invalid VAT'; end if;
 line:=public.authoritative_bundle_total(q,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb));
 total:=total+line; net:=net+line/(1+rate);
 lines:=lines||jsonb_build_array(jsonb_build_object('product_id',product.id,'qty',q,'price',product.price,'vat_rate',rate,'line_total',line));
 end loop;
 if total is distinct from p_amount then raise exception 'Quote mismatch'; end if;
 insert into public.payment_quotes(business_id,request_key,items,total,net,tax) values(p_business,p_key,lines,total,round(net,2),round(total-net,2));
 return total;
end $$;
revoke all on function public.capture_payment_quote(uuid,text,jsonb,numeric) from public,anon,authenticated;
grant execute on function public.capture_payment_quote(uuid,text,jsonb,numeric) to service_role;
create function public.record_confirmed_payment_sale(p_business uuid,p_payment uuid,p_cashier uuid,p_receipt text,p_customer uuid,p_shift uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare p public.payment_ledger%rowtype; q public.payment_quotes%rowtype; sid uuid;
begin
 select * into strict p from public.payment_ledger where id=p_payment and business_id=p_business for update;
 if p.status<>'success' or p.provider_reference is null or p.currency<>'KES' then raise exception 'Payment not confirmed'; end if;
 if p.sale_id is not null then return p.sale_id; end if;
 select * into strict q from public.payment_quotes where business_id=p_business and request_key=p.idempotency_key;
 if q.total<>p.amount then raise exception 'Payment quote mismatch'; end if;
 sid:=public.process_sale(p_business,p_cashier,p_receipt,p_customer,q.net,q.tax,q.total,'payment:'||p_payment::text,q.items,p.gateway,p_shift,p.provider_reference);
 perform public.reconcile_payment_ledger(p_business,p_payment,sid);
 return sid;
end $$;
revoke all on function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid) to service_role;
