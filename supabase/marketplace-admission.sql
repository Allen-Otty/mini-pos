-- Apply after marketplace experience. Existing selections remain private.
begin;
create or replace function marketplace_private.merchant_admin(bid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles p join public.businesses b on b.id=p.business_id
 where p.id=auth.uid() and b.id=bid and p.active and b.active and p.role='admin')
$$;
alter table public.marketplace_moderation add column state text not null default 'Draft',
 add column reason text, add column submitted_at timestamptz;
update public.marketplace_moderation set state=case when approved then 'Approved' else 'Suspended' end;
alter table public.marketplace_moderation add check(approved=(state='Approved'));
-- Do not erase reviews if this runs against a different baseline.
do $$ begin
 if exists(select from public.marketplace_listing_reviews where approved) then
  raise exception 'Preserve and reconcile prior approvals before rollout';
 end if;
end $$;
create table marketplace_private.blocks(bid uuid,pid uuid,reason text not null,primary key(bid,pid));
alter table marketplace_private.blocks enable row level security;
revoke all on marketplace_private.blocks from public,anon,authenticated;
revoke insert,update,delete on public.marketplace_moderation,public.marketplace_listings from authenticated;
grant update(show_price) on public.marketplace_listings to authenticated;
revoke execute on function marketplace_private.listing_review(uuid,uuid,boolean,text),
 public.marketplace_listing_review(uuid,uuid,boolean,text),marketplace_private.admin_review(uuid,boolean,text),
 public.marketplace_admin_review(uuid,boolean,text),marketplace_private.admin_authorize(uuid,text,boolean,text),
 public.marketplace_admin_authorize(uuid,text,boolean,text),marketplace_private.experience_publish_products(uuid[],boolean),
 public.marketplace_publish_products(uuid[],boolean) from public,anon,authenticated;

create function public.market_action(shop uuid, op text, ids uuid[] default '{}', note text default '', accepted boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare current_state text; target text; pid uuid; merchant boolean:=op in ('Publish','Unpublish','Submit');
begin
 if auth.uid() is null or op is null or not (case when merchant then marketplace_private.merchant_admin(shop)
 else marketplace_private.moderator() and (op in ('Take down','Clear','Suspend') or not marketplace_private.merchant_admin(shop)) end) then raise insufficient_privilege; end if;
 perform from public.marketplace_stores where business_id=shop for update;
 if not found then raise exception 'Save a storefront first'; end if;
 select state into current_state from public.marketplace_moderation where business_id=shop;
 current_state:=coalesce(current_state,'Draft');
 if not merchant and length(trim(coalesce(note,''))) not between 4 and 300 then raise exception 'Give a reason (4–300 characters)'; end if;
 if op in ('Publish','Unpublish') then
  if op='Publish' and accepted is not true then raise exception 'Accept the prohibited product rules'; end if;
  perform from public.products where business_id=shop and id=any(ids) order by id for update;
  if op='Publish' and exists(select from marketplace_private.blocks where bid=shop and blocks.pid=any(ids)) then raise exception 'Product taken down'; end if;
  perform marketplace_private.experience_publish_products(ids,op='Publish');
  if op='Publish' then
   insert into public.marketplace_listing_reviews
   select shop,id,true,marketplace_private.catalogue_fingerprint(name,category,description,photo_url),now()
   from public.products where business_id=shop and id=any(ids)
   on conflict(business_id,product_id) do update set approved=true,fingerprint=excluded.fingerprint,reviewed_at=now();
  end if;
 elsif op in ('Take down','Clear') then
  pid:=ids[1];
  if cardinality(ids)<>1 or not exists(select from public.products where business_id=shop and id=pid) then raise insufficient_privilege; end if;
  if op='Take down' then
   insert into marketplace_private.blocks values(shop,pid,note);
   update public.marketplace_listing_reviews set approved=false where business_id=shop and product_id=pid;
  else
   delete from marketplace_private.blocks b where b.bid=shop and b.pid=ids[1];
  end if;
 else
  if op in ('Submit','Approve','Restore') and not exists(
    select from public.marketplace_stores s join public.marketplace_listing_reviews r using(business_id)
    join public.products p on p.id=r.product_id and p.business_id=s.business_id
    where s.business_id=shop and trim(s.name)<>'' and trim(s.town)<>'' and r.approved and not p.archived
    and not p.track_lots and not p.track_serials) then raise exception 'Complete the profile and publish a product first'; end if;
  target:=case when op='Submit' and current_state in ('Draft','Rejected') then 'Pending'
   when op='Approve' and current_state='Pending' then 'Approved'
   when op='Reject' and current_state='Pending' then 'Rejected'
   when op='Suspend' and current_state='Approved' then 'Suspended'
   when op='Restore' and current_state='Suspended' then 'Approved' end;
  if target is null then raise exception 'Invalid store transition'; end if;
  insert into public.marketplace_moderation(business_id,approved,state,reason,submitted_at)
  values(shop,target='Approved',target,note,now()) on conflict(business_id) do update
  set approved=excluded.approved,state=target,reason=note,submitted_at=case when op='Submit' then now() else marketplace_moderation.submitted_at end;
 end if;
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(shop,auth.uid(),case when merchant then 'admin' else 'super_admin' end,'marketplace.'||op,
 jsonb_build_object('ids',ids,'reason',note,'accepted_v1',accepted,'at',now()));
end $$;
create function public.market_queue() returns setof jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.business_id,'name',s.name,'town',s.town,'contact',s.whatsapp,'about',s.about,
 'state',coalesce(m.state,'Draft'),'reason',m.reason,'submitted',m.submitted_at,'products',coalesce((
 select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'price',case when l.show_price then p.price end,
 'description',p.description,'blocked',b.reason,'published',coalesce(r.approved,false) and not p.archived))
 from public.products p left join public.marketplace_listings l on l.business_id=p.business_id and l.product_id=p.id
 left join public.marketplace_listing_reviews r on r.product_id=l.product_id and r.business_id=l.business_id
 left join marketplace_private.blocks b on b.bid=p.business_id and b.pid=p.id
 where p.business_id=s.business_id and (l.product_id is not null or b.pid is not null)),'[]'::jsonb))
 from public.marketplace_stores s left join public.marketplace_moderation m using(business_id)
 where marketplace_private.moderator() or marketplace_private.merchant_admin(s.business_id)
 order by m.submitted_at desc nulls last
$$;
revoke all on function public.market_action(uuid,text,uuid[],text,boolean),public.market_queue() from public,anon;
grant execute on function public.market_action(uuid,text,uuid[],text,boolean),public.market_queue() to authenticated;

create function marketplace_private.sync_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if to_jsonb(old)=to_jsonb(new) then return new; end if;
 update public.marketplace_listing_reviews set fingerprint=marketplace_private.catalogue_fingerprint(new.name,new.category,new.description,new.photo_url),
 approved=not(new.track_lots or new.track_serials or new.archived)
 where business_id=new.business_id and product_id=new.id and approved;
 if found then
 insert into public.audit_log(business_id,actor_id,actor_role,action,details)
 values(new.business_id,auth.uid(),(select role from public.profiles where id=auth.uid()),'marketplace.edit',jsonb_build_object('id',new.id,'at',now()));
 end if;
 return new;
end $$;
create trigger sync_market after update of name,category,photo_url,description,price,unit,archived,track_lots,track_serials on public.products for each row execute function marketplace_private.sync_review();
create or replace function marketplace_private.stores(q text, store_slug text, take integer, skip integer)
returns table(slug text,name text,town text,about text,whatsapp text)
language sql stable security definer set search_path='' as $$
 select s.slug,s.name,s.town,s.about,s.whatsapp
 from public.marketplace_stores s join public.businesses b on b.id=s.business_id
 join public.marketplace_moderation m on m.business_id=s.business_id
 where s.published and b.active and m.approved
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
 where s.published and b.active and m.approved and not p.archived and not p.track_lots and not p.track_serials
 and (lower(coalesce(p.item_type,'product'))='service' or p.stock is null or p.stock>0)
 and (coalesce(store_slug,'')='' or s.slug=store_slug)
 and (coalesce(q,'')='' or strpos(lower(p.name||' '||coalesce(p.category,'')||' '||s.name||' '||s.town),lower(left(q,100)))>0)
 order by p.name,p.id limit greatest(1,least(coalesce(take,24),60)) offset greatest(0,least(coalesce(skip,0),10000));
$$;
notify pgrst, 'reload schema';
commit;
