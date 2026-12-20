create table public.dogo_application_drafts (
 applicant uuid not null default auth.uid() references auth.users(id) on delete cascade,
 pathway text not null check(pathway in ('market','delivery','global','wholesale','finance')),
 organization text not null default '' check(length(organization)<=120),
 region text not null default '' check(length(region)<=100),
 primary key(applicant,pathway)
);
alter table public.dogo_application_drafts enable row level security;
revoke all on public.dogo_application_drafts from public,anon,authenticated;
grant select,delete,insert(pathway,organization,region),update(pathway,organization,region)
 on public.dogo_application_drafts to authenticated;
create policy private_draft on public.dogo_application_drafts for all to authenticated
 using (applicant=(select auth.uid()) and (select auth.jwt()->>'is_anonymous')='false')
 with check (applicant=(select auth.uid()) and (select auth.jwt()->>'is_anonymous')='false'
   and not exists(select from public.dogo_applications a where a.applicant=(select auth.uid())
     and a.pathway=dogo_application_drafts.pathway));
create function public.dogo_clear_submitted_draft() returns trigger
language plpgsql set search_path='' as $$
begin
 delete from public.dogo_application_drafts where applicant=new.applicant and pathway=new.pathway;
 return new;
end $$;
revoke all on function public.dogo_clear_submitted_draft() from public,anon,authenticated;
create trigger clear_submitted_draft after insert on public.dogo_applications
 for each row execute function public.dogo_clear_submitted_draft();
