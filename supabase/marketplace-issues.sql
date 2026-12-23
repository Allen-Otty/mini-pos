-- Apply after marketplace-reservations.sql. Complaints, returns and refund requests.
-- Records decisions only: nothing here moves money.
begin;
create table public.marketplace_order_issues (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.marketplace_orders(id),
  business_id uuid not null references public.businesses(id),
  buyer_id uuid not null,
  kind text not null check (kind in ('complaint','return','refund')),
  message text not null check (char_length(message) between 10 and 1000),
  status text not null default 'open' check (status in ('open','accepted','rejected','resolved','escalated')),
  response text not null default '' check (char_length(response) <= 1000),
  history jsonb not null default jsonb_build_array(jsonb_build_object('status','open','at',now())),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index marketplace_issue_one_active on public.marketplace_order_issues(order_id) where status in ('open','accepted','escalated');
create index marketplace_issue_order_idx on public.marketplace_order_issues(order_id);
create index marketplace_issue_business_idx on public.marketplace_order_issues(business_id, created_at desc);
create index marketplace_issue_buyer_idx on public.marketplace_order_issues(buyer_id, created_at desc);
create function marketplace_private.issue_history() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.status is distinct from old.status then
    new.history := old.history || jsonb_build_array(jsonb_build_object('status',new.status,'at',now()));
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function marketplace_private.issue_history() from public, anon, authenticated;
create trigger marketplace_issue_history before update on public.marketplace_order_issues for each row execute function marketplace_private.issue_history();
alter table public.marketplace_order_issues enable row level security;
revoke all on public.marketplace_order_issues from public, anon, authenticated;
grant select, insert, update on public.marketplace_order_issues to service_role;
grant select on public.marketplace_order_issues to authenticated;
create policy issue_moderator_read on public.marketplace_order_issues for select to authenticated using (marketplace_private.moderator());
commit;
