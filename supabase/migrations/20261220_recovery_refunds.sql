create unique index payment_ledger_attempt_unique on public.payment_ledger(business_id,idempotency_key) where idempotency_key is not null;
create function public.recover_payment_attempt(p_business uuid,p_key text) returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('id',id,'status',status,'gateway',gateway,'amount',amount,'sale_id',sale_id) from public.payment_ledger where business_id=p_business and idempotency_key=p_key
$$;
revoke all on function public.recover_payment_attempt(uuid,text) from public,anon,authenticated;
grant execute on function public.recover_payment_attempt(uuid,text) to service_role;
create table public.payment_refunds(
 id uuid primary key default gen_random_uuid(), payment_id uuid not null references public.payment_ledger(id), business_id uuid not null references public.businesses(id), request_key text not null, amount numeric(14,2) not null check(amount>0), provider_reference text not null check(length(btrim(provider_reference))>0), created_at timestamptz not null default now(), unique(business_id,request_key), unique(payment_id,provider_reference)
);
alter table public.payment_refunds enable row level security;
revoke all on public.payment_refunds from public,anon,authenticated,service_role;
grant select,insert on public.payment_refunds to service_role;
create trigger immutable_refunds before update or delete on public.payment_refunds for each row execute function public.reject_price_version_mutation();
create function public.record_verified_refund(p_business uuid,p_payment uuid,p_key text,p_amount numeric,p_reference text) returns uuid language plpgsql security invoker set search_path='' as $$
declare p public.payment_ledger%rowtype; r public.payment_refunds%rowtype; rid uuid;
begin
 select * into strict p from public.payment_ledger where id=p_payment and business_id=p_business for update;
 if p.status<>'success' or p.sale_id is null or p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount or nullif(btrim(p_reference),'') is null then raise exception 'Invalid refund'; end if;
 select * into r from public.payment_refunds where business_id=p_business and request_key=p_key;
 if found then
 if r.payment_id<>p_payment or r.amount<>p_amount or r.provider_reference<>p_reference then raise exception 'Refund key conflict'; end if;
 return r.id;
 end if;
 if coalesce((select sum(amount) from public.payment_refunds where payment_id=p_payment),0)+p_amount>p.amount then raise exception 'Refund exceeds payment'; end if;
 insert into public.payment_refunds(payment_id,business_id,request_key,amount,provider_reference) values(p_payment,p_business,p_key,p_amount,p_reference) returning id into rid;
 return rid;
end $$;
revoke all on function public.record_verified_refund(uuid,uuid,text,numeric,text) from public,anon,authenticated;
grant execute on function public.record_verified_refund(uuid,uuid,text,numeric,text) to service_role;
