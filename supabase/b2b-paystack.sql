-- Apply after b2b-phase1.sql. Existing attempts retain the Pesapal provider.
begin;
alter table public.b2b_payment_destinations add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
alter table public.b2b_payment_attempts add column if not exists provider text not null default 'pesapal' check(provider in ('pesapal','paystack'));
create or replace function b2b_private.bind_payment_provider() returns trigger language plpgsql set search_path='' as $$
begin
 select d.provider into strict new.provider from public.b2b_payment_destinations d
 where d.seller_id=new.seller_id and d.enabled and d.account_ref=new.account_ref and d.notification_id=new.notification_id and d.is_live=new.is_live for share;
 return new;
end $$;
revoke all on function b2b_private.bind_payment_provider() from public,anon,authenticated;
drop trigger if exists bind_payment_provider on public.b2b_payment_attempts;
create trigger bind_payment_provider before insert on public.b2b_payment_attempts for each row execute function b2b_private.bind_payment_provider();
create or replace function public.b2b_set_payment_destination(p_seller uuid,p_account text,p_notification uuid,p_live boolean,p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Platform owner review required'; end if;
 if p_enabled and not b2b_private.seller_available(p_seller) then raise exception 'Approve supplier first'; end if;
 insert into public.b2b_payment_destinations(seller_id,account_ref,notification_id,is_live,enabled,provider) values(p_seller,p_account,p_notification,p_live,p_enabled,'paystack')
 on conflict(seller_id) do update set account_ref=excluded.account_ref,notification_id=excluded.notification_id,is_live=excluded.is_live,enabled=excluded.enabled,provider=excluded.provider;
 insert into public.audit_log(actor_id,actor_role,action,details) values(auth.uid(),'super_admin','b2b.destination.review',jsonb_build_object('seller_id',p_seller,'enabled',p_enabled,'live',p_live,'reason',p_reason));
end $$;
commit;
