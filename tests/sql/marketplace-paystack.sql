begin;
do $$
declare o public.marketplace_orders; a public.marketplace_payment_attempts;
begin
 select * into strict o from public.marketplace_orders where id not in (select order_id from public.marketplace_payment_attempts) limit 1;
 insert into public.marketplace_payment_destinations(business_id,enabled,account_ref,notification_id,is_live,provider)
 values(o.business_id,true,'merchant-A','00000000-0000-4000-8000-000000000199',false,'paystack')
 on conflict(business_id) do update set enabled=true,account_ref=excluded.account_ref,notification_id=excluded.notification_id,is_live=false,provider='paystack';
 insert into public.marketplace_payment_attempts(order_id,business_id,amount,account_ref,notification_id,is_live)
 values(o.id,o.business_id,125.50,'merchant-A','00000000-0000-4000-8000-000000000199',false) returning * into a;
 assert a.provider='paystack';
 update public.marketplace_payment_destinations set provider='pesapal' where business_id=o.business_id;
 assert (select provider from public.marketplace_payment_attempts where id=a.id)='paystack';
end $$;
rollback;
