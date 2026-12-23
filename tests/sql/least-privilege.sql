\set ON_ERROR_STOP 1
do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; create role authenticated; end if; end $$;
create table public.lp_a(id int); grant all on public.lp_a to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
\i supabase/migrations/20261225000000_least_privilege.sql
create table public.lp_b(id int);
do $$ begin
  assert not has_table_privilege('anon','public.lp_a','TRUNCATE') and not has_table_privilege('authenticated','public.lp_b','TRUNCATE'), 'truncate revoked';
  assert not has_table_privilege('authenticated','public.lp_a','TRIGGER') and not has_table_privilege('anon','public.lp_b','REFERENCES'), 'ddl revoked';
  assert has_table_privilege('authenticated','public.lp_a','SELECT') and has_table_privilege('authenticated','public.lp_b','INSERT'), 'dml preserved';
end $$;
\i supabase/rollback/20261225000000_least_privilege.sql
do $$ begin assert has_table_privilege('anon','public.lp_a','TRUNCATE'), 'rollback'; end $$;
