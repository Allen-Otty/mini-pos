import {createHash} from 'node:crypto';
export function fingerprint(body) {
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 return createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex');
}
export function validKey(key){return typeof key==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(key);}
export async function ledgerRequest(path,options={},env=process.env,send=fetch){
 if(!env.SUPABASE_SERVICE_ROLE_KEY) throw Error('Financial storage unavailable');
 const url=new URL('/rest/v1/'+path,env.SUPABASE_URL);
 if(url.protocol!=='https:') throw Error('Invalid ledger endpoint');
 const r=await send(url,{...options,headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'content-type':'application/json',...options.headers},redirect:'error',signal:AbortSignal.timeout(5000)});
 const body=await r.text();
 if(!r.ok){
  const error=new Error('Financial storage unavailable');
  try { error.code=JSON.parse(body).code; } catch (_) {}
  throw error;
 }
 return body ? JSON.parse(body) : null;
}
export async function claim(business,key,body,request=ledgerRequest){
 if(!validKey(key)) throw Error('Invalid idempotency key');
 return request('rpc/claim_payment_initiation',{method:'POST',body:JSON.stringify({p_business:business,p_key:key,p_hash:fingerprint(body)})});
}
export async function complete(business,key,response,request=ledgerRequest){
 const q=new URLSearchParams({business_id:'eq.'+business,request_key:'eq.'+key,response:'is.null'});
 return request('payment_initiation_claims?'+q,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({response})});
}
