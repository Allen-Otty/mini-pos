\set biz '00000000-0000-0000-0000-000000000101'
\set operator '00000000-0000-0000-0000-000000000201'
\set moderator '00000000-0000-0000-0000-000000000205'
\set item '00000000-0000-0000-0000-000000000301'
set role authenticated;
select set_config('request.jwt.claim.sub',:'moderator',false);
select public.marketplace_admin_authorize(:'biz',:'operator'||'@example.test',true,'Verified fixture operator');
select public.marketplace_admin_draft(:'biz','alpha-shop','Alpha Shop','Luanda','254700000001','Verified fixture shop');
select set_config('request.jwt.claim.sub',:'operator',false);
insert into public.marketplace_listings values (:'biz',:'item',true);
update public.marketplace_stores set published=true where business_id=:'biz';
do $$ begin
 begin perform public.marketplace_admin_review('00000000-0000-0000-0000-000000000101',true,'Unauthorized attempt'); raise exception 'unexpected success' using errcode='XX000';
 exception when raise_exception then null; end;
end $$;
select set_config('request.jwt.claim.sub',:'moderator',false);
do $$ begin
 begin perform public.marketplace_admin_review('00000000-0000-0000-0000-000000000101',true,'Unreviewed item attempt'); raise exception 'unexpected success' using errcode='XX000';
 exception when raise_exception then null; end;
end $$;
select public.marketplace_listing_review(:'biz',:'item',true,'Reviewed fixture item');
select public.marketplace_admin_review(:'biz',true,'Verified fixture store');
do $$ begin
 if (public.marketplace_admin_overview()->'totals'->>'published')::int<>1 then raise exception 'Incorrect store total'; end if;
end $$;
reset role;
set role anon;
do $$ begin
 if (select count(*) from public.marketplace_browse_products())<>1 then raise exception 'Approved item not shown'; end if;
end $$;
reset role;
update public.products set description='Changed after approval' where id=:'item';
set role anon;
do $$ begin
 if exists(select 1 from public.marketplace_browse_products()) then raise exception 'Changed item bypassed review'; end if;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub',:'moderator',false);
select public.marketplace_admin_authorize(:'biz',:'operator'||'@example.test',false,'Revoked fixture operator');
reset role;
do $$ begin
 if (select published from public.marketplace_stores limit 1) then raise exception 'Revoked store still published'; end if;
 if (select count(*) from public.audit_log)<5 then raise exception 'Missing audit entries'; end if;
end $$;
