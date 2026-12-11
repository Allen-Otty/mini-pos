create or replace function public.capture_payment_quote(p_business uuid,p_key text,p_items jsonb,p_amount numeric)
returns numeric language plpgsql security invoker set search_path='' as $$
declare item jsonb; product record; q numeric; line numeric; rate numeric; total numeric:=0; net numeric:=0; lines jsonb:='[]';
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Invalid cart'; end if;
 perform id from public.products where business_id=p_business and id in (select (value->>'product_id')::uuid from jsonb_array_elements(p_items)) order by id for share;
 for item in select value from jsonb_array_elements(p_items) loop
 if coalesce(item->>'qty','') !~ '^[0-9]+([.][0-9]{1,3})?$' then raise exception 'Invalid quantity'; end if;
 q:=(item->>'qty')::numeric;
 select * into product from public.products where id=(item->>'product_id')::uuid and business_id=p_business;
 if not found then raise exception 'Foreign product'; end if;
 rate:=coalesce(product.vat_rate,0);
 if rate<0 or rate>1 then raise exception 'Invalid VAT'; end if;
 line:=public.authoritative_bundle_total(q,product.price,nullif(to_jsonb(product)->'price_breaks','null'::jsonb));
 total:=total+line; net:=net+line/(1+rate);
 lines:=lines||jsonb_build_array(jsonb_build_object('product_id',product.id,'qty',q,'code',product.code,'name',product.name,'unit',coalesce(product.unit,'piece'),'price',round(line/q,4),'vat_rate',rate,'line_total',line));
 end loop;
 if total is distinct from p_amount then raise exception 'Quote mismatch'; end if;
 insert into public.payment_quotes(business_id,request_key,items,total,net,tax) values(p_business,p_key,lines,total,round(net,2),round(total-net,2));
 return total;
end $$;

create or replace function public.record_confirmed_payment_sale(p_business uuid,p_payment uuid,p_cashier uuid,p_receipt text,p_customer uuid,p_shift uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare p public.payment_ledger%rowtype; q public.payment_quotes%rowtype; sid uuid; item jsonb; prod record; qty numeric;
begin
 select * into strict p from public.payment_ledger where id=p_payment and business_id=p_business for update;
 if p.status<>'success' or nullif(btrim(p.provider_reference),'') is null or p.currency<>'KES' then raise exception 'Payment not confirmed'; end if;
 if p.sale_id is not null then return p.sale_id; end if;
 select * into strict q from public.payment_quotes where business_id=p_business and request_key=p.idempotency_key;
 if q.total<>p.amount then raise exception 'Payment quote mismatch'; end if;
 if p_cashier is not null and not exists(select 1 from public.profiles where id=p_cashier and business_id=p_business) then raise exception 'Invalid cashier'; end if;
 if p_customer is not null and not exists(select 1 from public.customers where id=p_customer and business_id=p_business) then raise exception 'Invalid customer'; end if;
 if p_shift is not null and not exists(select 1 from public.shift_sessions where id=p_shift and business_id=p_business) then raise exception 'Invalid shift'; end if;
 perform id from public.products where business_id=p_business and id in (select (value->>'product_id')::uuid from jsonb_array_elements(q.items)) order by id for update;
 insert into public.sales(business_id,cashier_id,customer_id,receipt_no,subtotal_excl_vat,vat_total,total,offline_uuid,payment_method,shift_id,mpesa_receipt_no)
 values(p_business,p_cashier,p_customer,p_receipt,q.net,q.tax,q.total,'payment:'||p_payment::text,p.gateway,p_shift,p.provider_reference) returning id into sid;
 for item in select value from jsonb_array_elements(q.items) loop
 qty:=(item->>'qty')::numeric;
 select * into strict prod from public.products where business_id=p_business and id=(item->>'product_id')::uuid;
 if qty<=0 or (prod.stock is not null and prod.stock<qty) then raise exception 'Insufficient stock'; end if;
 insert into public.sale_items(sale_id,product_id,code,name,qty,price,vat_rate,line_total,unit)
 values(sid,prod.id,coalesce(item->>'code',prod.code),coalesce(item->>'name',prod.name),qty,(item->>'line_total')::numeric/qty,(item->>'vat_rate')::numeric,(item->>'line_total')::numeric,coalesce(item->>'unit',prod.unit,'piece'));
 update public.products set stock=stock-qty where id=prod.id and business_id=p_business and stock is not null;
 end loop;
 insert into public.audit_log(business_id,actor_id,actor_role,action,target_table,target_id,details)
 values(p_business,p_cashier,null,'sale.created','sales',sid::text,jsonb_build_object('receipt_no',p_receipt,'total',q.total,'payment_id',p_payment));
 perform public.reconcile_payment_ledger(p_business,p_payment,sid);
 return sid;
end $$;
revoke all on function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid) to service_role;
create function public.claim_quoted_payment(p_business uuid,p_key text,p_hash text,p_items jsonb,p_amount numeric) returns jsonb language plpgsql security invoker set search_path='' as $$
declare r jsonb;
begin
 r:=public.claim_payment_initiation(p_business,p_key,p_hash);
 if r->>'state'='new' then perform public.capture_payment_quote(p_business,p_key,p_items,p_amount); end if;
 return r;
end $$;
revoke all on function public.claim_quoted_payment(uuid,text,text,jsonb,numeric) from public,anon,authenticated;
grant execute on function public.claim_quoted_payment(uuid,text,text,jsonb,numeric) to service_role;
