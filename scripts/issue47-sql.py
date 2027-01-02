"""Emit SQL for review. Does not connect to a database. Rehearsals roll back by default."""
import argparse
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'supabase'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('part', choices=['market', 'pricing', 'all'])
parser.add_argument('--commit', action='store_true', help='emit COMMIT instead of ROLLBACK for an approved installation')
args = parser.parse_args()

def include(name):
    sql = (root / (name+'.sql')).read_text()
    before, start, body = sql.partition('begin;')
    body, end, tail = body.rpartition('commit;')
    if not start or not end or tail.strip() or 'commit;' in body or 'begin;' in body:
        raise ValueError('Unexpected transaction boundaries in '+name)
    return '-- '+name+'\n'+before+body

parts = []
if args.part in ('market','all'):
    parts.append("""do $$ begin
 if to_regprocedure('public.market_queue()') is null or
    to_regprocedure('public.register_available_qty(uuid,uuid,uuid,numeric)') is null then
   raise exception 'Install and verify admission and register locations first';
 end if;
 if to_regclass('public.marketplace_orders') is not null then
   raise exception 'Checkout exists. Compare installed definitions before any upgrade';
 end if;
end $$;""")
    parts.extend(include('marketplace-'+name) for name in ('checkout','reservations','issues','location-stock','paystack'))
    parts.append(include('migrations/20270101000000_product_options'))
    parts.extend(include('market-'+name) for name in ('media','discovery','buyer'))
if args.part in ('pricing','all'):
    parts.append(include('amount-pricing'))
print("begin;\nset local lock_timeout='5s';")
print(*parts, sep='\n')
print('commit;' if args.commit else 'rollback;')
