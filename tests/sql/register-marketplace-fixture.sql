-- Disposable bridge fixture, after the real register release suite.
create schema marketplace_private;
alter table public.products add column category text,add column description text,add column photo_url text,add column item_type text;
create table public.marketplace_stores(business_id uuid primary key references public.businesses(id),slug text,name text,town text,about text,whatsapp text,published boolean default false);
create table public.marketplace_listings(business_id uuid,product_id uuid,show_price boolean);
create table public.marketplace_moderation(business_id uuid,approved boolean);
create table marketplace_private.merchant_authorizations(business_id uuid,user_id uuid);
create table public.marketplace_orders(id uuid primary key default gen_random_uuid(),business_id uuid references public.businesses(id),items jsonb,status text default 'received',stock_state text default 'none',reserved_until timestamptz);
create table public.marketplace_listing_reviews(business_id uuid,product_id uuid,approved boolean,fingerprint text);
create function marketplace_private.catalogue_fingerprint(text,text,text,text) returns text language sql immutable as $$select md5(jsonb_build_array($1,$2,$3,$4)::text)$$;
