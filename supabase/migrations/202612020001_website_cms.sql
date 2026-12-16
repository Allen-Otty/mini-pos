-- DogoPOS Website CMS: additive schema; preserves landing_content and landing-assets.
create extension if not exists pgcrypto;
create table if not exists public.cms_pages (
 id uuid primary key default gen_random_uuid(), title text not null, slug text not null unique,
 template text not null default 'standard' check(template in ('standard','home','features','about','contact','faq','article')),
 excerpt text not null default '', sections jsonb not null default '[]'::jsonb check(jsonb_typeof(sections)='array'),
 seo jsonb not null default '{}'::jsonb check(jsonb_typeof(seo)='object'),
 status text not null default 'draft' check(status in ('draft','published','archived')),
 created_by uuid references auth.users(id) on delete set null, updated_by uuid references auth.users(id) on delete set null,
 published_by uuid references auth.users(id) on delete set null, published_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists cms_pages_status_updated_idx on public.cms_pages(status,updated_at desc);
create table if not exists public.cms_page_revisions (
 id uuid primary key default gen_random_uuid(), page_id uuid not null references public.cms_pages(id) on delete cascade,
 snapshot jsonb not null, revision_note text not null default '', created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now()
);
create index if not exists cms_page_revisions_page_created_idx on public.cms_page_revisions(page_id,created_at desc);
create table if not exists public.cms_site_settings (
 id integer primary key default 1 check(id=1), announcement text not null default '', contact_email text not null default '',
 contact_phone text not null default '', footer_description text not null default '', updated_by uuid references auth.users(id) on delete set null, updated_at timestamptz not null default now()
);
insert into public.cms_site_settings(id) values(1) on conflict(id) do nothing;
alter table public.cms_pages enable row level security;
alter table public.cms_page_revisions enable row level security;
alter table public.cms_site_settings enable row level security;
drop policy if exists cms_pages_admin_all on public.cms_pages;
create policy cms_pages_admin_all on public.cms_pages for all to authenticated using(public.is_platform_admin()) with check(public.is_platform_admin());
drop policy if exists cms_pages_public_read on public.cms_pages;
create policy cms_pages_public_read on public.cms_pages for select to anon,authenticated using(status='published');
drop policy if exists cms_revisions_admin_all on public.cms_page_revisions;
create policy cms_revisions_admin_all on public.cms_page_revisions for all to authenticated using(public.is_platform_admin()) with check(public.is_platform_admin());
drop policy if exists cms_settings_admin_all on public.cms_site_settings;
create policy cms_settings_admin_all on public.cms_site_settings for all to authenticated using(public.is_platform_admin()) with check(public.is_platform_admin());
drop policy if exists cms_settings_public_read on public.cms_site_settings;
create policy cms_settings_public_read on public.cms_site_settings for select to anon,authenticated using(true);
create or replace function public.cms_touch_updated_at() returns trigger language plpgsql set search_path = public as $cms$
begin new.updated_at=now(); if auth.uid() is not null then new.updated_by=auth.uid(); end if;
if new.status='published' and (tg_op='INSERT' or old.status is distinct from 'published') then new.published_at=now();new.published_by=auth.uid();end if;
if tg_op='INSERT' and auth.uid() is not null then new.created_by=auth.uid();end if;return new;end;$cms$;
drop trigger if exists cms_pages_touch_updated_at on public.cms_pages;
create trigger cms_pages_touch_updated_at before insert or update on public.cms_pages for each row execute function public.cms_touch_updated_at();
grant select on public.cms_pages to anon,authenticated;
grant insert,update,delete on public.cms_pages to authenticated;
grant select,insert on public.cms_page_revisions to authenticated;
grant select,insert,update on public.cms_site_settings to authenticated;
grant select on public.cms_site_settings to anon;
-- Media uploads reuse the existing landing-assets storage bucket.
-- Allow only authenticated platform admins to manage objects in the existing CMS media folder.
drop policy if exists cms_media_admin_insert on storage.objects;
create policy cms_media_admin_insert on storage.objects for insert to authenticated
with check (bucket_id='landing-assets' and name like 'cms/%' and public.is_platform_admin());
drop policy if exists cms_media_admin_update on storage.objects;
create policy cms_media_admin_update on storage.objects for update to authenticated
using (bucket_id='landing-assets' and name like 'cms/%' and public.is_platform_admin())
with check (bucket_id='landing-assets' and name like 'cms/%' and public.is_platform_admin());
drop policy if exists cms_media_admin_delete on storage.objects;
create policy cms_media_admin_delete on storage.objects for delete to authenticated
using (bucket_id='landing-assets' and name like 'cms/%' and public.is_platform_admin());

drop policy if exists cms_media_admin_select on storage.objects;
create policy cms_media_admin_select on storage.objects for select to authenticated
using (bucket_id='landing-assets' and name like 'cms/%' and public.is_platform_admin());
alter table public.cms_site_settings
 add column if not exists header_links jsonb not null default '[]'::jsonb,
 add column if not exists footer_links jsonb not null default '[]'::jsonb;
