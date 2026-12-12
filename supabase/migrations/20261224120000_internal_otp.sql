create table public.internal_otp_challenges (
  id uuid primary key,
  tenant_id uuid not null references public.businesses(id) on delete cascade,
  recipient_key text not null,
  purpose text not null,
  digest text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  invalidated_at timestamptz,
  consumed_at timestamptz
);
alter table public.internal_otp_challenges enable row level security;
revoke all on public.internal_otp_challenges from public, anon, authenticated, service_role;
create index internal_otp_tenant_issued on public.internal_otp_challenges(tenant_id, issued_at desc);
create index internal_otp_recipient_issued on public.internal_otp_challenges(tenant_id, recipient_key, issued_at desc);
create index internal_otp_expiry on public.internal_otp_challenges(expires_at);

create function public.issue_internal_otp(p_id uuid,p_tenant uuid,p_recipient text,p_purpose text,p_digest text)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare
  issued timestamptz;
  expires timestamptz;
begin
  if p_tenant is null or p_id is null or p_recipient is null or p_recipient !~ '^[a-f0-9]{64}$' or
     p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or p_purpose is null or p_purpose !~ '^[a-z][a-z0-9_-]{1,39}$'
  then raise exception 'Invalid OTP scope' using errcode='22023'; end if;

  -- Serialize both quotas for this tenant, across app instances and providers.
  perform pg_advisory_xact_lock(hashtextextended('internal_otp:'||p_tenant::text,0));
  issued := clock_timestamp();
  if (select count(*) from public.internal_otp_challenges
      where tenant_id=p_tenant and issued_at>issued-interval '1 hour') >= 100 or
     (select count(*) from public.internal_otp_challenges
      where tenant_id=p_tenant and recipient_key=p_recipient and issued_at>issued-interval '1 hour') >= 3 or
     exists(select 1 from public.internal_otp_challenges
      where tenant_id=p_tenant and recipient_key=p_recipient and issued_at>issued-interval '1 minute')
  then return null; end if;

  expires := issued + interval '5 minutes';
  update public.internal_otp_challenges set invalidated_at=issued
    where tenant_id=p_tenant and recipient_key=p_recipient and purpose=p_purpose
      and invalidated_at is null and consumed_at is null and expires_at>issued;
  insert into public.internal_otp_challenges(id,tenant_id,recipient_key,purpose,digest,issued_at,expires_at)
    values(p_id,p_tenant,p_recipient,p_purpose,p_digest,issued,expires);
  return expires;
end $$;

create function public.consume_internal_otp(p_id uuid,p_tenant uuid,p_recipient text,p_purpose text,p_digest text)
returns boolean language plpgsql security definer set search_path='' as $$
declare challenge public.internal_otp_challenges%rowtype;
begin
  select * into challenge from public.internal_otp_challenges
    where id=p_id and tenant_id=p_tenant and recipient_key=p_recipient and purpose=p_purpose for update;
  if not found or challenge.expires_at<=clock_timestamp() or challenge.invalidated_at is not null or
     challenge.consumed_at is not null or challenge.attempts>=5
  then return false; end if;
  if p_digest is distinct from challenge.digest then
    update public.internal_otp_challenges set attempts=attempts+1 where id=p_id;
    return false;
  end if;
  update public.internal_otp_challenges set consumed_at=clock_timestamp() where id=p_id;
  return true;
end $$;

create function public.cancel_internal_otp(p_id uuid,p_tenant uuid)
returns void language sql security definer set search_path='' as $$
  update public.internal_otp_challenges set invalidated_at=clock_timestamp()
  where id=p_id and tenant_id=p_tenant and consumed_at is null and invalidated_at is null;
$$;

create function public.prune_internal_otps()
returns integer language plpgsql security definer set search_path='' as $$
declare deleted integer;
begin
  delete from public.internal_otp_challenges where expires_at<clock_timestamp()-interval '24 hours';
  get diagnostics deleted = row_count;
  return deleted;
end $$;

revoke all on function public.issue_internal_otp(uuid,uuid,text,text,text),
  public.consume_internal_otp(uuid,uuid,text,text,text), public.cancel_internal_otp(uuid,uuid),
  public.prune_internal_otps() from public, anon, authenticated;
grant execute on function public.issue_internal_otp(uuid,uuid,text,text,text),
  public.consume_internal_otp(uuid,uuid,text,text,text), public.cancel_internal_otp(uuid,uuid),
  public.prune_internal_otps() to service_role;
