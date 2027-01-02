-- Supabase Storage only. Public, immutable, intentionally published product media.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('market-media','market-media',true,20971520,array['video/mp4']);
create policy market_media_insert on storage.objects for insert to authenticated with check(
 bucket_id='market-media' and name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}[.]mp4$'
 and exists(select from public.products p where p.business_id::text=split_part(storage.objects.name,'/',1)
 and p.id::text=split_part(storage.objects.name,'/',2) and marketplace_private.merchant_admin(p.business_id) and not p.archived));
commit;
