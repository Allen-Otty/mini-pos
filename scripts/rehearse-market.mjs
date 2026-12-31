// Generate only. Pipe into psql -X -v ON_ERROR_STOP=1 on an approved isolated staging clone.
import {readFileSync} from 'node:fs';
const files=['checkout','reservations','issues','location-stock','paystack'];
const migrations=files.map(name=>{
 const source=readFileSync(new URL('../supabase/marketplace-'+name+'.sql',import.meta.url),'utf8');
 if(!/^begin;$/mi.test(source)||!/^commit;\s*$/i.test(source.slice(source.lastIndexOf('commit;')))||source.match(/^commit;/gmi)?.length!==1)throw Error(name);
 return source.replace(/^begin;$/mi,'').replace(/^commit;\s*$/im,'');
});
console.log(`begin;
do $$
begin
 if to_regprocedure('public.market_queue()') is null then
  raise exception 'Rehearse and install store admission before optional checkout';
 end if;
 if to_regprocedure('public.register_available_qty(uuid,uuid,uuid,numeric)') is null
 or to_regclass('public.branches') is null then
  raise exception 'Register location migrations are required before marketplace stock';
 end if;
 if to_regclass('public.marketplace_orders') is not null then
  raise exception 'Expected a pre-checkout staging baseline';
 end if;
end $$;
`+migrations.join('\n')+'\nset constraints all immediate;\nrollback;');
