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
create or replace function b2b_private.b2b_set_payment_destination(p_seller uuid,p_account text,p_notification uuid,p_live boolean,p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.platform_admins where user_id=auth.uid() and is_primary_owner) or char_length(trim(coalesce(p_reason,''))) not between 8 and 300 then raise exception 'Platform owner review required'; end if;
 if p_enabled and not b2b_private.seller_available(p_seller) then raise exception 'Approve supplier first'; end if;
 insert into public.b2b_payment_destinations(seller_id,account_ref,notification_id,is_live,enabled,provider) values(p_seller,p_account,p_notification,p_live,p_enabled,'paystack')
 on conflict(seller_id) do update set account_ref=excluded.account_ref,notification_id=excluded.notification_id,is_live=excluded.is_live,enabled=excluded.enabled,provider=excluded.provider;
 insert into public.audit_log(actor_id,actor_role,action,details) values(auth.uid(),'super_admin','b2b.destination.review',jsonb_build_object('seller_id',p_seller,'enabled',p_enabled,'live',p_live,'reason',p_reason));
end $$;
create or replace function b2b_private.b2b_settle_gateway(p_attempt uuid,p_checkout uuid,p_state text,p_amount numeric,p_receipt text)
returns void language plpgsql security definer set search_path='' as $$
declare a public.b2b_payment_attempts; o public.b2b_orders; v_paid numeric;
begin
 select * into strict a from public.b2b_payment_attempts where id=p_attempt;
 select * into strict o from public.b2b_orders where id=a.order_id for update;
 select * into strict a from public.b2b_payment_attempts where id=p_attempt for update;
 if a.checkout_id is distinct from p_checkout or a.amount is distinct from p_amount then raise exception 'Provider evidence mismatch'; end if;
 if p_state='success' then
  if a.status in ('success','test_success') then return; end if;
  if a.status not in ('pending','review','initiating') or p_receipt is null or p_receipt !~ '^[A-Za-z0-9_-]{1,72}$' then raise exception 'Invalid status or receipt'; end if;
  if not a.is_live then
    update public.b2b_payment_attempts set status='test_success',receipt=p_receipt,updated_at=now() where id=a.id;
    insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,'Sandbox payment verified; no real balance changed');
    return;
  end if;
  if o.status in ('cancelled','rejected') or o.paid_amount+a.amount>o.total then raise exception 'Manual reconciliation required'; end if;
  insert into public.b2b_payments(order_id,amount,method,reference,confirmed,confirmation_note,confirmed_at)
   values(o.id,a.amount,'Other',(case when a.provider='paystack' then 'Paystack:' else 'Pesapal:' end)||p_receipt,true,'Provider API verified',now());
  v_paid:=o.paid_amount+a.amount;
  update public.b2b_payment_attempts set status='success',receipt=p_receipt,updated_at=now() where id=a.id;
 elsif p_state='failed' then
  if a.status not in ('pending','review','initiating') then return; end if;
  update public.b2b_payment_attempts set status='failed',updated_at=now() where id=a.id;return;
 elsif p_state='reversed' then
  if a.status='reversed' then return; end if;
  if a.status='success' and a.is_live then
    v_paid:=o.paid_amount-a.amount;
    update public.b2b_payments set confirmed=false,rejected_at=now(),confirmation_note='Provider reversal verified' where order_id=o.id and reference=(case when a.provider='paystack' then 'Paystack:' else 'Pesapal:' end)||a.receipt;
    insert into public.b2b_disputes(order_id,opened_by,reason) values(o.id,o.created_by,a.provider||' payment reversed; reconcile stock, delivery and refund before closure.');
  elsif a.status='test_success' or a.status in ('pending','review','initiating') then
    update public.b2b_payment_attempts set status='reversed',updated_at=now() where id=a.id;return;
  else return; end if;
  update public.b2b_payment_attempts set status='reversed',updated_at=now() where id=a.id;
 else raise exception 'Unsupported provider status';end if;
 update public.b2b_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'paid' when v_paid>0 then 'part-paid' else 'unpaid' end where id=o.id;
 if o.buyer_po_id is not null then update public.purchase_orders set paid_amount=v_paid,payment_status=case when v_paid>=o.total then 'Paid' when v_paid>0 then 'Part-paid' else 'Unpaid' end where id=o.buyer_po_id and business_id=o.buyer_business_id;end if;
 insert into public.b2b_order_events(order_id,status,note) values(o.id,o.status,a.provider||' verified: '||p_state);
end $$;
grant usage on schema b2b_private to authenticated,service_role;
-- Public API contracts delegate to guarded implementations in the private schema.
create or replace function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_set_payment_destination($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text), b2b_private.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text), b2b_private.b2b_set_payment_destination(p_seller uuid, p_account text, p_notification uuid, p_live boolean, p_enabled boolean, p_reason text) to authenticated;
create or replace function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) returns void
language sql volatile security invoker set search_path='' as $$ select * from b2b_private.b2b_settle_gateway($1,$2,$3,$4,$5); $$;
revoke all on function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text), b2b_private.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) from public,anon,authenticated,service_role;
grant execute on function public.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text), b2b_private.b2b_settle_gateway(p_attempt uuid, p_checkout uuid, p_state text, p_amount numeric, p_receipt text) to service_role;

commit;
