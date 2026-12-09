create or replace function public.update_payment_record(p_id uuid,p_patch jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.payment_ledger%rowtype; d jsonb;
begin
 select * into strict r from public.payment_ledger where id=p_id for update;
 if r.status='success' then return r.details; end if;
 d:=r.details || (p_patch - array['id','gateway','amount','currency','metadata','internal_sale_id','internal_receipt_no']);
 if d->>'status'='success' and (nullif(d->>'receipt_reference','') is null or (d->>'amount_paid')::numeric is distinct from r.amount) then raise exception 'Invalid confirmation'; end if;
 update public.payment_ledger set details=d,status=d->>'status',provider_reference=nullif(d->>'receipt_reference','') where id=p_id;
 return d;
end; $$;
revoke all on function public.update_payment_record(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.update_payment_record(uuid,jsonb) to service_role;
