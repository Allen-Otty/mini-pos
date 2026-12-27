// Shared hosted checkout for retail marketplace and wholesale purchases.
// Tenant-specific approved accounts; no platform or cross-tenant fallback.
import crypto from 'node:crypto';
import {isUuid,minorAmount} from './marketplace-core.js';
export function marketPaystackConfig(business,mode,env=process.env){
 const entries=JSON.parse(env.DOGO_MERCHANT_CREDENTIALS||'{}');
 const c=isUuid(business)&&Object.hasOwn(entries,business)?entries[business]?.paystack:null;
 if(!c||typeof c.account_ref!=='string'||!c.account_ref.trim()||!isUuid(c.approval_id)||
    typeof c.secret_key!=='string'||!/^sk_(live|test)_[A-Za-z0-9]+$/.test(c.secret_key))throw Error('Merchant Paystack configuration unavailable');
 const is_live=c.secret_key.startsWith('sk_live_');
 if(mode!==(is_live?'live':'sandbox'))throw Error('Payment environment mismatch');
 if(Object.entries(entries).some(([id,other])=>id!==business&&other?.paystack&&(other.paystack.secret_key===c.secret_key||other.paystack.account_ref===c.account_ref)))throw Error('Merchant payment accounts must be unique');
 return {...c,is_live,notification_id:c.approval_id};
}
export const approvedPaystack=(c,d)=>!!(d?.enabled&&d.provider==='paystack'&&c.account_ref===d.account_ref&&c.notification_id===d.notification_id&&c.is_live===d.is_live);
export const matchingPaystack=(c,a)=>a.provider==='paystack'&&c.account_ref===a.account_ref&&c.notification_id===a.notification_id&&c.is_live===a.is_live;
export function validPaystackRedirect(url){try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname==='checkout.paystack.com';}catch{return false;}}
async function request(c,path,body,send=fetch){
 const r=await send('https://api.paystack.co/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+c.secret_key,'Content-Type':'application/json',Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(10000)});
 const d=await r.json();if(!r.ok||d.status!==true||!d.data)throw Error('Paystack request unavailable');return d.data;
}
export const paystackReference=(a,scope="market")=>scope+"-"+a.id;
export async function submitMarketPaystack(c,a,email,callback,send=fetch,scope="market"){
 const amount=minorAmount(a.amount);
 if(!isUuid(a.id)||!Number.isSafeInteger(amount)||amount<100||typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email)||email.length>254)throw Error('Invalid checkout details');
 const u=new URL(callback);if(u.protocol!=='https:'||u.username||u.password)throw Error('Invalid callback URL');
 const d=await request(c,'transaction/initialize',{email,amount,currency:'KES',reference:paystackReference(a,scope),callback_url:u.href},send);
 if(d.reference!==paystackReference(a,scope)||!validPaystackRedirect(d.authorization_url))throw Error('Invalid Paystack response');
 return {checkout_id:d.reference,redirect_url:d.authorization_url};
}
export async function getMarketPaystackStatus(c,reference,send=fetch){
 if(!/^(market|b2b)-/.test(reference)||!isUuid(reference.split('-').slice(1).join('-')))throw Error('Invalid Paystack reference');
 return request(c,'transaction/verify/'+encodeURIComponent(reference),null,send);
}
export function verifiedMarketPaystack(a,d,scope="market"){
 if(!d||d.reference!==paystackReference(a,scope)||d.currency!=='KES'||d.domain!==(a.is_live?'live':'test')||
    !Number.isSafeInteger(d.amount)||d.amount!==minorAmount(a.amount))return null;
 if(d.status==='success')return {status:'success',receipt:'paystack-'+a.id};
 if(d.status==='failed')return {status:'failed'};
 if(d.status==='reversed')return {status:'reversed'};
 return null;
}
export function signedMarketPaystack(c,raw,signature){
 if(!Buffer.isBuffer(raw)||typeof signature!=='string'||!(/^[a-f0-9]{128}$/i.test(signature)))return false;
 const expected=crypto.createHmac('sha512',c.secret_key).update(raw).digest();
 return crypto.timingSafeEqual(expected,Buffer.from(signature,'hex'));
}
