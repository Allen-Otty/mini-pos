-- Disposable commerce fixture with register stock, experience and admission installed.
-- Seed identities from marketplace-fixture.sql. Never run against customer data.
begin;
delete from public.marketplace_moderation where business_id='00000000-0000-0000-0000-000000000101';
insert into public.marketplace_stores(business_id,name,slug,town,whatsapp,published)
values('00000000-0000-0000-0000-000000000101','Fixture','fixture-store','Town','254700000001',true)
on conflict(business_id) do update set slug='fixture-store',town='Town',published=true;
set local role authenticated;
do $$
declare
 shop uuid:='00000000-0000-0000-0000-000000000101';
 item uuid:='00000000-0000-0000-0000-000000000301';
 admin_id text:='00000000-0000-0000-0000-000000000201';
 owner_id text:='00000000-0000-0000-0000-000000000205';
 actor text;
begin
 foreach actor in array array['00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000203'] loop
  perform set_config('request.jwt.claim.sub',actor,true);
  begin
   perform public.market_action(shop,'Publish',array[item],'',true);
   raise exception 'Foreign admin or teller published';
  exception when insufficient_privilege then null; end;
 end loop;
 perform set_config('request.jwt.claim.sub',admin_id,true);
 perform public.market_action(shop,'Publish',array[item],'',true);
 perform public.market_action(shop,'Submit');
 begin
  perform public.market_action(shop,'Approve','{}','Self approval');
  raise exception 'Shop approved itself';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 perform public.market_action(shop,'Approve','{}','Profile checked');
 assert exists(select from public.marketplace_browse_products('','fixture-store') where product_id=item);
 perform public.market_action(shop,'Suspend','{}','Complaint received');
 assert not exists(select from public.marketplace_browse_products('','fixture-store'));
 perform public.market_action(shop,'Restore','{}','Complaint resolved');
 perform public.market_action(shop,'Take down',array[item],'Prohibited');
 assert not exists(select from public.marketplace_browse_products('','fixture-store') where product_id=item);
 perform set_config('request.jwt.claim.sub',admin_id,true);
 perform public.market_action(shop,'Unpublish',array[item]);
 begin
  perform public.market_action(shop,'Publish',array[item],'',true);
  raise exception 'Takedown bypassed';
 exception when raise_exception then assert sqlerrm='Product taken down'; end;
end $$;
rollback;
