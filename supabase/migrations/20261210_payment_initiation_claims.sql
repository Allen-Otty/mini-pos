-- Durable initiation claims. Never automatically retry an ambiguous provider call.
create table public.payment_initiation_claims (
 business_id uuid not null references public.businesses(id),
 request_key text not null check(length(request_key) between 16 and 128),
 request_hash text not null,
 response jsonb,
 created_at timestamptz not null default now(),
 primary key(business_id,request_key)
);
alter table public.payment_initiation_claims enable row level security;
revoke all on public.payment_initiation_claims from public,anon,authenticated;
grant select,insert,update on public.payment_initiation_claims to service_role;
create function public.claim_payment_initiation(p_business uuid,p_key text,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.payment_initiation_claims%rowtype;
begin
 insert into public.payment_initiation_claims(business_id,request_key,request_hash)
 values(p_business,p_key,p_hash) on conflict do nothing returning * into c;
 if found then return jsonb_build_object('state','new'); end if;
 select * into strict c from public.payment_initiation_claims where business_id=p_business and request_key=p_key;
 if c.request_hash<>p_hash then return jsonb_build_object('state','conflict'); end if;
 return jsonb_build_object('state',case when c.response is null then 'pending' else 'complete' end,'response',c.response);
end; $$;
revoke all on function public.claim_payment_initiation(uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_payment_initiation(uuid,text,text) to service_role;
