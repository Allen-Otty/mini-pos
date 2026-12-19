import {isUuid,validPesapalRedirect} from './marketplace-core.js';
// Operator-managed merchant credentials. Each business must have its own approved
// provider account; there is deliberately no fallback to a platform collection account.
export function pesapalConfig(business,env=process.env){
 const entries=JSON.parse(env.DOGO_MARKETPLACE_PESAPAL_MERCHANTS||'{}');
 const c=isUuid(business)&&Object.hasOwn(entries,business)?entries[business]:null;
 if(!c||typeof c.account_ref!=='string'||typeof c.is_live!=='boolean'||!isUuid(c.notification_id)||[c.consumer_key,c.consumer_secret].some(v=>typeof v!=='string'||!v.trim()))throw Error('Merchant Pesapal account unavailable');
 if(Object.entries(entries).some(([id,x])=>id!==business&&x&&(x.account_ref===c.account_ref||x.consumer_key===c.consumer_key)))throw Error('Merchant payment accounts must be unique');
 if(c.is_live?env.DOGO_MARKETPLACE_PESAPAL_MODE!=='live':env.DOGO_MARKETPLACE_PESAPAL_MODE!=='sandbox')throw Error('Payment environment mismatch');
 return c;
}
export const approvedPesapal=(c,d)=>!!(d?.enabled&&c.account_ref===d.account_ref&&c.notification_id===d.notification_id&&c.is_live===d.is_live);
const base=c=>c.is_live?'https://pay.pesapal.com/v3/api/':'https://cybqa.pesapal.com/pesapalv3/api/';
async function provider(c,path,{method='GET',token,body,send=fetch}={}){
 const r=await send(base(c)+path,{method,headers:{Accept:'application/json','Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(10000)});
 const d=await r.json();if(!r.ok||String(d.status)!=='200')throw Error('Pesapal request unavailable');return d;
}
export async function authenticatePesapal(c,send=fetch){
 const d=await provider(c,'Auth/RequestToken',{method:'POST',body:{consumer_key:c.consumer_key,consumer_secret:c.consumer_secret},send});
 if(typeof d.token!=='string'||!d.token)throw Error('Merchant authentication failed');return d.token;
}
export async function submitPesapal(c,token,a,o,origin,send=fetch){
 const callback=new URL('/marketplace-order.html',origin);
 const d=await provider(c,'Transactions/SubmitOrderRequest',{method:'POST',token,send,body:{id:a.id,currency:'KES',amount:Number(a.amount),description:'Dogo Market order '+o.id.slice(0,8),callback_url:callback.toString(),cancellation_url:callback.toString(),notification_id:c.notification_id,billing_address:{phone_number:o.phone,country_code:'KE'}}});
 if(d.merchant_reference!==a.id||!isUuid(d.order_tracking_id)||!validPesapalRedirect(d.redirect_url,c.is_live))throw Error('Invalid payment response');return d;
}
export async function getPesapalStatus(c,token,trackingId,send=fetch){if(!isUuid(trackingId))throw Error('Invalid tracking ID');return provider(c,'Transactions/GetTransactionStatus?'+new URLSearchParams({orderTrackingId:trackingId}),{token,send});}
