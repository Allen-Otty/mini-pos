from pathlib import Path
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
