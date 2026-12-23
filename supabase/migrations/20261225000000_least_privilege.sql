-- TRUNCATE ignores RLS; browser roles never need it, nor REFERENCES/TRIGGER/MAINTAIN.
-- Rollback: supabase/rollback/20261225000000_least_privilege.sql
begin;
do $$
declare extra text := case when current_setting('server_version_num')::int >= 170000 then ', maintain' else '' end;
begin
  execute 'revoke truncate, references, trigger'||extra||' on all tables in schema public from anon, authenticated';
  execute 'alter default privileges in schema public revoke truncate, references, trigger'||extra||' on tables from anon, authenticated';
end $$;
-- Trigger-only function; nobody should call it through the API.
do $$ begin
  if to_regprocedure('public.clear_pending_plan()') is not null then
    revoke all on function public.clear_pending_plan() from public, anon, authenticated;
  end if;
end $$;
commit;
