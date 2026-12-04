-- Existing finance register tables are present in live metadata; staging only.
begin;
-- Owner-scoped append-only registrations. Existing loan payment RPC is kept as
-- a separate principal-repayment workflow and must not infer cash from a loan facility.
create function public.record_finance_register(p_kind text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid:=public.current_business_id(); a numeric; d date; label text; pay text; existing record;
begin
 if auth.uid() is null or b is null or p_id is null or public.is_current_business_owner(b) is distinct from true then raise exception 'Business owner required' using errcode='42501';end if;
 perform public.assert_business_entitlement(b,'accounting');
 if p_kind is null or p_kind not in ('loan','equity','asset') or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Unknown finance register';end if;
 a:=(p_data->>'amount')::numeric;d:=(p_data->>'date')::date;
 if a is null or a::text in ('NaN','Infinity','-Infinity') or a<0 or (p_kind<>'asset' and a=0) or a>100000000 or round(a,2)<>a then raise exception 'Invalid amount';end if;
 if d is null or d>(now() at time zone 'Africa/Nairobi')::date then raise exception 'Invalid transaction date';end if;
 label:=btrim(p_data->>'name');
 if p_kind='loan' then
  if label is null or length(label) not between 1 and 160 then raise exception 'Lender required';end if;
  insert into public.loans(id,business_id,loan_no,lender,principal,outstanding,start_date,status,created_by)
  values(p_id,b,'LN-'||upper(replace(p_id::text,'-','')),label,a,a,d,'Active',auth.uid()) on conflict(id) do nothing;
  select * into existing from public.loans where id=p_id and business_id=b;
  if not found or existing.principal is distinct from a or existing.lender is distinct from label or existing.start_date is distinct from d then raise exception 'Register identity mismatch';end if;
 elsif p_kind='equity' then
  pay:=p_data->>'payment_method';
  if label is null or label not in ('Share Issuance','Dividend Payment') or pay is null or pay not in ('Cash','Mobile Money','mpesa','Bank') then raise exception 'Invalid equity transaction';end if;
  insert into public.equity_transactions(id,business_id,txn_no,type,amount,txn_date,payment_method,created_by)
  values(p_id,b,'EQ-'||upper(replace(p_id::text,'-','')),label,a,d,pay,auth.uid()) on conflict(id) do nothing;
  select * into existing from public.equity_transactions where id=p_id and business_id=b;
  if not found or existing.amount is distinct from a or existing.type is distinct from label or existing.txn_date is distinct from d or existing.payment_method is distinct from pay then raise exception 'Register identity mismatch';end if;
 else
  if label is null or length(label) not between 1 and 160 or length(coalesce(p_data->>'description',''))>1000 then raise exception 'Invalid asset';end if;
  insert into public.fixed_assets(id,business_id,asset_no,name,description,cost,purchase_date,status,created_by)
  values(p_id,b,'AST-'||upper(replace(p_id::text,'-','')),label,nullif(btrim(p_data->>'description'),''),a,d,'Active',auth.uid()) on conflict(id) do nothing;
  select * into existing from public.fixed_assets where id=p_id and business_id=b;
  if not found or existing.cost is distinct from a or existing.name is distinct from label or existing.purchase_date is distinct from d or existing.description is distinct from nullif(btrim(p_data->>'description'),'') then raise exception 'Register identity mismatch';end if;
 end if;
 return p_id;
end $$;
revoke all on function public.record_finance_register(text,uuid,jsonb) from public,anon;
grant execute on function public.record_finance_register(text,uuid,jsonb) to authenticated;
-- No destructive client editing. Preserve any existing rows and the existing
-- principal repayment RPC, which is reimplemented below as an authorized RPC.
do $$declare t text;begin
 foreach t in array array['loans','equity_transactions','fixed_assets','loan_payments'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke insert,update,delete on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy finance_register_scope on public.%I as restrictive for select to authenticated using (business_id=public.current_business_id() and public.is_current_business_owner(business_id) and public.has_current_entitlement(''accounting''))',t);
  execute format('create policy finance_register_read on public.%I for select to authenticated using (business_id=public.current_business_id() and public.is_current_business_owner(business_id) and public.has_current_entitlement(''accounting''))',t);
 end loop;
end $$;
-- Idempotent repayment uses a new explicit request ID; old 4-argument RPC
-- cannot guarantee retries, so keep its signature but reject use.
create function public.record_finance_loan_payment(p_id uuid,p_loan_id uuid,p_amount numeric,p_paid_on date,p_method text)
returns numeric language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid:=public.current_business_id(); l public.loans; old_payment public.loan_payments; left_over numeric;
begin
 if auth.uid() is null or b is null or p_id is null or public.is_current_business_owner(b) is distinct from true then raise exception 'Business owner required' using errcode='42501';end if;
 perform public.assert_business_entitlement(b,'accounting');
 if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or round(p_amount,2)<>p_amount or p_paid_on is null or p_paid_on>(now() at time zone 'Africa/Nairobi')::date or p_method is null or p_method not in ('Cash','Mobile Money','Bank') then raise exception 'Invalid repayment';end if;
 select * into l from public.loans where id=p_loan_id and business_id=b for update;
 if not found then raise exception 'Loan not found';end if;
 select * into old_payment from public.loan_payments where id=p_id;
 if found then
  if old_payment.loan_id is distinct from p_loan_id or old_payment.business_id is distinct from b or old_payment.amount is distinct from p_amount or old_payment.paid_on is distinct from p_paid_on or old_payment.method is distinct from p_method then raise exception 'Repayment identity mismatch';end if;
  return l.outstanding;
 end if;
 if p_amount>l.outstanding then raise exception 'Repayment exceeds principal outstanding';end if;
 insert into public.loan_payments(id,loan_id,business_id,amount,paid_on,method,created_by) values(p_id,l.id,b,p_amount,p_paid_on,p_method,auth.uid());
 left_over:=l.outstanding-p_amount;
 update public.loans set outstanding=left_over,status=case when left_over=0 then 'Paid' else 'Active' end where id=l.id;
 return left_over;
end $$;
revoke all on function public.record_finance_loan_payment(uuid,uuid,numeric,date,text) from public,anon;
grant execute on function public.record_finance_loan_payment(uuid,uuid,numeric,date,text) to authenticated;
create or replace function public.repay_loan(p_loan_id uuid,p_amount numeric,p_paid_on date default current_date,p_method text default null)
returns numeric language plpgsql security invoker set search_path=pg_catalog,public as $$begin raise exception 'Use idempotent record_finance_loan_payment';end$$;
revoke all on function public.repay_loan(uuid,numeric,date,text) from public,anon,authenticated;
commit;
