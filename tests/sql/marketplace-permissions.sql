-- Execute after the fixture and the actual proposed catalogue migration.
begin;
insert into marketplace_private.merchant_authorizations values
 ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000201'),
 ('00000000-0000-0000-0000-000000000102','00000000-0000-0000-0000-000000000202');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
insert into public.marketplace_stores values
 ('00000000-0000-0000-0000-000000000101','alpha-shop','Alpha Shop','Nairobi','Demo','254700000001',true);
insert into public.marketplace_listings values
 ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000301',true),
 ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000302',false);
do $$ begin
 begin
  insert into public.marketplace_moderation values ('00000000-0000-0000-0000-000000000101',true);
  raise exception 'Merchant could self-approve';
 exception when insufficient_privilege then null;
 end;
 begin
  insert into public.marketplace_listings values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000304',true);
  raise exception 'Cross-tenant product accepted';
 exception when insufficient_privilege then null;
 end;
 begin
  insert into marketplace_private.merchant_authorizations values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000204');
  raise exception 'Merchant granted operator access';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;

set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 if (select count(*) from public.marketplace_browse_stores())<>0 then raise exception 'Unapproved store exposed'; end if;
 if (select count(*) from public.marketplace_browse_products())<>0 then raise exception 'Unapproved product exposed'; end if;
 begin perform * from public.marketplace_stores; raise exception 'Anon direct table read'; exception when insufficient_privilege then null; end;
 begin perform * from public.marketplace_listings; raise exception 'Anon direct listing read'; exception when insufficient_privilege then null; end;
 begin perform * from marketplace_private.merchant_authorizations; raise exception 'Anon direct operator read'; exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',true);
do $$ begin
 if (select count(*) from public.marketplace_review_store('00000000-0000-0000-0000-000000000101'))<>2 then raise exception 'Review could not inspect selected items'; end if;
end $$;
insert into public.marketplace_moderation values ('00000000-0000-0000-0000-000000000101',true);
reset role;

set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 if (select count(*) from public.marketplace_browse_stores())<>1 then raise exception 'Approved shop not visible'; end if;
 if (select count(*) from public.marketplace_browse_products())<>2 then raise exception 'Unexpected public product count'; end if;
 if (select count(*) from public.marketplace_browse_products(q=>'Soap',store_slug=>'alpha-shop'))<>1 then raise exception 'Search failed'; end if;
 if not exists(select 1 from public.marketplace_browse_products() where name='Soap' and price=120 and photo_url is not null) then raise exception 'Public listing incorrect'; end if;
 if not exists(select 1 from public.marketplace_browse_products() where name='Towel' and price is null and photo_url is null) then raise exception 'Quote or external photo restriction failed'; end if;
 if exists(select 1 from public.marketplace_browse_products() p where to_jsonb(p) ?| array['stock','cost','owner_phone','kra_pin','business_id']) then raise exception 'Private field exposed'; end if;
 if (select count(*) from public.marketplace_browse_products(take=>1,skip=>1))<>1 then raise exception 'Pagination failed'; end if;
end $$;
reset role;

set local role authenticated;
-- Check three distinct denial scenarios: another merchant, teller, and an
-- admin-shaped POS profile without independently provisioned operator access.
do $$ declare uid text; begin
 foreach uid in array array['00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000204'] loop
  perform set_config('request.jwt.claim.sub',uid,true);
  if exists(select 1 from public.marketplace_stores where slug='alpha-shop') then raise exception 'Unauthorized merchant table read'; end if;
  update public.marketplace_stores set name='Unauthorized' where slug='alpha-shop';
  if found then raise exception 'Unauthorized merchant update'; end if;
  delete from public.marketplace_listings where business_id='00000000-0000-0000-0000-000000000101';
  if found then raise exception 'Unauthorized unlisting'; end if;
  if exists(select 1 from public.marketplace_review_store('00000000-0000-0000-0000-000000000101')) then raise exception 'Unauthorized moderation review'; end if;
 end loop;
end $$;
reset role;

update public.products set archived=true where name='Soap';
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin if (select count(*) from public.marketplace_browse_products())<>1 then raise exception 'Archived product leaked'; end if; end $$;
reset role;
update public.businesses set active=false where id='00000000-0000-0000-0000-000000000101';
set local role anon;
do $$ begin
 if exists(select 1 from public.marketplace_browse_stores()) or exists(select 1 from public.marketplace_browse_products()) then raise exception 'Suspended shop exposed'; end if;
end $$;
reset role;
update public.businesses set active=true where id='00000000-0000-0000-0000-000000000101';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
update public.marketplace_stores set published=false where slug='alpha-shop';
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 if exists(select 1 from public.marketplace_browse_stores()) or exists(select 1 from public.marketplace_browse_products()) then raise exception 'Unpublished shop exposed'; end if;
end $$;
reset role;
rollback;
