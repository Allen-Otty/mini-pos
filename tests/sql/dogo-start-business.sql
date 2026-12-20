-- Disposable schema only
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
create function auth.jwt() returns jsonb language sql as $$ select '{"is_anonymous":false}'::jsonb $$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);
create table public.businesses(id uuid primary key default gen_random_uuid(),name text,business_type text,owner_id uuid,owner_email text,owner_phone text);
create table public.platform_admins(user_id uuid);
create table public.profiles(id uuid primary key,business_id uuid references businesses,full_name text check(full_name<>'Force rollback'),role text,active boolean);
-- MIGRATION
set test.uid='11111111-1111-1111-1111-111111111111';
insert into auth.users(id,email) values(auth.uid(),'isolated@example.test');
do $$ begin
 if has_function_privilege('anon','public.dogo_start_business(text,text,text,text)','execute') then raise exception 'guest access'; end if;
end $$;
set role authenticated;
do $$ begin
 begin perform public.dogo_start_business('Shop','Retail','Owner','0712345678'); raise exception 'unverified'; exception when insufficient_privilege then null; end;
end $$;
reset role;
update auth.users set email_confirmed_at=now();
set role authenticated;
do $$ begin
 begin perform public.dogo_start_business('Shop','Retail','Owner','123'); raise exception 'bad phone'; exception when invalid_parameter_value then null; end;
 begin perform public.dogo_start_business('Shop','Retail','Force rollback','0712345678'); raise exception 'expected failure'; exception when check_violation then null; end;
 perform public.dogo_start_business('Shop','Retail','Owner','0712345678');
 begin perform public.dogo_start_business('Shop','Retail','Owner','0712345678'); raise exception 'duplicate'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from businesses)<>1 or not exists(select from businesses b join profiles p on p.business_id=b.id where b.owner_id=auth.uid() and p.id=b.owner_id and p.role='admin' and b.owner_phone='254712345678' and b.owner_email='isolated@example.test') then raise exception 'owner mismatch'; end if;
end $$;
