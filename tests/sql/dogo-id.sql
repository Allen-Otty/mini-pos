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
