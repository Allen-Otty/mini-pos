-- Non-customer catalog configuration observed in a read-only production audit.
-- Snapshot is test data only; never seed or overwrite a deployed catalog.
begin;
update public.plan_definitions set price_monthly=0,price_yearly=0,max_tellers=0,max_branches=1,max_products=100,flags='{"etims":false,"shifts":true,"scanner":true,"mpesaStk":true,"cashSales":true,"csvExport":false,"customers":true,"invoicing":false,"accounting":false,"multiBranch":false,"scanInvoice":false,"teamAccounts":false,"basicReceipts":true,"profitReports":true,"offlineStorage":true,"prioritySupport":false,"inventoryControl":false,"restaurantKitchen":true,"purchasesSuppliers":false,"advancedStockAlerts":true,"receiptCustomisation":false}'::jsonb where plan='Free';
update public.plan_definitions set price_monthly=999,price_yearly=9999,max_tellers=2,max_branches=1,max_products=null,flags='{"etims":false,"shifts":true,"scanner":true,"mpesaStk":true,"cashSales":true,"csvExport":false,"customers":false,"invoicing":true,"accounting":false,"multiBranch":false,"scanInvoice":true,"teamAccounts":true,"basicReceipts":true,"profitReports":true,"offlineStorage":true,"prioritySupport":true,"inventoryControl":false,"restaurantKitchen":true,"purchasesSuppliers":true,"advancedStockAlerts":true,"receiptCustomisation":true}'::jsonb where plan='Core';
update public.plan_definitions set price_monthly=1999,price_yearly=23988,max_tellers=5,max_branches=3,max_products=null,flags='{"etims":true,"shifts":true,"scanner":true,"mpesaStk":true,"cashSales":true,"csvExport":true,"customers":true,"invoicing":true,"accounting":true,"multiBranch":true,"scanInvoice":true,"teamAccounts":true,"basicReceipts":true,"profitReports":true,"offlineStorage":true,"prioritySupport":true,"inventoryControl":true,"restaurantKitchen":true,"purchasesSuppliers":true,"advancedStockAlerts":true,"receiptCustomisation":true}'::jsonb where plan='Control';
update public.plan_definitions set price_monthly=3999,price_yearly=39990,max_tellers=8,max_branches=5,max_products=null,flags='{"etims":true,"shifts":true,"scanner":true,"mpesaStk":true,"cashSales":true,"csvExport":true,"customers":true,"invoicing":true,"accounting":true,"multiBranch":true,"scanInvoice":true,"teamAccounts":true,"basicReceipts":true,"profitReports":true,"offlineStorage":true,"prioritySupport":true,"inventoryControl":true,"restaurantKitchen":true,"purchasesSuppliers":true,"advancedStockAlerts":true,"receiptCustomisation":true}'::jsonb where plan='Core Group';
update public.plan_definitions set price_monthly=4999,price_yearly=49990,max_tellers=null,max_branches=null,max_products=null,flags='{"etims":true,"shifts":true,"scanner":true,"mpesaStk":true,"cashSales":true,"csvExport":true,"customers":true,"invoicing":true,"accounting":true,"multiBranch":true,"scanInvoice":true,"teamAccounts":true,"basicReceipts":true,"profitReports":true,"offlineStorage":true,"prioritySupport":true,"inventoryControl":true,"restaurantKitchen":true,"purchasesSuppliers":true,"advancedStockAlerts":true,"receiptCustomisation":true}'::jsonb where plan='Control Group';
insert into auth.users values('00000000-0000-0000-0000-000000000041');
insert into public.businesses(id,owner_id) values('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000041');
insert into public.profiles values('00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000051','admin',true);
select set_config('fixture.uid','00000000-0000-0000-0000-000000000041',true);
do $$
declare b uuid:='00000000-0000-0000-0000-000000000051'; u uuid:='00000000-0000-0000-0000-000000000041'; d public.plan_definitions; s jsonb; q jsonb;
begin
 s:=public.current_entitlements();
 if (s->>'max_products')::int<>100 or s->'flags'->'mpesaStk' is distinct from 'true'::jsonb or s->'flags'->'shifts' is distinct from 'true'::jsonb then raise exception 'Configured Free rules not honored'; end if;
 for i in 1..100 loop insert into public.products(business_id) values(b); end loop;
 begin insert into public.products(business_id) values(b);raise exception '101st Free product accepted';exception when insufficient_privilege then null;end;
 insert into public.sales(business_id,payment_method) values(b,'mpesa');
 insert into public.shift_sessions(business_id) values(b);
 for d in select * from public.plan_definitions where plan<>'Free' order by price_monthly loop
 update public.businesses set subscription_plan=d.plan,subscription_status='active',subscription_renews_at=now()+interval '30 days' where id=b;
 s:=public.current_entitlements();
 if s->'flags' is distinct from d.flags or (s->>'max_tellers')::int is distinct from d.max_tellers or (s->>'max_branches')::int is distinct from d.max_branches or (s->>'max_products')::int is distinct from d.max_products then raise exception 'Catalog mismatch %',d.plan;end if;
 q:=public.reserve_subscription_checkout(u,d.plan,'yearly','254712345678','production');
 if (q->>'amount')::numeric is distinct from d.price_yearly then raise exception 'Annual quote mismatch %',d.plan;end if;
 perform set_config('fixture.platform','yes',true);
 perform public.close_subscription_checkout((q->>'payment_id')::uuid,'fixture verified no funds');
 perform set_config('fixture.platform','no',true);
 end loop;
 update public.businesses set subscription_plan='Core',subscription_status='active' where id=b;
 begin insert into public.customers(business_id) values(b);raise exception 'Configured Core customers=false bypass';exception when insufficient_privilege then null;end;
 insert into public.customer_invoices(business_id) values(b);
end $$;
rollback;
