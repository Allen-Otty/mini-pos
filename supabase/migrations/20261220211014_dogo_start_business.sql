-- Only provision a brand-new free tenant. No caller-specified account, role,
-- business ID, subscription, or redirect is accepted.
create function public.dogo_start_business(p_name text, p_type text, p_contact text, p_phone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  verified_email text;
  tenant uuid;
  phone text := regexp_replace(p_phone, '[[:space:]().-]', '', 'g');
begin
  if actor is null or (auth.jwt()->>'is_anonymous') is distinct from 'false' then
    raise exception 'Sign in required' using errcode='42501';
  end if;
  -- Serialize retries. A disabled, deleted or unconfirmed identity cannot enroll.
  select email into verified_email from auth.users
    where id=actor and email_confirmed_at is not null and deleted_at is null
      and not is_anonymous and (banned_until is null or banned_until<=now())
    for update;
  if nullif(verified_email,'') is null or exists(select from public.platform_admins where user_id=actor)
     or exists(select from public.profiles where id=actor)
     or exists(select from public.businesses where owner_id=actor) then
    raise exception 'This account cannot open a new business' using errcode='42501';
  end if;
  if phone ~ '^0?[17][0-9]{8}$' then phone := '254'||right(phone,9);
  elsif phone ~ '^[+][1-9][0-9]{7,14}$' then phone := substr(phone,2);
  elsif phone is null or phone !~ '^254[17][0-9]{8}$' then
    raise exception 'Invalid contact phone' using errcode='22023';
  end if;
  if coalesce(length(btrim(p_name)),0) not between 1 and 160
     or coalesce(length(btrim(p_contact)),0) not between 1 and 160
     or concat(p_name,p_contact) ~ '[[:cntrl:]<>]'
     or p_type is null or p_type not in ('Retail','Wholesale','Supermarket','SME','Hotel','Hardware','Kiosk','Restaurant','Pharmacy','Service','Agrovet','Boutique','Wines & Spirits') then
    raise exception 'Invalid business details' using errcode='22023';
  end if;
  insert into public.businesses(name,business_type,owner_id,owner_email,owner_phone)
    values(btrim(p_name),p_type,actor,verified_email,phone) returning id into tenant;
  insert into public.profiles(id,business_id,full_name,role,active)
    values(actor,tenant,btrim(p_contact),'admin',true);
  return tenant;
end $$;
revoke all on function public.dogo_start_business(text,text,text,text) from public,anon;
grant execute on function public.dogo_start_business(text,text,text,text) to authenticated;
