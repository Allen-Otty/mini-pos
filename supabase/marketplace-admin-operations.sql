-- Apply only after marketplace-phase1.sql and permission-matrix review.
begin;
create table public.marketplace_listing_reviews(
 business_id uuid not null,product_id uuid not null,approved boolean not null default false,
 fingerprint text not null,reviewed_at timestamptz not null default now(),
 primary key(business_id,product_id),
 foreign key(business_id,product_id) references public.marketplace_listings(business_id,product_id) on delete cascade
);
alter table public.marketplace_listing_reviews enable row level security;
revoke all on public.marketplace_listing_reviews from public,anon,authenticated;
create function marketplace_private.catalogue_fingerprint(n text,c text,d text,photo text)
returns text language sql immutable set search_path='' as $$ select md5(jsonb_build_array(n,c,d,photo)::text) $$;
revoke all on function marketplace_private.catalogue_fingerprint(text,text,text,text) from public,anon,authenticated;
create function marketplace_private.listing_review(p_business uuid,p_product uuid,p_approve boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare fp text;
begin
 if not marketplace_private.moderator() then raise exception 'Platform administrators only'; end if;
 if p_approve is null or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Review reason required'; end if;
 select marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url) into fp from public.products p
 join public.marketplace_listings l on l.product_id=p.id and l.business_id=p.business_id
 where l.business_id=p_business and l.product_id=p_product and not p.archived for update of l,p;
 if not found then raise exception 'Product unlisted or archived'; end if;
 insert into public.marketplace_listing_reviews values(p_business,p_product,p_approve,fp,now()) on conflict(business_id,product_id)
 do update set approved=excluded.approved,fingerprint=excluded.fingerprint,reviewed_at=excluded.reviewed_at;
 insert into public.audit_log(business_id,actor_id,actor_role,action,details) values(p_business,auth.uid(),'super_admin','marketplace.listing.review',jsonb_build_object('product_id',p_product,'approved',p_approve,'reason',p_reason));
end $$;
create function marketplace_private.listing_review_queue(p_business uuid,p_skip integer)
returns table(product_id uuid,name text,category text,description text,approved boolean) language sql stable security definer set search_path='' as $$
 select p.id,p.name,p.category,left(coalesce(p.description,''),600),coalesce(r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url),false)
 from public.marketplace_listings l join public.products p on p.id=l.product_id and p.business_id=l.business_id
 left join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id
 where marketplace_private.moderator() and l.business_id=p_business and not p.archived
 order by p.name,p.id limit 50 offset greatest(0,least(coalesce(p_skip,0),100000));
$$;
create function public.marketplace_listing_review(p_business uuid,p_product uuid,p_approve boolean,p_reason text)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.listing_review(p_business,p_product,p_approve,p_reason) $$;
create function public.marketplace_listing_review_queue(p_business uuid,p_skip integer default 0)
returns table(product_id uuid,name text,category text,description text,approved boolean) language sql stable security invoker set search_path='' as $$ select * from marketplace_private.listing_review_queue(p_business,p_skip) $$;
revoke all on function marketplace_private.listing_review(uuid,uuid,boolean,text),marketplace_private.listing_review_queue(uuid,integer),public.marketplace_listing_review(uuid,uuid,boolean,text),public.marketplace_listing_review_queue(uuid,integer) from public,anon,authenticated;
grant execute on function marketplace_private.listing_review(uuid,uuid,boolean,text),marketplace_private.listing_review_queue(uuid,integer),public.marketplace_listing_review(uuid,uuid,boolean,text),public.marketplace_listing_review_queue(uuid,integer) to authenticated;
create or replace function marketplace_private.stores(q text, store_slug text, take integer, skip integer)
returns table(slug text,name text,town text,about text,whatsapp text)
language sql stable security definer set search_path='' as $$
 select s.slug,s.name,s.town,s.about,s.whatsapp
 from public.marketplace_stores s join public.businesses b on b.id=s.business_id
 join public.marketplace_moderation m on m.business_id=s.business_id
 where s.published and b.active and m.approved and exists(select 1 from marketplace_private.merchant_authorizations a join public.profiles u on u.id=a.user_id and u.business_id=a.business_id and u.active and u.role='admin' where a.business_id=s.business_id)
 and exists (select 1 from public.marketplace_listing_reviews r join public.products ep on ep.id=r.product_id and ep.business_id=r.business_id and not ep.archived join public.marketplace_listings el on el.business_id=r.business_id and el.product_id=r.product_id where r.business_id=s.business_id and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(ep.name,ep.category,ep.description,ep.photo_url))
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(s.name||' '||s.town),lower(left(q,100)))>0)
 order by s.name,s.slug limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;
create or replace function marketplace_private.products(q text, store_slug text, take integer, skip integer)
returns table(product_id uuid,slug text,store_name text,town text,whatsapp text,name text,category text,price numeric,unit text,photo_url text,description text)
language sql stable security definer set search_path='' as $$
 select p.id,s.slug,s.name,s.town,s.whatsapp,p.name,p.category,
 case when l.show_price then p.price else null end,p.unit,
 case when p.photo_url like 'https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/%' then p.photo_url else null end,
 left(coalesce(p.description,''),600)
 from public.marketplace_listings l
 join public.marketplace_stores s on s.business_id=l.business_id
 join public.businesses b on b.id=l.business_id
 join public.marketplace_moderation m on m.business_id=l.business_id
 join public.products p on p.id=l.product_id and p.business_id=l.business_id
 join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url)
 where s.published and b.active and m.approved and exists(select 1 from marketplace_private.merchant_authorizations a join public.profiles u on u.id=a.user_id and u.business_id=a.business_id and u.active and u.role='admin' where a.business_id=s.business_id) and not p.archived
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(p.name||' '||coalesce(p.category,'')||' '||s.name||' '||s.town),lower(left(q,100)))>0)
 order by p.name,p.id limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;

create function marketplace_private.admin_review(p_business uuid,p_approved boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not marketplace_private.moderator() then raise exception 'Platform administrators only'; end if;
 if p_approved is null or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Review reason required'; end if;
 perform 1 from public.marketplace_stores where business_id=p_business for update;
 if not found then raise exception 'Store not found'; end if;
 if p_approved and not exists(select 1 from public.businesses b
 join marketplace_private.merchant_authorizations a on a.business_id=b.id
 join public.profiles p on p.id=a.user_id and p.business_id=b.id and p.active and p.role='admin'
 join public.marketplace_listings l on l.business_id=b.id
 join public.products prod on prod.id=l.product_id and prod.business_id=b.id and not prod.archived
 join public.marketplace_listing_reviews r on r.business_id=l.business_id and r.product_id=l.product_id and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(prod.name,prod.category,prod.description,prod.photo_url)
 where b.id=p_business and b.active) then raise exception 'Active merchant, verified operator and selected product required'; end if;
 insert into public.marketplace_moderation values(p_business,p_approved) on conflict(business_id) do update set approved=excluded.approved;
 insert into public.audit_log(business_id,actor_id,actor_role,action,target_table,target_id,details)
 values(p_business,auth.uid(),'super_admin',case when p_approved then 'marketplace.approve' else 'marketplace.suspend' end,'marketplace_stores',p_business::text,jsonb_build_object('reason',p_reason));
end $$;
create function marketplace_private.admin_authorize(p_business uuid,p_email text,p_enable boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) then raise exception 'Platform owner only'; end if;
 if p_enable is null or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Verification reason required'; end if;
 select p.id into strict v_user from public.profiles p join auth.users u on u.id=p.id
 where p.business_id=p_business and lower(u.email)=lower(trim(p_email)) and
 (not p_enable or (p.active and p.role='admin' and exists(select 1 from public.businesses b where b.id=p_business and b.active)));
 if p_enable then
   insert into marketplace_private.merchant_authorizations values(p_business,v_user) on conflict do nothing;
 else
   delete from marketplace_private.merchant_authorizations where business_id=p_business and user_id=v_user;
   if not exists(select 1 from marketplace_private.merchant_authorizations where business_id=p_business) then
     update public.marketplace_stores set published=false where business_id=p_business;
     update public.marketplace_moderation set approved=false where business_id=p_business;
   end if;
 end if;
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(p_business,auth.uid(),'super_admin','marketplace.operator.authorization',jsonb_build_object('user_id',v_user,'enabled',p_enable,'reason',p_reason));
end $$;
create function marketplace_private.admin_draft(p_business uuid,p_slug text,p_name text,p_town text,p_phone text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not marketplace_private.moderator() then raise exception 'Platform administrators only'; end if;
 if char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Reason required'; end if;
 if not exists(select 1 from public.businesses where id=p_business and active) then raise exception 'Active business required'; end if;
 insert into public.marketplace_stores(business_id,slug,name,town,whatsapp,published) values(p_business,p_slug,p_name,p_town,p_phone,false);
 insert into public.audit_log(business_id,actor_id,actor_role,action,details) values(p_business,auth.uid(),'super_admin','marketplace.draft.created',jsonb_build_object('reason',p_reason));
end $$;
create function marketplace_private.admin_overview(p_search text,p_filter text,p_page integer,p_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; joins text; select_checkout text; orders_available boolean; dest_available boolean;
begin
 if not marketplace_private.moderator() then raise exception 'Platform administrators only'; end if;
 orders_available:=to_regclass('public.marketplace_orders') is not null;
 dest_available:=to_regclass('public.marketplace_payment_destinations') is not null;
 joins:=case when orders_available then ' left join (select business_id,count(*) n from public.marketplace_orders group by business_id) o on o.business_id=s.business_id' else '' end ||
 case when dest_available then ' left join public.marketplace_payment_destinations d on d.business_id=s.business_id' else '' end;
 select_checkout:=case when orders_available then 'coalesce(o.n,0)' else 'null::bigint' end || ' as order_count,' ||
 case when dest_available then 'coalesce(d.enabled,false) as checkout_enabled,coalesce(d.is_live,false) as checkout_live' else 'null::boolean checkout_enabled,null::boolean checkout_live' end;
 execute 'with data as (
 select s.business_id,s.name,s.slug,s.town,s.whatsapp,s.published,b.active business_active,m.approved is true approved,
 case when m.business_id is null then ''pending'' when m.approved then ''approved'' else ''suspended'' end review_state,
 (select count(*) from public.marketplace_listings l join public.products p on p.id=l.product_id and p.business_id=l.business_id and not p.archived where l.business_id=s.business_id) listing_count,
 (select count(*) from public.marketplace_listing_reviews r join public.products p on p.id=r.product_id and p.business_id=r.business_id and not p.archived join public.marketplace_listings l on l.business_id=r.business_id and l.product_id=r.product_id where r.business_id=s.business_id and r.approved and r.fingerprint=marketplace_private.catalogue_fingerprint(p.name,p.category,p.description,p.photo_url)) reviewed_count,
 (select count(*) from marketplace_private.merchant_authorizations a join public.profiles p on p.id=a.user_id and p.business_id=a.business_id and p.active and p.role=''admin'' where a.business_id=s.business_id) operators,' ||select_checkout||'
 from public.marketplace_stores s join public.businesses b on b.id=s.business_id
 left join public.marketplace_moderation m on m.business_id=s.business_id '||joins||'
 ), filtered as (
 select * from data where (coalesce($1,'''')='''' or strpos(lower(name||'' ''||slug||'' ''||town),lower(left($1,100)))>0)
 and (coalesce($2,'''')='''' or ($2=''pending'' and review_state=''pending'') or ($2=''suspended'' and review_state=''suspended'') or ($2=''live'' and approved and published and business_active and reviewed_count>0 and operators>0) or ($2=''checkout'' and checkout_enabled))
 ), page_rows as (select * from filtered order by name,business_id limit $3 offset $4)
 select jsonb_build_object(''available'',true,''checkout_available'',$5 and $6,''orders_available'',$5,''destinations_available'',$6,''matched'',(select count(*) from filtered),''stores'',coalesce((select jsonb_agg(to_jsonb(p)) from page_rows p),''[]''::jsonb),
 ''totals'',(select jsonb_build_object(''stores'',count(*),''approved'',count(*) filter(where approved),''pending'',count(*) filter(where review_state=''pending''),''published'',count(*) filter(where approved and published and business_active and reviewed_count>0 and operators>0),''listings'',coalesce(sum(listing_count),0),''orders'',case when $5 then coalesce(sum(order_count),0) end,''checkout_enabled'',case when $6 then count(*) filter(where checkout_enabled) end) from data))'
 into result using p_search,p_filter,greatest(1,least(50,coalesce(p_size,25))),greatest(0,least(coalesce(p_page,0),100000))*greatest(1,least(50,coalesce(p_size,25))),orders_available,dest_available;
 return result;
end $$;
create function public.marketplace_admin_overview(p_search text default '',p_filter text default '',p_page integer default 0,p_size integer default 25)
returns jsonb language sql security invoker set search_path='' as $$ select marketplace_private.admin_overview(p_search,p_filter,p_page,p_size) $$;
create function public.marketplace_admin_review(p_business uuid,p_approved boolean,p_reason text)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.admin_review(p_business,p_approved,p_reason) $$;
create function public.marketplace_admin_authorize(p_business uuid,p_email text,p_enable boolean,p_reason text)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.admin_authorize(p_business,p_email,p_enable,p_reason) $$;
create function public.marketplace_admin_draft(p_business uuid,p_slug text,p_name text,p_town text,p_phone text,p_reason text)
returns void language sql security invoker set search_path='' as $$ select marketplace_private.admin_draft(p_business,p_slug,p_name,p_town,p_phone,p_reason) $$;
revoke all on function marketplace_private.admin_overview(text,text,integer,integer),marketplace_private.admin_review(uuid,boolean,text),marketplace_private.admin_authorize(uuid,text,boolean,text),marketplace_private.admin_draft(uuid,text,text,text,text,text),public.marketplace_admin_overview(text,text,integer,integer),public.marketplace_admin_review(uuid,boolean,text),public.marketplace_admin_authorize(uuid,text,boolean,text),public.marketplace_admin_draft(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function marketplace_private.admin_overview(text,text,integer,integer),marketplace_private.admin_review(uuid,boolean,text),marketplace_private.admin_authorize(uuid,text,boolean,text),marketplace_private.admin_draft(uuid,text,text,text,text,text),public.marketplace_admin_overview(text,text,integer,integer),public.marketplace_admin_review(uuid,boolean,text),public.marketplace_admin_authorize(uuid,text,boolean,text),public.marketplace_admin_draft(uuid,text,text,text,text,text) to authenticated;
-- Prevent alternate catalogue approval via un-audited direct table writes.
revoke insert,update on public.marketplace_moderation from authenticated;
commit;
