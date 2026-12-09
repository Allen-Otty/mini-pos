create role anon; create role authenticated; create role service_role;
create table public.businesses(id uuid primary key);
create table public.sales(id uuid primary key,business_id uuid references public.businesses(id),total numeric);
insert into public.businesses values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
