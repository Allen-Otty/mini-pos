import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {marketPaystackConfig,approvedPaystack,matchingPaystack,submitMarketPaystack,verifiedMarketPaystack,validPaystackRedirect,signedMarketPaystack,paystackReference,getMarketPaystackStatus} from '../payments/marketplace-paystack.js';
const id='00000000-0000-4000-8000-000000000101',other='00000000-0000-4000-8000-000000000102';
const credentials={secret_key:'sk_test_dummy',account_ref:'merchant-A',approval_id:other};
const env={DOGO_MERCHANT_CREDENTIALS:JSON.stringify({[id]:{paystack:credentials}})};
const c=marketPaystackConfig(id,'sandbox',env);
const a={id,provider:'paystack',amount:125.50,account_ref:c.account_ref,notification_id:c.notification_id,is_live:false};
test('Paystack merchant credentials are isolated and match the approved provider',()=>{
 assert.throws(()=>marketPaystackConfig(other,'sandbox',env));
 assert.throws(()=>marketPaystackConfig(id,'live',env));
 assert.throws(()=>marketPaystackConfig(id,'sandbox',{DOGO_MERCHANT_CREDENTIALS:JSON.stringify({[id]:{paystack:credentials},[other]:{paystack:credentials}})}));
 assert.equal(approvedPaystack(c,{...a,enabled:true}),true);
 assert.equal(approvedPaystack(c,{...a,provider:'pesapal',enabled:true}),false);
 assert.equal(matchingPaystack(c,{...a,notification_id:id}),false);
});
test('Paystack hosted checkout uses exact server amount and scoped reference',async()=>{
 for(const scope of ['market','b2b']){
 const reference=paystackReference(a,scope);
 const send=async(url,o)=>{assert.equal(url,'https://api.paystack.co/transaction/initialize');assert.equal(o.headers.Authorization,'Bearer '+credentials.secret_key);assert.deepEqual(JSON.parse(o.body),{email:'buyer@example.test',amount:12550,currency:'KES',reference,callback_url:'https://example.test/order'});return{ok:true,json:async()=>({status:true,data:{reference,authorization_url:'https://checkout.paystack.com/demo'}})};};
 assert.equal((await submitMarketPaystack(c,a,'buyer@example.test','https://example.test/order',send,scope)).checkout_id,reference);
 const evidence={reference,currency:'KES',domain:'test',amount:12550,status:'success'};
 assert.equal(verifiedMarketPaystack(a,evidence,scope).status,'success');
 for(const invalid of [{amount:12549},{domain:'live'},{reference:other},{currency:'USD'},{status:'pending'}])assert.equal(verifiedMarketPaystack(a,{...evidence,...invalid},scope),null);
 assert.equal((await getMarketPaystackStatus(c,reference,async(url)=>{assert.ok(url.endsWith(reference));return{ok:true,json:async()=>({status:true,data:evidence})};})).status,'success');
 }
 assert.equal(validPaystackRedirect('https://checkout.paystack.com.evil.test'),false);
 assert.equal(validPaystackRedirect('https://checkout.paystack.com/path'),true);
});
test('Paystack notification signature is scoped to raw bytes and merchant key',()=>{
 const raw=Buffer.from('{"event":"charge.success"}'),sig=crypto.createHmac('sha512',credentials.secret_key).update(raw).digest('hex');
 assert.equal(signedMarketPaystack(c,raw,sig),true);
 assert.equal(signedMarketPaystack(c,Buffer.from('tampered'),sig),false);
 assert.equal(signedMarketPaystack({...c,secret_key:'another'},raw,sig),false);
});
import {verifiedPosPaystack} from '../payments/paystack.js';
test('POS Paystack evidence rejects mismatched reference, mode, amount and currency',()=>{
 const request={checkout_request_id:'CHK-test',amount:125.5};
 const tx={reference:'CHK-test',domain:'live',status:'success',amount:12550,currency:'KES'};
 assert.equal(verifiedPosPaystack(request,tx,'sk_live_example'),true);
 for(const bad of [{reference:'foreign'},{domain:'test'},{amount:12549},{currency:'USD'},{status:'pending'}])assert.equal(verifiedPosPaystack(request,{...tx,...bad},'sk_live_example'),false);
});
