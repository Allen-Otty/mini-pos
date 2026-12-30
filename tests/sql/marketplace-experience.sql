-- Run after the complete disposable commerce fixture and Experience migrations.
begin;
alter table public.products add column track_lots boolean default false,add column track_serials boolean default false;
update public.products set track_lots=true where id='00000000-0000-0000-0000-000000000302';
insert into public.platform_active_business values('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000102'),('00000000-0000-0000-0000-000000000205','00000000-0000-0000-0000-000000000101');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
do $$ declare before_stock numeric; r jsonb; begin
 r:=public.marketplace_merchant_readiness();
 assert public.current_business_id()='00000000-0000-0000-0000-000000000101'::uuid,'ordinary merchant gained a platform workspace override';
 assert (select price_core from public.platform_payment_destination)=100,'public subscription instructions unavailable';
 assert (select count(*) from public.platform_settings)=0,'merchant read private platform settings';
 begin perform paystack_secret_key from public.platform_settings;raise exception 'Client could read stored credentials' using errcode='XX000';exception when insufficient_privilege then null;end;
 assert r->>'operator_authorized'='true','verified operator readiness';
 begin perform public.marketplace_publish_products(array['00000000-0000-0000-0000-000000000302'::uuid],true);raise exception 'tracked product published without fulfilment' using errcode='XX000';exception when raise_exception then assert sqlerrm like 'Lot/serial products require%',sqlerrm;end;
 assert (select status from public.marketplace_my_listing_statuses(array['00000000-0000-0000-0000-000000000302'::uuid]))='POS only — lot/serial fulfilment','tracked status must be clear';
 select stock into before_stock from public.products where id='00000000-0000-0000-0000-000000000303';
 perform public.marketplace_publish_products(array['00000000-0000-0000-0000-000000000303'::uuid],true);
 perform public.marketplace_publish_products(array['00000000-0000-0000-0000-000000000303'::uuid],true);
 assert (select count(*) from public.marketplace_listings where product_id='00000000-0000-0000-0000-000000000303')=1,'idempotent listing';
 assert (select stock from public.products where id='00000000-0000-0000-0000-000000000303')=before_stock,'publishing must not mutate stock';
 begin
  perform public.marketplace_publish_products(array['00000000-0000-0000-0000-000000000303'::uuid,'00000000-0000-0000-0000-000000000304'::uuid],false);
  raise exception 'cross tenant batch accepted' using errcode='XX000';
 exception when insufficient_privilege then null; end;
 assert exists(select 1 from public.marketplace_listings where product_id='00000000-0000-0000-0000-000000000303'),'cross tenant batch must be atomic';
 perform public.marketplace_publish_products(array['00000000-0000-0000-0000-000000000303'::uuid],false);
 assert not exists(select 1 from public.marketplace_listings where product_id='00000000-0000-0000-0000-000000000303'),'unpublish';
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000204',true);
do $$ begin
 assert (public.marketplace_merchant_readiness()->>'operator_authorized')='false','approval must not authorize operator';
 begin perform public.marketplace_publish_products(array['00000000-0000-0000-0000-000000000303'::uuid],true);raise exception 'unverified operator accepted' using errcode='XX000';exception when insufficient_privilege then null;end;
 assert (select count(*) from public.dogo_revenue_channels)=0,'merchant must not read owner controls';
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',true);
update public.dogo_revenue_channels set enabled=true where channel='promoted_listings';
insert into public.dogo_sponsorships(business_id,product_id,headline,channel,starts_at,ends_at,enabled) values('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000301','Sponsored soap','promoted_listings',now()-interval '1 day',now()+interval '1 day',true);
do $$ begin
 begin update public.dogo_revenue_channels set enabled=true where channel='payment_commissions';raise exception 'commission activated' using errcode='XX000';exception when check_violation then null;end;
 begin update public.dogo_revenue_channels set enabled=true where channel='analytics_reports';raise exception 'analytics sale activated' using errcode='XX000';exception when check_violation then null;end;
 begin perform public.dogo_market_insights();raise exception 'unapproved report export' using errcode='XX000';exception when insufficient_privilege then null;end;
end $$;
update public.dogo_revenue_channels set enabled=true,approval_reference='Isolated fixture agreement only' where channel='analytics_reports';
do $$ begin assert public.dogo_market_insights()->'cohorts'='[]'::jsonb,'sparse cohorts must be suppressed';end $$;
reset role;
insert into public.platform_admins(user_id,is_primary_owner) values('00000000-0000-0000-0000-000000000299',false);
insert into public.profiles(id,business_id,role,active) values('00000000-0000-0000-0000-000000000299','00000000-0000-0000-0000-000000000101','admin',true);
insert into public.platform_active_business values('00000000-0000-0000-0000-000000000299','00000000-0000-0000-0000-000000000102');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000299',true);
set local role authenticated;
do $$ begin
 assert (select count(*) from public.platform_settings)=0,'delegated admin read platform secrets';
 assert public.current_business_id()='00000000-0000-0000-0000-000000000101'::uuid,'delegated admin gained a platform workspace override';
 assert not public.is_platform_admin(),'delegated admin retained global platform privileges';
 assert (select price_core from public.platform_payment_destination)=100,'delegated admin cannot see receiving instructions';
end $$;
reset role;
-- A complete synthetic cohort verifies aggregation without exposing identities.
do $$ declare n int;j int;b uuid;u uuid;p uuid;oid uuid;begin
 for n in 1..10 loop
  b:=md5('report-business-'||n)::uuid;u:=md5('report-user-'||n)::uuid;p:=md5('report-product-'||n)::uuid;
  insert into public.businesses(id,active) values(b,true);
  insert into public.profiles(id,business_id,role,active) values(u,b,'admin',true);
  insert into marketplace_private.merchant_authorizations values(b,u);
  insert into public.products(id,business_id,name,category,price,unit,description,stock) values(p,b,'Aggregate fixture','Household',100,'piece','Synthetic fixture',100);
  insert into public.marketplace_stores(business_id,slug,name,town,whatsapp,published) values(b,'report-shop-'||n,'Report shop','Fixture region','254712345678',true);
  insert into public.marketplace_moderation values(b,true);
  insert into public.marketplace_listings values(b,p,true);
  insert into public.marketplace_listing_reviews select business_id,id,true,marketplace_private.catalogue_fingerprint(name,category,description,photo_url),now() from public.products where id=p;
  for j in 1..2 loop
   insert into public.marketplace_orders(business_id,store_slug,store_name,token_hash,request_hash,customer_name,phone,fulfillment,items,subtotal,delivery_fee,total)
   values(b,'report-shop-'||n,'Report shop',md5('report-order-'||n||'-'||j)||md5('report-token-'||n||'-'||j),'fixture','Synthetic buyer','254712345678','pickup',jsonb_build_array(jsonb_build_object('product_id',p,'quantity',1,'unit_price',100)),100,0,100) returning id into oid;
   update public.marketplace_orders set status='paid',receipt='report-receipt-'||n||'-'||j where id=oid;
  end loop;
 end loop;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',true);
do $$ declare report jsonb;row jsonb;begin
 report:=public.dogo_market_insights();assert jsonb_array_length(report->'cohorts')=1,'eligible aggregate cohort';row:=report->'cohorts'->0;
 assert (row->>'merchants')::int=10 and (row->>'orders')::int=20,'cohort thresholds';
 assert (row->>'merchandise_gmv_kes_rounded')::numeric=2000,'rounded merchandise GMV';
 assert not(row ?| array['business_id','product_id','customer_name','buyer_id','phone','address','receipt']),'report identifiers exposed';
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
do $$ begin begin perform public.dogo_market_insights();raise exception 'merchant report export' using errcode='XX000';exception when insufficient_privilege then null;end;end $$;
reset role;
-- Make public eligibility explicit, independently of prior tests' suspension state.
update public.businesses set active=true where id='00000000-0000-0000-0000-000000000101';
update public.marketplace_stores set published=true where business_id='00000000-0000-0000-0000-000000000101';
update public.marketplace_moderation set approved=true where business_id='00000000-0000-0000-0000-000000000101';
update public.marketplace_listing_reviews r set approved=true,fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url) from public.products p where p.id=r.product_id and p.business_id=r.business_id;
set local role anon;
do $$ declare rows jsonb;begin
 rows:=public.dogo_sponsored_products('Soap');assert jsonb_array_length(rows)=1,'approved sponsor visible';
 assert not (rows->0 ?| array['business_id','cost','stock','account_ref','owner_phone']),'private sponsor data exposed';
 assert jsonb_array_length(public.dogo_sponsored_products('no-such-category'))=0,'context filter';
 begin perform * from public.dogo_sponsorships;raise exception 'anonymous campaign table read' using errcode='XX000';exception when insufficient_privilege then null;end;
end $$;
reset role;
update public.marketplace_moderation set approved=false where business_id='00000000-0000-0000-0000-000000000101';
set local role anon;
do $$ begin assert public.dogo_sponsored_products()='[]'::jsonb,'sponsorship must never bypass moderation';end $$;
reset role;
rollback;
