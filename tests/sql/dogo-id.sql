-- Disposable fixture only. Run inside a fresh PostgreSQL database.
create role authenticated;
create role anon;
create role service_role;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
create function auth.jwt() returns jsonb language sql as $$ select '{"is_anonymous":false}'::jsonb $$;
grant usage on schema auth to authenticated;
create table public.profiles(id uuid primary key,business_id text, role text, active boolean,branch_id text);
alter table public.profiles enable row level security;
create policy fixture on public.profiles for all using(true) with check(true);
grant all on public.profiles to authenticated;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
insert into public.profiles select id,'one','cashier',true from auth.users limit 1;
-- MIGRATION
set role authenticated;
set test.uid='00000000-0000-0000-0000-000000000001';
insert into public.dogo_applications(pathway,organization,region) values ('delivery','Test','Nairobi');
do $$ begin
 if (select count(*) from public.dogo_applications) <> 1 then raise exception 'missing'; end if;
 begin update public.dogo_applications set status='approved'; raise exception 'self approval'; exception when insufficient_privilege then null; end;
 begin update public.profiles set business_id='two'; raise exception 'tenant change'; exception when insufficient_privilege then null; end;
 begin update public.profiles set role='admin'; raise exception 'self promotion'; exception when insufficient_privilege then null; end;
end $$;
set test.uid='00000000-0000-0000-0000-000000000002';
update public.profiles set role='manager' where role='cashier';
do $$ begin
 if exists(select from public.dogo_applications) then raise exception 'cross-user read'; end if;
 begin insert into public.profiles values(auth.uid(),'one','admin',true); raise exception 'self provision'; exception when insufficient_privilege then null; end;
end $$;
reset role;
create function public.is_platform_admin() returns boolean language sql as $$ select current_setting('test.admin')='yes' $$;
create or replace function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('aal',current_setting('test.aal'),'is_anonymous',false) $$;
-- REVIEW
set role authenticated;
set test.admin='yes';
set test.aal='aal1';
do $$ begin
 if exists(select from public.dogo_applications) then raise exception 'missing MFA'; end if;
end $$;
set test.aal='aal2';
set test.admin='no';
update public.dogo_applications set status='under_review';
set test.admin='yes';
do $$ begin
 if (select status from public.dogo_applications) is distinct from 'submitted' then raise exception 'admin check'; end if;
 begin update public.dogo_applications set status='approved'; raise exception 'skipped review'; exception when check_violation then null; end;
end $$;
update public.dogo_applications set status='under_review';
set test.uid='00000000-0000-0000-0000-000000000001';
update public.dogo_applications set status='declined';
set test.uid='00000000-0000-0000-0000-000000000002';
update public.dogo_applications set status='approved';
reset role;
do $$ begin
 if (select count(*) from public.dogo_application_events)<>2 or
    (select status from public.dogo_applications)<>'approved' then raise exception 'invalid audit'; end if;
end $$;
-- DRAFTS
set role authenticated;
insert into public.dogo_application_drafts(pathway,organization) values('market','Sample');
insert into public.dogo_application_drafts(pathway,organization,region) values('market','Sample','Nairobi')
 on conflict(applicant,pathway) do update set pathway=excluded.pathway,organization=excluded.organization,region=excluded.region;
set test.uid='00000000-0000-0000-0000-000000000001';
do $$ begin
 if exists(select from public.dogo_application_drafts) then raise exception 'draft disclosed'; end if;
end $$;
set test.uid='00000000-0000-0000-0000-000000000002';
do $$ begin
 if (select region from public.dogo_application_drafts) is distinct from 'Nairobi' then raise exception 'lost draft'; end if;
end $$;
insert into public.dogo_applications(pathway,organization,region) values('market','Sample','Nairobi');
do $$ begin
 if exists(select from public.dogo_application_drafts) then raise exception 'uncleared draft'; end if;
 begin insert into public.dogo_application_drafts(pathway) values('market'); raise exception 'already submitted'; exception when insufficient_privilege then null; end;
end $$;
