-- Only trusted provisioning services may create POS memberships.
create policy dogo_service_membership on public.profiles as restrictive
  for insert to authenticated, anon with check (false);

create function public.dogo_protect_membership() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated','anon') and
     (new.id is distinct from old.id or new.business_id is distinct from old.business_id
      or (new.id = auth.uid() and (new.role is distinct from old.role or new.branch_id is distinct from old.branch_id))
      or (new.id = auth.uid() and new.active is distinct from old.active)) then
    raise exception 'Membership changes require trusted provisioning' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.dogo_protect_membership() from public, anon, authenticated;
create trigger dogo_protect_membership before update on public.profiles
  for each row execute function public.dogo_protect_membership();

-- Auth UUIDs are Dogo IDs. An application is never an authorization grant.
create table public.dogo_applications (
  applicant uuid not null default auth.uid() references auth.users(id) on delete cascade,
  pathway text not null check (pathway in ('market','wholesale','delivery','finance','global')),
  organization text not null check (length(btrim(organization)) between 2 and 120),
  region text not null check (length(btrim(region)) between 2 and 100),
  status text not null default 'submitted' check(status in ('submitted','under_review','declined','approved')),
  created_at timestamptz not null default now(),
  primary key(applicant,pathway)
);
alter table public.dogo_applications enable row level security;
revoke all on public.dogo_applications from public, anon, authenticated;
grant select, insert(pathway,organization,region) on public.dogo_applications to authenticated;
grant select, update(status) on public.dogo_applications to service_role;
create policy own_applications on public.dogo_applications for select to authenticated
  using (applicant = (select auth.uid()));
create policy submit_application on public.dogo_applications for insert to authenticated
  with check (applicant = (select auth.uid()) and status='submitted'
    and (select auth.jwt()->>'is_anonymous') = 'false');
