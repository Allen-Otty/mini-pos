-- Apply after marketplace-admin-operations.sql. Paid dedicated links for the one shared storefront.
-- Expiry only stops the dedicated link: products, orders, the market profile and POS are untouched.
begin;
create table public.dogo_storefront_plan (
  id boolean primary key default true check (id),
  price_monthly numeric(10,2) check (price_monthly > 0),
  grace_days integer not null default 7 check (grace_days between 0 and 60)
);
insert into public.dogo_storefront_plan default values;
create table public.dogo_storefronts (
  business_id uuid primary key references public.marketplace_stores(business_id) on delete cascade,
  link_slug text not null unique check (link_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  paid_until timestamptz not null,
  suspended boolean not null default false
);
create table public.dogo_storefront_billing (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  months integer not null check (months between 1 and 24),
  amount numeric(10,2) not null check (amount >= 0),
  reference text not null unique check (char_length(reference) between 4 and 80),
  period_end timestamptz not null,
  recorded_by uuid not null,
  created_at timestamptz not null default now()
);
create index dogo_storefront_billing_business_idx on public.dogo_storefront_billing(business_id, created_at desc);
alter table public.dogo_storefront_plan enable row level security;
alter table public.dogo_storefronts enable row level security;
alter table public.dogo_storefront_billing enable row level security;
revoke all on public.dogo_storefront_plan, public.dogo_storefronts, public.dogo_storefront_billing from public, anon, authenticated;
grant select on public.dogo_storefront_plan to anon, authenticated;
grant select on public.dogo_storefronts, public.dogo_storefront_billing to authenticated;
create policy storefront_plan_read on public.dogo_storefront_plan for select to anon, authenticated using (true);
create policy storefront_read on public.dogo_storefronts for select to authenticated
  using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());
create policy storefront_billing_read on public.dogo_storefront_billing for select to authenticated
  using (marketplace_private.merchant_admin(business_id) or marketplace_private.moderator());

create function marketplace_private.reserved_name(n text) returns boolean language sql immutable set search_path = '' as $$
  select n = any (array['www','api','id','admin','market','pos','app','mail','smtp','ftp','ns1','ns2','store','stores','shop','s','dogo','dogopos','dogo-market','support','help','billing','pay','payments','secure','login','static','assets','cdn','status','blog','dev','staging','test']);
$$;

create function marketplace_private.storefront_activate(p_business uuid, p_slug text, p_months integer, p_amount numeric, p_reference text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare until_ts timestamptz; prior public.dogo_storefront_billing;
begin
  if not marketplace_private.moderator() then raise exception 'Platform administrators only' using errcode='42501'; end if;
  if p_slug is null or marketplace_private.reserved_name(p_slug) then raise exception 'That link name is reserved' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('storefront:'||p_business::text, 0));
  select * into prior from public.dogo_storefront_billing where reference = p_reference;
  if found then
    if prior.business_id <> p_business then raise exception 'Payment reference already used' using errcode='23505'; end if;
    return prior.period_end;
  end if;
  select greatest(coalesce(max(paid_until), now()), now()) + make_interval(months => p_months) into until_ts
    from public.dogo_storefronts where business_id = p_business;
  insert into public.dogo_storefronts(business_id, link_slug, paid_until) values (p_business, p_slug, until_ts)
    on conflict (business_id) do update set link_slug = excluded.link_slug, paid_until = excluded.paid_until;
  insert into public.dogo_storefront_billing(business_id, months, amount, reference, period_end, recorded_by)
    values (p_business, p_months, p_amount, p_reference, until_ts, auth.uid());
  insert into public.audit_log(business_id, actor_id, actor_role, action, details)
    values (p_business, auth.uid(), 'super_admin', 'storefront.activate', jsonb_build_object('slug',p_slug,'months',p_months,'amount',p_amount,'reference',p_reference));
  return until_ts;
end $$;
create function marketplace_private.storefront_suspend(p_business uuid, p_suspended boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not marketplace_private.moderator() then raise exception 'Platform administrators only' using errcode='42501'; end if;
  if char_length(trim(coalesce(p_reason,''))) < 8 then raise exception 'Reason required' using errcode='22023'; end if;
  update public.dogo_storefronts set suspended = p_suspended where business_id = p_business;
  if not found then raise exception 'Storefront not found' using errcode='22023'; end if;
  insert into public.audit_log(business_id, actor_id, actor_role, action, details)
    values (p_business, auth.uid(), 'super_admin', 'storefront.suspend', jsonb_build_object('suspended',p_suspended,'reason',p_reason));
end $$;
create function marketplace_private.storefront_set_plan(p_price numeric, p_grace integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not marketplace_private.moderator() then raise exception 'Platform administrators only' using errcode='42501'; end if;
  update public.dogo_storefront_plan set price_monthly = p_price, grace_days = p_grace where id;
end $$;
-- Public: maps a link name to the store slug and says whether the paid link is live.
create function marketplace_private.storefront_resolve(p_link text)
returns table(store_slug text, active boolean) language sql stable security definer set search_path = '' as $$
  select s.slug, not f.suspended and b.active and f.paid_until + make_interval(days => p.grace_days) > now()
  from public.dogo_storefronts f
  join public.marketplace_stores s on s.business_id = f.business_id
  join public.businesses b on b.id = f.business_id
  cross join public.dogo_storefront_plan p
  where f.link_slug = lower(p_link);
$$;
create function public.storefront_activate(p_business uuid, p_slug text, p_months integer, p_amount numeric, p_reference text)
returns timestamptz language sql security invoker set search_path='' as $$ select marketplace_private.storefront_activate(p_business,p_slug,p_months,p_amount,p_reference) $$;
create function public.storefront_suspend(p_business uuid, p_suspended boolean, p_reason text)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.storefront_suspend(p_business,p_suspended,p_reason) $$;
create function public.storefront_set_plan(p_price numeric, p_grace integer)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.storefront_set_plan(p_price,p_grace) $$;
create function public.storefront_resolve(p_link text)
returns table(store_slug text, active boolean) language sql stable security invoker set search_path='' as $$ select * from marketplace_private.storefront_resolve(p_link) $$;
revoke all on function marketplace_private.reserved_name(text),
  marketplace_private.storefront_activate(uuid,text,integer,numeric,text), public.storefront_activate(uuid,text,integer,numeric,text),
  marketplace_private.storefront_suspend(uuid,boolean,text), public.storefront_suspend(uuid,boolean,text),
  marketplace_private.storefront_set_plan(numeric,integer), public.storefront_set_plan(numeric,integer),
  marketplace_private.storefront_resolve(text), public.storefront_resolve(text) from public, anon, authenticated;
grant execute on function marketplace_private.storefront_activate(uuid,text,integer,numeric,text), public.storefront_activate(uuid,text,integer,numeric,text),
  marketplace_private.storefront_suspend(uuid,boolean,text), public.storefront_suspend(uuid,boolean,text),
  marketplace_private.storefront_set_plan(numeric,integer), public.storefront_set_plan(numeric,integer) to authenticated;
grant execute on function marketplace_private.storefront_resolve(text), public.storefront_resolve(text) to anon, authenticated;
commit;
