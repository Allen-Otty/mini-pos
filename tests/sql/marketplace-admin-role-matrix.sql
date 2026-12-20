-- Run AFTER the original marketplace fixture and catalogue migration in isolated CI.
alter table public.platform_admins add column is_primary_owner boolean not null default true;
create table auth.users(id uuid primary key,email text);
insert into auth.users select id,id::text||'@example.test' from public.profiles;
create table public.audit_log(business_id uuid,actor_id uuid,actor_role text,action text,target_table text,target_id text,details jsonb);
