import {ledgerRequest,fingerprint} from './ledger-claims.js';
export const durable=()=>process.env.NODE_ENV==='production';
export async function insertRecord(record,request=ledgerRequest){
 const business=record.metadata?.business_id;
 if(!business) throw Error('Missing payment tenant');
 await request('payment_ledger',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({id:record.id,business_id:business,gateway:record.gateway,amount:record.amount,status:record.status,idempotency_key:record.metadata.idempotency_key||record.id,request_hash:fingerprint(record),details:record})});
 return record;
}
export async function readRecords(filters,request=ledgerRequest){
 const rows=await request('payment_ledger?'+new URLSearchParams({select:'details,sale_id',...filters}));
 return rows.map(r=>({...r.details,internal_sale_id:r.sale_id||null}));
}
export async function patchRecord(id,patch,request=ledgerRequest){
 return request('rpc/update_payment_record',{method:'POST',body:JSON.stringify({p_id:id,p_patch:{...patch,updated_at:new Date().toISOString()}})});
}
export async function lookupReference(ref,gateway,request=ledgerRequest){
 if(typeof ref!=='string'||!ref||ref.length>256)return null;
 const matches=new Map();
 for(const field of ['checkout_request_id','merchant_request_id','receipt_reference','internal_receipt_no','id']){
 const rows=await readRecords({['details->>'+field]:'eq.'+ref,...(gateway?{gateway:'eq.'+gateway}:{}),limit:'2'},request);
 for(const row of rows)matches.set(row.id,row);
 }
 return matches.size===1?[...matches.values()][0]:null;
}
