insert into public.sales values ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001',100);
insert into public.payment_ledger(id,business_id,gateway,amount,status,provider_reference,idempotency_key,request_hash) values ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000001','paystack',100,'success','receipt-1','test-key','hash');
select public.reconcile_payment_ledger('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010');
do $$ begin
 if not exists(select 1 from public.payment_ledger where id='00000000-0000-0000-0000-000000000020' and sale_id='00000000-0000-0000-0000-000000000010') then raise exception 'Missing reconciliation'; end if;
end $$;
select public.set_tenant_gateway_enabled('00000000-0000-0000-0000-000000000001','paystack',true);
do $$ begin if exists(select 1 from public.payment_gateway_settings where business_id='00000000-0000-0000-0000-000000000002') then raise exception 'Tenant leakage'; end if; end $$;
