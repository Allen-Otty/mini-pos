begin;
do $$
declare
  tenant uuid := '00000000-0000-0000-0000-000000000001';
  cashier uuid := '00000000-0000-0000-0000-000000000081';
  shift_key uuid := '00000000-0000-0000-0000-000000000082';
  pay_key uuid := gen_random_uuid();
begin
  perform set_config('test.cashier',cashier::text,true);
  perform set_config('test.business',tenant::text,true);
  if public.issue_offline_pricing(shift_key) is null then raise exception 'Active business denied'; end if;
  update public.businesses set active=false where id=tenant;
  begin
    perform public.issue_offline_pricing(shift_key);
    raise exception 'Suspended business obtained a grant';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sync_authorized_offline_sale(gen_random_uuid(),gen_random_uuid(),shift_key,null,'cash','[]',1,1,0);
    raise exception 'Suspended business reached sync';
  exception when insufficient_privilege then null;
  end;

  insert into public.payment_ledger(id,business_id,gateway,amount,idempotency_key,request_hash,details)
    values(pay_key,tenant,'mpesa',100,'scope-test-payment','test',
      jsonb_build_object('metadata',jsonb_build_object('initiated_by',cashier,'shift_id',shift_key),'customer_id',null));
  begin
    perform public.record_confirmed_payment_sale(tenant,pay_key,gen_random_uuid(),'PAY-TEST',null,shift_key);
    raise exception 'A payment was reassigned to another cashier';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_confirmed_payment_sale(tenant,pay_key,cashier,'PAY-TEST',null,gen_random_uuid());
    raise exception 'A payment was reassigned to another shift';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_confirmed_payment_sale(tenant,pay_key,cashier,'PAY-TEST',gen_random_uuid(),shift_key);
    raise exception 'A payment was reassigned to another customer';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('service_role','public.record_ledger_payment_sale(uuid,uuid,uuid,text,uuid,uuid)','execute')
     or has_function_privilege('authenticated','public.sync_priced_offline_sale(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric)','execute')
  then raise exception 'Checkout scope can be bypassed'; end if;
end $$;
rollback;
