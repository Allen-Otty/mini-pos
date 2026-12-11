-- Phase 2 foundation. Server-only ledger; no browser grants.
create table public.payment_ledger (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 gateway text not null check (gateway in ('mpesa','kcb','paystack','airtel')),
 amount numeric(14,2) not null check (amount > 0),
 currency text not null default 'KES' check (currency = 'KES'),
 status text not null default 'pending' check (status in ('pending','success','failed','cancelled','expired')),
 provider_reference text,
 sale_id uuid references public.sales(id),
 idempotency_key text not null,
 request_hash text not null,
 created_at timestamptz not null default now(),
 unique(business_id,idempotency_key),
 unique(gateway,provider_reference),
 unique(sale_id)
);
create table public.payment_gateway_settings (
 business_id uuid not null references public.businesses(id),
 gateway text not null check (gateway in ('mpesa','kcb','paystack','airtel')),
 enabled boolean not null default false,
 settings jsonb not null default '{}'::jsonb,
 primary key(business_id,gateway)
);
alter table public.payment_ledger enable row level security;
alter table public.payment_gateway_settings enable row level security;
revoke all on public.payment_ledger,public.payment_gateway_settings from public,anon,authenticated;
grant select,insert,update on public.payment_ledger,public.payment_gateway_settings to service_role;
create function public.reconcile_payment_ledger(p_business uuid,p_payment uuid,p_sale uuid)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare p public.payment_ledger%rowtype; s public.sales%rowtype;
begin
 select * into p from public.payment_ledger where id=p_payment and business_id=p_business for update;
 if not found or p.status <> 'success' or p.provider_reference is null then raise exception 'Unconfirmed payment'; end if;
 select * into s from public.sales where id=p_sale and business_id=p_business for update;
 if not found or s.total is distinct from p.amount then raise exception 'Sale amount or ownership mismatch'; end if;
 if p.sale_id is not null and p.sale_id <> p_sale then raise exception 'Payment already linked'; end if;
 update public.payment_ledger set sale_id=p_sale where id=p_payment;
 return p_sale;
end; $$;
revoke all on function public.reconcile_payment_ledger(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reconcile_payment_ledger(uuid,uuid,uuid) to service_role;
