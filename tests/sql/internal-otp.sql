begin;
do $$
declare
  tenant uuid := '00000000-0000-0000-0000-000000000001';
  other uuid := '00000000-0000-0000-0000-000000000002';
  challenge_id uuid := gen_random_uuid();
  next_id uuid := gen_random_uuid();
  recipient text := repeat('a',64);
  proof text := repeat('b',64);
begin
  if public.issue_internal_otp(challenge_id,tenant,recipient,'test-purpose',proof) is null
  then raise exception 'Initial OTP denied'; end if;
  if public.issue_internal_otp(next_id,tenant,recipient,'other-purpose',proof) is not null
  then raise exception 'Cooldown bypassed through a different purpose'; end if;
  if public.consume_internal_otp(challenge_id,other,recipient,'test-purpose',proof)
     or public.consume_internal_otp(challenge_id,tenant,recipient,'other-purpose',proof)
  then raise exception 'OTP not scoped'; end if;
  for i in 1..5 loop
    if public.consume_internal_otp(challenge_id,tenant,recipient,'test-purpose',repeat('0',64))
    then raise exception 'Wrong OTP accepted'; end if;
  end loop;
  if public.consume_internal_otp(challenge_id,tenant,recipient,'test-purpose',proof)
  then raise exception 'Attempt limit bypassed'; end if;
  update public.internal_otp_challenges set issued_at=now()-interval '2 minutes' where internal_otp_challenges.id=challenge_id;
  if public.issue_internal_otp(next_id,tenant,recipient,'test-purpose',proof) is null
  then raise exception 'New challenge after cooldown denied'; end if;
  if not public.consume_internal_otp(next_id,tenant,recipient,'test-purpose',proof)
     or public.consume_internal_otp(next_id,tenant,recipient,'test-purpose',proof)
  then raise exception 'OTP consume/replay invariant violated'; end if;

  challenge_id:=gen_random_uuid();
  perform public.issue_internal_otp(challenge_id,tenant,repeat('c',64),'test-purpose',proof);
  update public.internal_otp_challenges set expires_at=now()-interval '1 second' where internal_otp_challenges.id=challenge_id;
  if public.consume_internal_otp(challenge_id,tenant,repeat('c',64),'test-purpose',proof)
  then raise exception 'Expired OTP accepted'; end if;
  if has_function_privilege('authenticated','public.issue_internal_otp(uuid,uuid,text,text,text)','execute')
     or has_table_privilege('service_role','public.internal_otp_challenges','select')
  then raise exception 'OTP authority leaked'; end if;
end $$;
rollback;
