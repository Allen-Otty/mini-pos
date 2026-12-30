begin;
create trigger marketplace_order_stock before insert or update of status on public.marketplace_orders for each row execute function marketplace_private.order_stock();
insert into public.products(id,business_id,price,vat_rate,code,name,unit,stock) values('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000001',100,0,'WEB','Online product','piece',10);
insert into public.branch_stock(business_id,branch_id,product_id,qty) values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000031',4);
insert into public.marketplace_stores(business_id) values('00000000-0000-0000-0000-000000000001');
insert into public.marketplace_listing_reviews select business_id,id,true,marketplace_private.catalogue_fingerprint(name,category,description,photo_url) from public.products where code='WEB';
do $$
declare b uuid:='00000000-0000-0000-0000-000000000001';p uuid:='00000000-0000-0000-0000-000000000031';branch uuid:='00000000-0000-0000-0000-000000000101';main_order uuid;branch_order uuid;sale uuid;
begin
 insert into public.marketplace_orders(business_id,items) values(b,jsonb_build_array(jsonb_build_object('product_id',p,'quantity',5))) returning id into main_order;
 assert marketplace_private.location_reserved(b,p,null)=5,'main reservation';
 assert not marketplace_private.stock_covers(b,jsonb_build_array(jsonb_build_object('product_id',p,'quantity',2)),null,true),'main holds exclude branch allocations';
 insert into public.sales(business_id,cashier_id,total) values(b,'00000000-0000-0000-0000-000000000011',200) returning id into sale;
 begin
  insert into public.sale_items(sale_id,product_id,qty,price,line_total) values(sale,p,2,100,200);
  raise exception 'POS consumed held main stock' using errcode='XX000';
 exception when raise_exception then assert sqlerrm like 'Insufficient stock at register location%',sqlerrm;end;
 update public.marketplace_stores set branch_id=branch where business_id=b;
 insert into public.marketplace_orders(business_id,items) values(b,jsonb_build_array(jsonb_build_object('product_id',p,'quantity',3))) returning id into branch_order;
 assert (select branch_id from public.marketplace_orders where id=main_order) is null,'existing order location changed';
 assert (select branch_id from public.marketplace_orders where id=branch_order)=branch,'branch order snapshot';
 assert marketplace_private.location_reserved(b,p,branch)=3,'branch reservation';
 insert into public.sales(business_id,cashier_id,total) values(b,'00000000-0000-0000-0000-000000000012',200) returning id into sale;
 begin
  insert into public.sale_items(sale_id,product_id,qty,price,line_total) values(sale,p,2,100,200);
  raise exception 'POS consumed held branch stock' using errcode='XX000';
 exception when raise_exception then assert sqlerrm like 'Insufficient stock at register location%',sqlerrm;end;
 update public.marketplace_orders set status='paid' where id=branch_order;
 assert (select stock_state from public.marketplace_orders where id=branch_order)='deducted','branch payment deduction';
 assert (select qty from public.branch_stock where product_id=p and branch_id=branch)=1,'branch allocation deduction';
 assert (select stock from public.products where id=p)=7,'one aggregate deduction';
 update public.marketplace_orders set status='paid' where id=branch_order;
 assert (select stock from public.products where id=p)=7,'duplicate paid update';
 update public.marketplace_orders set status='paid' where id=main_order;
 assert (select stock from public.products where id=p)=2,'main and branch synchronization';
 begin update public.marketplace_orders set branch_id=null where id=branch_order;raise exception 'order location changed' using errcode='XX000';exception when raise_exception then assert sqlerrm='Order fulfilment location is immutable',sqlerrm;end;
 begin update public.marketplace_stores set branch_id='00000000-0000-0000-0000-000000000102' where business_id=b;raise exception 'foreign fulfilment branch' using errcode='XX000';exception when insufficient_privilege then null;end;
end $$;
rollback;
