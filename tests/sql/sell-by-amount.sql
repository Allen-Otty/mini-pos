\set ON_ERROR_STOP on
create or replace function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000011'::uuid $$;
create or replace function auth.role() returns text language sql as $$ select 'authenticated'::text $$;
create or replace function public.current_business_id() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
insert into public.profiles(id,business_id,role) values(auth.uid(),public.current_business_id(),'admin');
insert into public.products(id,business_id,price,vat_rate,code,name,unit,stock)
 values('00000000-0000-0000-0000-0000000000a1',public.current_business_id(),130,0,'OIL','Oil','litre',50);
do $$
declare b uuid:=public.current_business_id(); u uuid:=auth.uid(); p uuid:='00000000-0000-0000-0000-0000000000a1';
  shift uuid:=gen_random_uuid(); sid uuid; g jsonb; item jsonb; n numeric; amounts numeric[]:=array[10,12.50,12.31]; a numeric; q numeric;
begin
  insert into public.shift_sessions(id,business_id,user_id,status,opening_float) values(shift,b,u,'OPEN',0);
  foreach a in array amounts loop
    q:=round(a/130,3); item:=jsonb_build_object('product_id',p,'qty',q,'amount',a);
    -- register
    sid:=public.process_register_sale(gen_random_uuid(),shift,null,jsonb_build_array(item),'retail',0,
      jsonb_build_array(jsonb_build_object('method','cash','amount',a)),null,a);
    assert (select total from public.sales where id=sid)=a, 'register total';
    assert (select line_total=a and price=130 and qty=q from public.sale_items where sale_id=sid), 'register line';
    -- direct sale (Pochi): exact total, round-up recorded apart
    sid:=public.process_sale(b,u,'RC-P'||a,null,a,0,a,'p'||a,jsonb_build_array(item),'pochi',shift,'ABCDE'||lpad((a*100)::int::text,5,'0'));
    assert (select total=a and mpesa_rounding=ceil(a)-a from public.sales where id=sid), 'pochi rounding';
    -- cash has no rounding
    sid:=public.process_sale(b,u,'RC-C'||a,null,a,0,a,'c'||a,jsonb_build_array(item),'cash',shift,null);
    assert (select mpesa_rounding from public.sales where id=sid)=0, 'cash rounding';
    assert public.quote_payment_cart(b,jsonb_build_array(item))=a, 'quote';
    assert public.capture_payment_quote(b,'k'||a,jsonb_build_array(item),a)=a, 'captured quote';
    -- offline sync
    g:=public.issue_offline_pricing(shift);
    sid:=public.sync_authorized_offline_sale((g->>'id')::uuid,gen_random_uuid(),shift,null,'cash',
      jsonb_build_array(item||jsonb_build_object('version',g->'products'->p::text->>'version')),a,a,0);
    assert (select line_total=a and price=130 from public.sale_items where sale_id=sid), 'offline line';
  end loop;
  -- an amount that does not match the quantity is refused
  begin
    perform public.quote_payment_cart(b,jsonb_build_array(jsonb_build_object('product_id',p,'qty',1,'amount',10)));
    raise exception 'accepted';
  exception when raise_exception then assert sqlerrm<>'accepted'; end;
  -- no amount entry with a discount
  begin
    perform public.process_register_sale(gen_random_uuid(),shift,null,jsonb_build_array(jsonb_build_object('product_id',p,'qty',0.077,'amount',10)),
      'retail',5,'[{"method":"cash","amount":9.50}]',null,9.50);
    raise exception 'accepted';
  exception when raise_exception then assert sqlerrm<>'accepted'; end;
  -- ordinary quantity sales are unchanged
  assert public.quote_payment_cart(b,jsonb_build_array(jsonb_build_object('product_id',p,'qty',0.077)))=10.01, 'unchanged';
end $$;
