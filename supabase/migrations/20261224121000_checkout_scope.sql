-- Existing installations already applied the original offline and ledger migrations.
alter function public.issue_offline_pricing(uuid) rename to issue_active_shift_pricing;
alter function public.sync_authorized_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric)
  rename to sync_priced_offline_sale;
alter function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid)
  rename to record_ledger_payment_sale;

revoke all on function public.issue_active_shift_pricing(uuid),
  public.sync_priced_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric),
  public.record_ledger_payment_sale(uuid,uuid,uuid,text,uuid,uuid) from public, anon, authenticated, service_role;

create function public.issue_offline_pricing(p_shift uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.businesses where id=public.current_business_id() and active for share;
  if not found then raise exception 'An active business is required' using errcode='42501'; end if;
  return public.issue_active_shift_pricing(p_shift);
end $$;

create function public.sync_authorized_offline_sale(
  p_grant uuid,p_sale_key uuid,p_shift uuid,p_customer uuid,p_method text,
  p_items jsonb,p_total numeric,p_net numeric,p_tax numeric
) returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.businesses where id=public.current_business_id() and active for share;
  if not found then raise exception 'An active business is required' using errcode='42501'; end if;
  return public.sync_priced_offline_sale(p_grant,p_sale_key,p_shift,p_customer,p_method,p_items,p_total,p_net,p_tax);
end $$;

create function public.record_confirmed_payment_sale(
  p_business uuid,p_payment uuid,p_cashier uuid,p_receipt text,p_customer uuid,p_shift uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare payment public.payment_ledger%rowtype;
begin
  select * into strict payment from public.payment_ledger where id=p_payment and business_id=p_business for update;
  if (payment.details#>>'{metadata,initiated_by}' is not null and
      payment.details#>>'{metadata,initiated_by}' is distinct from p_cashier::text)
     or (payment.details#>>'{metadata,shift_id}' is not null and
      payment.details#>>'{metadata,shift_id}' is distinct from p_shift::text)
     or (payment.details ? 'customer_id' and payment.details->>'customer_id' is distinct from p_customer::text)
  then raise exception 'Payment checkout context does not match' using errcode='42501'; end if;
  if p_shift is not null and p_cashier is not null and not exists (
    select 1 from public.shift_sessions where id=p_shift and business_id=p_business and user_id=p_cashier
  ) then raise exception 'Payment shift belongs to another cashier' using errcode='42501'; end if;
  return public.record_ledger_payment_sale(p_business,p_payment,p_cashier,p_receipt,p_customer,p_shift);
end $$;

revoke all on function public.issue_offline_pricing(uuid),
  public.sync_authorized_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric)
  from public,anon,service_role;
grant execute on function public.issue_offline_pricing(uuid),
  public.sync_authorized_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric) to authenticated;
revoke all on function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.record_confirmed_payment_sale(uuid,uuid,uuid,text,uuid,uuid) to service_role;
