-- Digital payment sales are created by the ledger finalizer. Authenticated tills
-- can record cash, card-terminal, credit and manually verified Pochi receipts.
alter function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)
  rename to process_priced_sale;
revoke all on function public.process_priced_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)
  from public,anon,authenticated;

create function public.process_sale(
  p_business_id uuid, p_cashier_id uuid, p_receipt_no text, p_customer_id uuid,
  p_subtotal_excl_vat numeric, p_vat_total numeric, p_total numeric, p_offline_uuid text, p_items jsonb,
  p_payment_method text default 'cash', p_shift_id uuid default null, p_mpesa_receipt_no text default null
) returns uuid language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null or p_cashier_id is distinct from auth.uid()
       or p_business_id is distinct from public.current_business_id() then
      raise exception 'Invalid sale scope' using errcode='42501';
    end if;
    if coalesce(p_payment_method,'cash') not in ('cash','card','credit','pochi')
       or coalesce(p_offline_uuid,'') ~ '^(payment|authorized):'
       or (p_payment_method is distinct from 'pochi' and p_mpesa_receipt_no is not null) then
      raise exception 'Use the payment ledger to record digital payments' using errcode='42501';
    end if;
    if p_payment_method='pochi' then
      if coalesce(p_mpesa_receipt_no,'') !~ '^[A-Z0-9]{10}$' then
        raise exception 'Invalid Pochi reference' using errcode='22023';
      end if;
      perform pg_advisory_xact_lock(hashtextextended(p_business_id::text || ':pochi:' || p_mpesa_receipt_no,0));
      if exists (select 1 from public.sales where business_id=p_business_id and mpesa_receipt_no=p_mpesa_receipt_no
        and (p_offline_uuid is null or offline_uuid is distinct from p_offline_uuid)) then
        raise exception 'Pochi reference was already recorded' using errcode='23505';
      end if;
    end if;
  end if;
  return public.process_priced_sale(p_business_id,p_cashier_id,p_receipt_no,p_customer_id,
    p_subtotal_excl_vat,p_vat_total,p_total,p_offline_uuid,p_items,p_payment_method,p_shift_id,p_mpesa_receipt_no);
end $$;

revoke all on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)
  from public,anon;
grant execute on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb,text,uuid,text)
  to authenticated,service_role;

-- Keep application sale mutations behind the authoritative RPCs and the ledger.
revoke insert, update, delete, truncate on public.sales, public.sale_items from public, anon, authenticated;

-- The previous live constraint predates card terminals, credit and Pochi.
alter table public.sales drop constraint if exists sales_payment_method_check;
alter table public.sales add constraint sales_payment_method_check
  check (payment_method in ('cash','card','credit','pochi','mpesa','kcb','paystack','airtel'));

-- Older installations also expose an eight-argument overload.
do $$
begin
  if to_regprocedure('public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb)') is not null then
    execute 'revoke all on function public.process_sale(uuid,uuid,text,uuid,numeric,numeric,numeric,text,jsonb) from public,anon,authenticated';
  end if;
end $$;
