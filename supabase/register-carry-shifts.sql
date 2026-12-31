-- Preserve every pre-existing shift ID. No closing balance is inferred.
alter table public.shift_sessions add column carried_open boolean not null default false;
do $carry$
declare s record; tid uuid;
begin
 for s in select h.id,h.business_id,p.branch_id
  from public.shift_sessions h join public.profiles p on p.id=h.user_id and p.business_id=h.business_id and p.active
  where h.status='OPEN' and (p.branch_id is null or exists(select from public.branches b
    where b.id=p.branch_id and b.business_id=h.business_id and b.active))
 loop
  insert into public.register_tills(business_id,branch_id,name)
   values(s.business_id,s.branch_id,'Existing shift '||s.id::text) returning id into tid;
  update public.shift_sessions set till_id=tid,branch_id=s.branch_id,carried_open=true where id=s.id;
 end loop;
 -- Unmatched historical shifts stay unassigned and cannot accept register sales.
 if exists(select from public.shift_sessions h join register_reconciliation.shift_sessions r using(id)
  where (to_jsonb(h)-'carried_open'-'branch_id'-'till_id') is distinct from to_jsonb(r)) then
  raise exception 'Legacy shift details changed';
 end if;
end $carry$;
create unique index register_one_open_per_cashier on public.shift_sessions(business_id,user_id)
 where status='OPEN' and not carried_open and till_id is not null;
