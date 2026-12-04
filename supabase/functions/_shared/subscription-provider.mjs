export function normalizePhone(value){
 const s=String(value??'').trim().replace(/[\s()-]/g,'').replace(/^\+/,'');
 const n=s.startsWith('0')?'254'+s.slice(1):/^[17]\d{8}$/.test(s)?'254'+s:s;
 if(!/^254[17]\d{8}$/.test(n))throw Error('Invalid Kenyan mobile number');return n;
}
export function checkoutInput(b){
 if(!b||!['Core','Control','Core Group','Control Group'].includes(b.plan)||!['monthly','yearly'].includes(b.billing??'monthly'))throw Error('Invalid selection');
 return {plan:b.plan,billing:b.billing??'monthly',phone:normalizePhone(b.phone)};
}
export function providerAccepted(d){
 if(String(d?.ResponseCode)!=='0'||typeof d.CheckoutRequestID!=='string'||!d.CheckoutRequestID.trim()||typeof d.MerchantRequestID!=='string'||!d.MerchantRequestID.trim())throw Error('Unconfirmed provider response');
 return {checkout:d.CheckoutRequestID,merchant:d.MerchantRequestID};
}
export function callbackHint(d){
 const c=d?.Body?.stkCallback;
 if(!c||typeof c.CheckoutRequestID!=='string'||!c.CheckoutRequestID.trim()||typeof c.MerchantRequestID!=='string'||!c.MerchantRequestID.trim()||!Number.isInteger(c.ResultCode))throw Error('Invalid callback');
 return {checkout:c.CheckoutRequestID,merchant:c.MerchantRequestID,code:c.ResultCode};
}
export function queryHint(d,checkout){
 if(d?.CheckoutRequestID!==checkout||d.ResultCode===undefined||!/^\d+$/.test(String(d.ResultCode))||!Number.isSafeInteger(Number(d.ResultCode)))throw Error('Unconfirmed query');
 return Number(d.ResultCode);
}
export function safeStatus(r){
 return {payment_id:r.id,status:r.status,plan:r.plan,amount:r.amount_expected,amount_expected:r.amount_expected,amount_paid:r.amount_paid,mpesa_receipt:r.mpesa_receipt,needs_review:r.needs_review,message:r.status==='pending'?'Awaiting verified reconciliation. Do not pay again.':r.status==='paid'?'Payment verified.':'Contact support for reconciliation.'};
}
