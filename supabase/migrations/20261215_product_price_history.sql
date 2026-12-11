create table public.product_price_versions (
 id bigint generated always as identity primary key,
 business_id uuid not null references public.businesses(id),
 product_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 price numeric not null, vat_rate numeric not null, price_breaks jsonb
);
create index product_price_versions_lookup on public.product_price_versions(business_id,product_id,recorded_at desc,id desc);
alter table public.product_price_versions enable row level security;
revoke all on public.product_price_versions from public,anon,authenticated,service_role;
create function public.capture_product_price_version() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
 if (new.business_id,new.id) is distinct from (old.business_id,old.id) then raise exception 'Product identity cannot change'; end if;
 if (new.price,new.vat_rate,to_jsonb(new)->'price_breaks') is not distinct from (old.price,old.vat_rate,to_jsonb(old)->'price_breaks') then return new; end if;
 end if;
 insert into public.product_price_versions(business_id,product_id,price,vat_rate,price_breaks)
 values(new.business_id,new.id,new.price,coalesce(new.vat_rate,0),nullif(to_jsonb(new)->'price_breaks','null'::jsonb));
 return new;
end $$;
revoke all on function public.capture_product_price_version() from public,anon,authenticated,service_role;
lock table public.products in share row exclusive mode;
insert into public.product_price_versions(business_id,product_id,price,vat_rate,price_breaks)
select business_id,id,price,coalesce(vat_rate,0),nullif(to_jsonb(products)->'price_breaks','null'::jsonb) from public.products;
create trigger capture_product_price_version after insert or update on public.products for each row execute function public.capture_product_price_version();
create function public.reject_price_version_mutation() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'Price history is append only'; end $$;
create trigger immutable_price_versions before update or delete on public.product_price_versions for each row execute function public.reject_price_version_mutation();
