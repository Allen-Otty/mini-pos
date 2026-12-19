import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sanitizeOrder,shopperView,canTransition,tokenHash,verifiedPesapalStatus,validPesapalRedirect,minorAmount} from '../payments/marketplace-core.js';
import {pesapalConfig,approvedPesapal,authenticatePesapal,submitPesapal,getPesapalStatus} from '../payments/marketplace-pesapal.js';
const id='12345678-1234-1234-1234-123456789abc', other='abcdef01-2345-6789-abcd-ef0123456789';
const token='a'.repeat(64), account={account_ref:'merchant-A',notification_id:id,is_live:false,consumer_key:'fake-only-key',consumer_secret:'fake-only-secret'};
const attempt={id,amount:'124.50'}, order={id:other,phone:'254712345678'};
test('guest checkout ignores client totals and rejects duplicate or malformed items',()=>{
 const valid={slug:'alpha-shop',token,customer:'Buyer',phone:'0712345678',fulfillment:'pickup',address:'unused',items:[{product_id:id,quantity:2,price:1}],total:1,business_id:other};
 const result=sanitizeOrder(valid);assert.deepEqual(result.items,[{product_id:id,quantity:2}]);assert.equal(result.address,'');assert.equal(result.phone,'254712345678');assert.equal(result.total,undefined);assert.equal(result.business_id,undefined);assert.throws(()=>sanitizeOrder({...valid,items:[{product_id:id,quantity:2},{product_id:id,quantity:3}]}));assert.throws(()=>sanitizeOrder({...valid,items:[{product_id:id,quantity:0}]}));assert.notEqual(tokenHash(token),token);
});
test('public tracking omits private phone, address, payment secrets and tracking hash',()=>{
 const view=shopperView({...order,token_hash:'secret',request_hash:'secret',customer_name:'Name',address:'private',business_id:other});
 for(const key of ['token_hash','request_hash','phone','address','customer_name','business_id'])assert.equal(Object.hasOwn(view,key),false);
});
test('merchant cannot manually mark an order paid or bypass fulfilment type',()=>{
 assert.equal(canTransition({status:'received'},'paid'),false);assert.equal(canTransition({status:'payment_pending'},'completed'),false);assert.equal(canTransition({status:'test_paid'},'preparing'),false);assert.equal(canTransition({status:'preparing',fulfillment:'delivery'},'ready_for_pickup'),false);assert.equal(canTransition({status:'preparing',fulfillment:'delivery'},'out_for_delivery'),true);
});
test('payment evidence checks exact merchant reference, currency, amount and state',()=>{
 const good={status:'200',merchant_reference:id,currency:'KES',amount:124.5,status_code:1,payment_status_description:'Completed',confirmation_code:'ABC123'};
 assert.deepEqual(verifiedPesapalStatus(attempt,good),{status:'success',receipt:'ABC123'});
 for(const change of [{merchant_reference:other},{currency:'USD'},{amount:124.49},{status_code:0},{confirmation_code:''},{status:'500'}])assert.equal(verifiedPesapalStatus(attempt,{...good,...change}),null);
 assert.deepEqual(verifiedPesapalStatus(attempt,{...good,status_code:3,payment_status_description:'Reversed'}),{status:'reversed'});
 assert.equal(minorAmount('124.50'),12450);assert.equal(minorAmount('0.001'),null);
});
test('merchant account isolation, sandbox/live mode and malicious checkout URLs',()=>{
 const env={DOGO_MARKETPLACE_PESAPAL_MERCHANTS:JSON.stringify({[id]:account}),DOGO_MARKETPLACE_PESAPAL_MODE:'sandbox'};
 assert.equal(pesapalConfig(id,env).account_ref,'merchant-A');assert.throws(()=>pesapalConfig(other,env));assert.throws(()=>pesapalConfig(id,{...env,DOGO_MARKETPLACE_PESAPAL_MODE:'live'}));assert.equal(approvedPesapal(account,{...account,enabled:true}),true);assert.equal(approvedPesapal(account,{...account,enabled:true,account_ref:'merchant-B'}),false);
 assert.equal(validPesapalRedirect('https://cybqa.pesapal.com/pesapaliframe/pay',false),true);assert.equal(validPesapalRedirect('https://pay.pesapal.com.evil.test',true),false);
 assert.throws(()=>pesapalConfig(id,{...env,DOGO_MARKETPLACE_PESAPAL_MERCHANTS:JSON.stringify({[id]:account,[other]:account})}));
});
test('Pesapal request and verification use provider-managed account, exact reference and server total',async()=>{
 const calls=[];const send=async(url,opts)=>{calls.push({url,opts});return{ok:true,json:async()=>url.includes('RequestToken')?{status:'200',token:'test-token'}:url.includes('SubmitOrderRequest')?{status:'200',merchant_reference:id,order_tracking_id:other,redirect_url:'https://cybqa.pesapal.com/pesapaliframe/pay'}:{status:'200',merchant_reference:id,currency:'KES',amount:124.5,status_code:1,payment_status_description:'Completed',confirmation_code:'CODE123'}};};
 const access=await authenticatePesapal(account,send);const result=await submitPesapal(account,access,attempt,order,'https://staging.example.test',send);
 const req=JSON.parse(calls[1].opts.body);assert.equal(req.id,id);assert.equal(req.amount,124.5);assert.equal(req.currency,'KES');assert.equal(req.notification_id,id);assert.equal(req.billing_address.phone_number,order.phone);assert.equal(req.callback_url,'https://staging.example.test/marketplace-order.html');
 const checked=await getPesapalStatus(account,access,result.order_tracking_id,send);assert.equal(verifiedPesapalStatus(attempt,checked).status,'success');assert.match(calls[2].url,/GetTransactionStatus\?orderTrackingId=/);
});
test('checkout SQL uses server-side tenant and item lookup; service-only order mutation and non-real test settlement',()=>{
 const sql=fs.readFileSync(new URL('../supabase/marketplace-checkout.sql',import.meta.url),'utf8');assert.match(sql,/product_id=\(item->>'product_id'\)::uuid/);assert.match(sql,/business_id=s.business_id and not archived/);assert.match(sql,/token_hash=p_token_hash for update/);assert.match(sql,/case when a.is_live then 'paid' else 'test_paid' end/);assert.match(sql,/revoke all on public.marketplace_orders,public.marketplace_payment_destinations,public.marketplace_payment_attempts from public,anon,authenticated/);assert.match(sql,/p_amount is distinct from a.amount/);
});
