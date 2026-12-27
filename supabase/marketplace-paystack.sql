-- Apply after marketplace-checkout.sql, marketplace-reservations.sql and b2b-phase1.sql.
-- Historical attempts keep their original provider. No destination is enabled here.
begin;
alter table public.marketplace_payment_destinations add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
alter table public.marketplace_payment_attempts add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
create or replace function marketplace_private.bind_payment_provider() returns trigger language plpgsql set search_path='' as $$
begin
 select d.provider into strict new.provider from public.marketplace_payment_destinations d
 where d.business_id=new.business_id and d.enabled and d.account_ref=new.account_ref and d.notification_id=new.notification_id and d.is_live=new.is_live for share;
 return new;
end $$;
revoke all on function marketplace_private.bind_payment_provider() from public,anon,authenticated;
drop trigger if exists bind_payment_provider on public.marketplace_payment_attempts;
create trigger bind_payment_provider before insert on public.marketplace_payment_attempts for each row execute function marketplace_private.bind_payment_provider();
commit;
