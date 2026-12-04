// Pure provider response validation, shared with Node fixture tests.
export const reference=id=>'DG-'+id.replaceAll('-','');
export function checkoutUrl(value,method){
 const u=new URL(value);
 const hosts=method==='paystack'?['checkout.paystack.com']:['cybqa.pesapal.com'];
 if(u.protocol!=='https:'||!hosts.includes(u.hostname)||u.port||u.username||u.password)throw Error('Unexpected provider checkout host');
 return u.href;
}
export function paystackDispatch(raw,id){
 const d=raw?.data;
 if(raw?.status!==true||d?.reference!==reference(id))throw Error('Unconfirmed Paystack checkout');
 return {tracking:d.reference,url:checkoutUrl(d.authorization_url,'paystack')};
}
export function pesapalDispatch(raw,id){
 if(String(raw?.status)!=='200'||raw?.error||raw?.merchant_reference!==reference(id)||typeof raw.order_tracking_id!=='string'||!raw.order_tracking_id)throw Error('Unconfirmed Pesapal checkout');
 return {tracking:raw.order_tracking_id,url:checkoutUrl(raw.redirect_url,'pesapal')};
}
export function paystackVerification(raw,row){
 const d=raw?.data;
 if(raw?.status!==true||d?.reference!==reference(row.id)||d.reference!==row.provider_tracking||d.domain!=='test'||d.currency!=='KES')throw Error('Paystack verification identity mismatch');
 if(d.status!=='success')return null;
 if(!Number.isSafeInteger(d.amount)||d.amount<=0)throw Error('Invalid amount');
 return {receipt:d.reference,amount:d.amount/100,currency:d.currency};
}
export function pesapalVerification(raw,row){
 if(String(raw?.status)!=='200'||raw.error||raw.merchant_reference!==reference(row.id)||raw.currency!=='KES')throw Error('Pesapal verification identity mismatch');
 if(Number(raw.status_code)!==1||String(raw.payment_status_description).toLowerCase()!=='completed')return null;
 const amount=Number(raw.amount);
 if(!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>0.000001||typeof raw.confirmation_code!=='string'||!raw.confirmation_code.trim())throw Error('Invalid Pesapal evidence');
 return {receipt:raw.confirmation_code,amount,currency:raw.currency};
}
