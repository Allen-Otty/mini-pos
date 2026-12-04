import test from 'node:test';
import assert from 'node:assert/strict';
import {reference,checkoutUrl,paystackDispatch,pesapalDispatch,paystackVerification,pesapalVerification} from '../supabase/functions/_shared/managed-payment.mjs';
const id='00000000-0000-0000-0000-000000000001',ref=reference(id);
test('provider redirects constrained to exact official sandbox hosts',()=>{
 assert.equal(checkoutUrl('https://checkout.paystack.com/a','paystack'),'https://checkout.paystack.com/a');
 for(const u of ['http://checkout.paystack.com/a','https://checkout.paystack.com.evil.test/a','https://checkout.paystack.com:123/a','https://user@checkout.paystack.com/a'])assert.throws(()=>checkoutUrl(u,'paystack'));
 assert.throws(()=>checkoutUrl('https://pay.pesapal.com/a','pesapal'));
});
test('dispatch requires exact merchant reference and valid hosted checkout',()=>{
 assert.equal(paystackDispatch({status:true,data:{reference:ref,authorization_url:'https://checkout.paystack.com/a'}},id).tracking,ref);
 assert.throws(()=>paystackDispatch({status:true,data:{reference:'another',authorization_url:'https://checkout.paystack.com/a'}},id));
 assert.equal(pesapalDispatch({status:'200',merchant_reference:ref,order_tracking_id:'track',redirect_url:'https://cybqa.pesapal.com/pesapalv3/a'},id).tracking,'track');
});
test('Paystack verify checks reference, environment, currency and integer minor units',()=>{
 const row={id,provider_tracking:ref};
 const good={status:true,data:{reference:ref,domain:'test',currency:'KES',status:'success',amount:125000}};
 assert.deepEqual(paystackVerification(good,row),{receipt:ref,amount:1250,currency:'KES'});
 for(const d of [{reference:'other'},{domain:'live'},{currency:'USD'},{amount:0},{amount:1.5}])assert.throws(()=>paystackVerification({...good,data:{...good.data,...d}},row));
 assert.equal(paystackVerification({...good,data:{...good.data,status:'pending'}},row),null);
});
test('Pesapal requires completed status and matching reference, currency, confirmation code',()=>{
 const row={id,provider_tracking:'track'};
 const good={status:'200',merchant_reference:ref,currency:'KES',status_code:1,payment_status_description:'Completed',amount:1250,confirmation_code:'ABC123'};
 assert.deepEqual(pesapalVerification(good,row),{receipt:'ABC123',amount:1250,currency:'KES'});
 assert.throws(()=>pesapalVerification({...good,merchant_reference:'other'},row));
 assert.throws(()=>pesapalVerification({...good,confirmation_code:''},row));
 assert.equal(pesapalVerification({...good,status_code:2,payment_status_description:'Failed'},row),null);
});
