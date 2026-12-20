-- Disposable CI database only. The fixture models the columns the marketplace
-- reads from the existing POS and deliberately does not use production data.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated,anon,service_role;
create table public.businesses (id uuid primary key,active boolean not null,owner_phone text,kra_pin text);
create table public.profiles (id uuid primary key,business_id uuid references public.businesses(id),role text not null,active boolean not null);
create table public.platform_admins (user_id uuid primary key);
create table public.products (
 id uuid primary key, business_id uuid not null references public.businesses(id), name text not null,
 category text,price numeric,unit text,photo_url text,description text,archived boolean not null default false,
 cost numeric, stock numeric
);
alter table public.products enable row level security;
grant select on public.products to authenticated;
create policy fixture_products on public.products for select to authenticated using (
 business_id=(select p.business_id from public.profiles p where p.id=auth.uid())
);
grant select on public.profiles to authenticated;
insert into public.businesses values
 ('00000000-0000-0000-0000-000000000101',true,'private-a','private-kra-a'),
 ('00000000-0000-0000-0000-000000000102',true,'private-b','private-kra-b');
insert into public.profiles values
 ('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000101','admin',true),
 ('00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000102','admin',true),
 ('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000101','teller',true),
 ('00000000-0000-0000-0000-000000000204','00000000-0000-0000-0000-000000000101','admin',true);
insert into public.platform_admins values ('00000000-0000-0000-0000-000000000205');
insert into public.products values
 ('00000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000101','Soap','Household',120,'bottle','https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/a.jpg','Mild household soap',false,55,10),
 ('00000000-0000-0000-0000-000000000302','00000000-0000-0000-0000-000000000101','Towel','Household',150,'piece','https://unknown.example/image','Cotton towel',false,65,10),
 ('00000000-0000-0000-0000-000000000303','00000000-0000-0000-0000-000000000101','Hidden item','Household',90,'piece',null,'Unlisted',false,23,20),
 ('00000000-0000-0000-0000-000000000304','00000000-0000-0000-0000-000000000102','Book','Stationery',50,'piece',null,'A book',false,30,10);
