do $$ declare b uuid:='00000000-0000-0000-0000-000000000001'; p uuid:='00000000-0000-0000-0000-000000000040'; r uuid;
begin
 r:=public.record_verified_refund(b,p,'refund-one',40,'provider-refund-one');
 if r is distinct from public.record_verified_refund(b,p,'refund-one',40,'provider-refund-one') then raise exception 'Refund retry not idempotent'; end if;
 begin perform public.record_verified_refund(b,p,'refund-two',81,'provider-refund-two'); raise exception 'Excess refund accepted'; exception when raise_exception then if sqlerrm='Excess refund accepted' then raise; end if; end;
 if public.recover_payment_attempt(b,'atomic-test-key')->>'id' is distinct from p::text then raise exception 'Recovery failed'; end if;
 if public.recover_payment_attempt('00000000-0000-0000-0000-000000000002','atomic-test-key') is not null then raise exception 'Foreign recovery'; end if;
end $$;
