"""Build the one-time upgrade for an existing pre-register POS database."""
from pathlib import Path
root = Path(__file__).resolve().parents[1] / 'supabase'
def body(suffix):
    source = next((root / 'migrations').glob('20261227*register_' + suffix + '.sql')).read_text()
    return source.split('begin;\n',1)[1].rsplit('commit;',1)[0]
def replace_section(source, start, end, replacement):
    a=source.index(start)
    return source[:a]+replacement+source[source.index(end,a):]
locations=body('locations')
locations=replace_section(locations,"  if exists(select 1 from public.shift_sessions where status='OPEN')", "end $$;", "")
locations=replace_section(locations,'create unique index register_one_open_per_cashier','create function public.register_shift_scope', (root/'register-carry-shifts.sql').read_text())
locations=locations.replace("if tg_op='UPDATE' then", """if tg_op='UPDATE' then
    if new.carried_open is distinct from old.carried_open then raise insufficient_privilege; end if;""",1)
locations=locations.replace('  new.branch_id:=p.branch_id;',"""  new.carried_open:=false;
  if exists(select from public.shift_sessions h where h.business_id=new.business_id and h.user_id=new.user_id and h.status='OPEN') then
    raise exception 'Resume the existing shift first' using errcode='23505';
  end if;
  new.branch_id:=p.branch_id;""")
# Preserve current access policies for unrelated finance and purchasing modules.
locations=replace_section(locations,'-- Only active tenant managers','-- Prevent deleting a location','')
locations=locations.split('-- Finance and supplier records')[0]
# Preserve open inventory counts. Install the count index with the counts upgrade later.
recovery=replace_section(body('recovery'),'create unique index stock_count_open_per_location','revoke delete,truncate','')
print("""begin;
set local lock_timeout='3s';
lock table public.shift_sessions, public.sales, public.sale_items, public.products in share row exclusive mode;
""",(root/'register-backup.sql').read_text(),locations,body('finance'),recovery,
      "notify pgrst, 'reload schema';\ncommit;",sep='\n')
