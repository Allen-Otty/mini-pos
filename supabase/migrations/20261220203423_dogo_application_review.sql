create table public.dogo_application_events (
  event_id bigint generated always as identity primary key,
  applicant uuid not null, pathway text not null,
  previous_status text not null, new_status text not null,
  reviewer uuid not null, reviewed_at timestamptz not null default now()
);
alter table public.dogo_application_events enable row level security;
revoke all on public.dogo_application_events from public,anon,authenticated,service_role;
grant select on public.dogo_application_events to service_role;
create function public.dogo_record_review() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or auth.uid()=old.applicant or
     (auth.jwt()->>'aal') is distinct from 'aal2' or not public.is_platform_admin() then
    raise exception 'MFA and independent review required' using errcode='42501';
  end if;
  if not ((old.status='submitted' and new.status='under_review')
      or (old.status='under_review' and new.status in ('approved','declined'))) then
    raise exception 'Invalid review transition' using errcode='23514';
  end if;
  insert into public.dogo_application_events(applicant,pathway,previous_status,new_status,reviewer)
    values(old.applicant,old.pathway,old.status,new.status,auth.uid());
  return new;
end $$;
revoke all on function public.dogo_record_review() from public,anon,authenticated;
create trigger record_review after update of status on public.dogo_applications
  for each row execute function public.dogo_record_review();
revoke update(status) on public.dogo_applications from service_role;
grant update(status) on public.dogo_applications to authenticated;
create policy review_queue on public.dogo_applications for select to authenticated
  using ((select public.is_platform_admin()) and (select auth.jwt()->>'aal')='aal2');
create policy independent_review on public.dogo_applications for update to authenticated
  using (applicant<>(select auth.uid()) and (select public.is_platform_admin()) and (select auth.jwt()->>'aal')='aal2')
  with check (applicant<>(select auth.uid()) and (select public.is_platform_admin()) and (select auth.jwt()->>'aal')='aal2');
