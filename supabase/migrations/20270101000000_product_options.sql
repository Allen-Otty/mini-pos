-- Product options: each size/colour/weight is its own product row, linked by variant_group.
begin;
alter table public.products add column if not exists variant_group uuid, add column if not exists variant_options jsonb;
create index if not exists products_variant_group on public.products(business_id, variant_group) where variant_group is not null;
-- Reuses the public catalogue function, so only approved, published listings are returned.
create or replace function public.marketplace_product_options(store_slug text, pid uuid)
returns setof jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(b) || jsonb_build_object('options', p.variant_options, 'in_stock', p.stock > 0,
   'left', case when p.stock > 0 and p.stock <= 3 then p.stock end)
 from public.products me
 join public.products p on p.business_id = me.business_id and p.variant_group = me.variant_group
 cross join lateral marketplace_private.products(p.name, marketplace_product_options.store_slug, 60, 0) b
 where me.id = pid and b.product_id = p.id and p.variant_options is not null
   and exists (select 1 from marketplace_private.products(me.name, marketplace_product_options.store_slug, 60, 0) x where x.product_id = me.id)
 order by p.price, p.name;
$$;
revoke all on function public.marketplace_product_options(text, uuid) from public;
grant execute on function public.marketplace_product_options(text, uuid) to anon, authenticated;
commit;
