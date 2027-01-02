from pathlib import Path
import subprocess,sys
def read(p):return Path(p).read_text()
def inner(p):return read(p).split('\nbegin;\n',1)[1].rsplit('\ncommit;',1)[0]
fixture='\n'.join(l for l in read('tests/sql/marketplace-fixture.sql').splitlines() if not l.startswith('create role '))
fixture+="""\nalter table public.platform_admins add column is_primary_owner boolean default true;
alter table public.products add column track_lots boolean default false,add column track_serials boolean default false,add column item_type text default 'product';
create table public.audit_log(id uuid primary key default gen_random_uuid(),business_id uuid,actor_id uuid,actor_role text,action text not null,target_table text,target_id text,details jsonb,created_at timestamptz default now());
"""
fixture+='\n'.join(read('supabase/marketplace-'+x+'.sql') for x in ['phase1','admin-operations','experience'])
migration=inner('supabase/marketplace-admission.sql')
test=read('tests/sql/market-admission.sql').split('\nbegin;')[1].split('\nrollback;')[0]
print(fixture+'\nbegin;\n'+migration+test+"""
rollback;
do $$ begin
 assert to_regprocedure('public.market_queue()') is null;
 assert to_regclass('marketplace_private.blocks') is null;
 assert has_table_privilege('authenticated','marketplace_listings','insert');
end $$;
"""+read('supabase/marketplace-admission.sql')+read('tests/sql/market-admission.sql'))

# Rehearse checkout and the #47 batch together, then roll the whole upgrade back.
print("""
create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean);
create table public.branches(id uuid primary key,business_id uuid,active boolean);
alter table public.profiles add column branch_id uuid;
create table public.branch_stock(business_id uuid,product_id uuid,branch_id uuid,qty numeric,updated_at timestamptz);
create function public.register_transit_qty(uuid,uuid) returns numeric language sql as $$select 0$$;
create schema storage;
create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);
grant select on public.products,public.businesses to service_role;
""")
loc=read('supabase/migrations/20261227010000_register_locations.sql')
print(loc[loc.index('create function public.register_available_qty'):loc.index('create function public.register_stock')])
# Test the actual generated batch both clean and over the partially installed
# discovery schema. Do not run a scheduler or connect to external storage.
batch=subprocess.check_output([sys.executable,'scripts/issue47-sql.py','market'],text=True)
print(batch)
print("""
alter table public.products add column gallery jsonb, add column was_price numeric(12,2),
 add column offer_ends timestamptz, add column size_guide text;
create function public.marketplace_extras(ids uuid[]) returns setof jsonb language sql as $$select '{}'::jsonb$$;
create function public.marketplace_offers() returns setof jsonb language sql as $$select '{}'::jsonb$$;
create function public.expire_offers() returns void language sql as $$select null::void$$;
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant insert on storage.objects to authenticated;
""")
print(batch.rsplit('rollback;',1)[0])
print(test.split(' assert exists(select from public.marketplace_browse_products')[0]+' end $$; reset role;')
print(read('tests/sql/market-buyer.sql'))
print("""rollback;
do $$ begin
 assert to_regclass('public.marketplace_orders') is null;
 assert to_regclass('marketplace_private.coins') is null;
 assert to_regprocedure('public.market_queue()') is not null;
end $$;""")
