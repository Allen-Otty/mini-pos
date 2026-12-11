do $$ begin
 insert into public.payment_ledger(id,business_id,gateway,amount,currency,status,idempotency_key,request_hash) values('00000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000001','mpesa',100,'KES','pending','strict-test','hash');
 begin perform public.update_payment_record('00000000-0000-0000-0000-000000000099','{"status":"success","receipt_reference":"strict-ref"}'); raise exception 'Missing amount accepted'; exception when raise_exception then if sqlerrm='Missing amount accepted' then raise; end if; end;
end $$;
