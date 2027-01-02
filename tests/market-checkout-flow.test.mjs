// Real Express routes and signatures. Network calls terminate at the in-memory service doubles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {once} from 'node:events';
import express from 'express';

test('scoped checkout, merchant readiness, sandbox callback, duplicate and wrong-amount protection',async t=>{
 const shop=randomUUID(), buyer=randomUUID(), pid=randomUUID(), approval=randomUUID();
 const key='sk_test_'+randomBytes(16).toString('hex'), token=randomBytes(32).toString('hex');
 Object.assign(process.env,{NODE_ENV:'test',SUPABASE_URL:'https://db.invalid',SUPABASE_ANON_KEY:'fixture',
   SUPABASE_SERVICE_ROLE_KEY:'fixture',APP_URL:'https://store.invalid',DOGO_MARKETPLACE_CHECKOUT_ENABLED:'false',
   DOGO_MARKETPLACE_PAYSTACK_ENABLED:'true',DOGO_MARKETPLACE_PAYSTACK_MODE:'sandbox',
   DOGO_MERCHANT_CREDENTIALS:JSON.stringify({[shop]:{paystack:{secret_key:key,approval_id:approval,account_ref:'local'}}})});
 const {marketplaceRouter}=await import('../payments/marketplace-router.js');
 const app=express();
 app.use(express.json({verify:(req,res,raw)=>{req.rawBody=raw;}}));
 app.use('/api/marketplace',marketplaceRouter);
 const server=app.listen(0,'127.0.0.1');
 await once(server,'listening');
 const local=globalThis.fetch;
 t.after(()=>{globalThis.fetch=local;server.closeAllConnections();server.close();});
 const call=async(path,body,headers={})=>{
   const res=await local('http://127.0.0.1:'+server.address().port+'/api/marketplace/'+path,{
    method:body?'POST':'GET',headers:{authorization:'Bearer fixture','content-type':'application/json',...headers},body:JSON.stringify(body)});
   return {status:res.status,data:await res.json()};
 };
 const destination={provider:'paystack',account_ref:'local',notification_id:approval,is_live:false,enabled:true};
 const order={id:randomUUID(),status:'awaiting_payment',total:90,business_id:shop,buyer_id:buyer,
   voucher_discount:10,items:[{product_id:pid,quantity:1}]};
 const attempt={...destination,business_id:shop,order_id:order.id,id:randomUUID(),status:'initiating',amount:90};
 const reference='market-'+attempt.id;
 let checkAmount=9001,settlements=0,initialized=0,role='teller',schema=false,reviewed=0;
 globalThis.fetch=async(url,opts={})=>{
   const u=new URL(url),body=opts.body?JSON.parse(opts.body):{},ok=v=>Response.json(v);
   if(u.hostname==='api.paystack.co'){
     if(u.pathname==='/transaction/initialize'){
       assert.equal(body.amount,9000);
       assert.equal(body.reference,reference);
       initialized++;
       return ok({status:true,data:{reference,authorization_url:'https://checkout.paystack.com/fixture'}});
     }
     assert.equal(u.pathname,'/transaction/verify/'+reference);
     return ok({status:true,data:{status:'success',domain:'test',currency:'KES',amount:checkAmount,reference}});
   }
   assert.equal(u.origin,'https://db.invalid');
   switch(u.pathname){
     case '/auth/v1/user':return ok({id:buyer,email:'buyer@example.test',email_confirmed_at:'yes',is_anonymous:false});
     case '/rest/v1/profiles':return ok([{role,business_id:shop,id:buyer,active:true}]);
     case '/rest/v1/businesses':return ok([{id:shop}]);
     case '/rest/v1/marketplace_payment_destinations':return ok([destination]);
     case '/rest/v1/rpc/market_buyer_order':
       assert.equal(body.p_buyer,buyer);
       return ok(order);
     case '/rest/v1/marketplace_orders':
       if(!schema)return Response.json({code:'PGRST205'},{status:404});
       if(u.searchParams.has('buyer_id'))assert.equal(u.searchParams.get('buyer_id'),'eq.'+buyer);
       return ok([order]);
     case '/rest/v1/rpc/marketplace_claim_payment':
       assert.equal(body.p_is_live,false);
       order.status='payment_pending';
       return ok(attempt);
     case '/rest/v1/marketplace_payment_attempts':
       if(opts.method==='PATCH')Object.assign(attempt,body);
       return ok([attempt]);
     case '/rest/v1/rpc/marketplace_settle_payment':
       assert.equal(body.p_amount,90);
       settlements++;
       attempt.status='success';
       return ok(true);
     case '/rest/v1/rpc/marketplace_save_review':reviewed++;return ok(null);
     default:throw Error('Unexpected fixture request '+u.pathname);
   }
 };
 assert.equal((await call('merchant/readiness')).status,403);
 role='admin';
 assert.equal((await call('merchant/readiness')).data.state,'catalogue');
 assert.equal((await call('orders',{token})).data.submitted,false);
 process.env.DOGO_MARKETPLACE_CHECKOUT_ENABLED='true';
 assert.equal((await call('merchant/readiness')).data.state,'schema');
 schema=true;
 assert.deepEqual((await call('merchant/readiness')).data,{success:true,state:'sandbox'});
 const created=await call('orders',{token,slug:'fixture-shop',customer:'Fixture',phone:'0700000001',fulfillment:'pickup',items:order.items,buyer_id:randomUUID()});
 assert.equal(created.data.order.id,order.id);
 assert.equal(created.data.order.buyer_id,undefined);
 assert.equal((await call('pay',{token})).status,200);
 assert.equal((await call('pay',{token})).status,409);
 assert.equal(initialized,1);
 const hook={event:'charge.success',data:{reference}};
 const headers={'x-paystack-signature':createHmac('sha512',key).update(JSON.stringify(hook)).digest('hex')};
 assert.equal((await call('callbacks/paystack',hook)).status,403);
 assert.equal((await call('callbacks/paystack',hook,headers)).status,503);
 assert.equal(settlements,0);
 checkAmount=9000;
 for(let i=0;i<2;i++)assert.equal((await call('callbacks/paystack',hook,headers)).status,200);
 assert.equal(settlements,1);
 order.status='completed';
 const review={order_id:order.id,product_id:pid,rating:5,comment:'Delivered'};
 assert.equal((await call('reviews',review)).status,200);
 order.buyer_id=randomUUID();
 assert.equal((await call('reviews',review)).status,403);
 assert.equal(reviewed,1);
});
