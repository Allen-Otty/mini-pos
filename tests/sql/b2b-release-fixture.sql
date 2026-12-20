-- Only for the isolated CI database. The real POS receive_stock must separately be exercised on staging.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to anon,authenticated,service_role;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
create table public.businesses(id uuid primary key,name text,active boolean);
create table public.profiles(id uuid primary key,business_id uuid,role text,active boolean);
create table public.platform_admins(user_id uuid primary key,is_primary_owner boolean);
create table public.products(id uuid primary key,business_id uuid,name text,stock numeric,reorder_level numeric default 0,archived boolean default false,track_lots boolean default false,track_serials boolean default false,item_type text default 'product');
create table public.suppliers(id uuid primary key default gen_random_uuid(),business_id uuid,name text,phone text);
create table public.purchase_orders(id uuid primary key default gen_random_uuid(),business_id uuid,ref_no text,supplier_id uuid,supplier_name text,supplier_phone text,invoice_no text,status text,payment_status text,total_amount numeric,paid_amount numeric,due_date date,items jsonb,notes text,source text,created_by uuid);
create table public.audit_log(business_id uuid,actor_id uuid,actor_role text,action text,details jsonb);
create function public.current_business_id() returns uuid language sql stable security definer set search_path='' as $$ select business_id from public.profiles where id=auth.uid() $$;
create function public.receive_stock(bid uuid,lines jsonb,po uuid) returns void language plpgsql security definer set search_path='' as $$
declare x jsonb;
begin
 if public.current_business_id() is distinct from bid then raise exception 'tenant mismatch'; end if;
 for x in select value from jsonb_array_elements(lines) loop
 update public.products set stock=stock+(x->>'qty')::numeric where business_id=bid and id=(x->>'product_id')::uuid;
 if not found then raise exception 'product mismatch'; end if;
 end loop;
end $$;
insert into public.businesses values ('00000000-0000-0000-0000-000000000101','Seller',true),('00000000-0000-0000-0000-000000000102','Buyer',true),('00000000-0000-0000-0000-000000000103','Other',true);
insert into public.profiles values ('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000101','admin',true),('00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000102','admin',true),('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000103','admin',true);
insert into auth.users select id,id::text||'@example.test',now() from public.profiles;
insert into public.platform_admins values ('00000000-0000-0000-0000-000000000204',true);
insert into public.products(id,business_id,name,stock,reorder_level) values ('00000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000101','Soap',20,5),('00000000-0000-0000-0000-000000000302','00000000-0000-0000-0000-000000000102','Soap',0,10);
