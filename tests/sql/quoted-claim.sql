do $$ declare b uuid:='00000000-0000-0000-0000-000000000001'; items jsonb:='[{"product_id":"00000000-0000-0000-0000-000000000030","qty":1}]'; r jsonb;
begin
 begin perform public.claim_quoted_payment(b,'quote-recovery-test','hash',items,1); raise exception 'Invalid quote accepted'; exception when raise_exception then if sqlerrm='Invalid quote accepted' then raise; end if; end;
 if exists(select 1 from public.payment_initiation_claims where business_id=b and request_key='quote-recovery-test') then raise exception 'Failed quote left reservation'; end if;
 r:=public.claim_quoted_payment(b,'quote-recovery-test','hash',items,150);
 if r->>'state'<>'new' then raise exception 'Retry failed'; end if;
 r:=public.claim_quoted_payment(b,'quote-recovery-test','hash',items,150);
 if r->>'state'<>'pending' then raise exception 'Duplicate reservation'; end if;
end $$;
