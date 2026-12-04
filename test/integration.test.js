import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { mountPublicRoutes } from '../public-routes.js';
process.env.NODE_ENV='production';
process.env.SUPABASE_URL='https://fixture.invalid';
process.env.SUPABASE_ANON_KEY='fixture';
process.env.PAYSTACK_SECRET_KEY='sk_live_fixture_only';
process.env.PAYSTACK_ENVIRONMENT='production';
const { paymentRouter }=await import('../payments/index.js');
const { createPaymentRequest, updatePaymentRequest, getPaymentRequest }=await import('../payments/store.js');
const { rateLimit }=await import('../payments/rate-limit.js');

test('HTTP integration: tenant isolation, authorization, validation, callbacks and public UI', async()=>{
  const actualFetch=globalThis.fetch;
  globalThis.fetch=async (url,opts={})=>{
    if(!String(url).startsWith('https://fixture.invalid/')) throw Error('Unexpected outbound network call');
    const token=opts.headers.Authorization?.split(' ')[1];
    const id=token==='a'?'a':token==='b'?'b':token==='platform'?'platform':['inactive','free','expired','unavailable','wrongtenant','wronguser'].includes(token)?token:null;
    if(String(url).endsWith('/auth/v1/user')) return Response.json({id},{status:id?200:401});
    if(String(url).includes('/rpc/is_platform_admin')) return Response.json(id==='platform');
    if(String(url).includes('/rpc/current_entitlements')) {
      if(id==='unavailable') return Response.json({error:'unavailable'},{status:503});
      return Response.json({allowed:id!=='expired',business_id:id==='b'||id==='wrongtenant'?'B':'A',user_id:id==='wronguser'?'other':id,flags:{mpesaStk:id!=='free',scanInvoice:id!=='free'}});
    }
    if(String(url).includes('/profiles?')) return Response.json([{id,role:'admin',business_id:id==='b'?'B':'A',active:id!=='inactive'}]);
    if(String(url).includes('/businesses?')) return Response.json([{id:id==='b'?'B':'A',active:true}]);
    throw Error('Unexpected mock path');
  };
  const app=express();
  app.use(express.json({verify:(req,res,buf)=>{req.rawBody=buf;}}));
  app.use('/api/payments',paymentRouter);
  app.use('/api',(req,res)=>res.sendStatus(404));
  mountPublicRoutes(app,process.cwd());
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const call=(path,token,body,headers={})=>actualFetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
  const api='/api/payments';
  try{
    assert.equal((await call(api+'/gateways')).status,401);
    assert.equal((await call(api+'/gateways','inactive')).status,403);
    const publicList=await (await call(api+'/gateways','a')).json();
    assert.deepEqual(Object.keys(publicList.gateways[0]).sort(),['enabled','gateway','is_production']);
    assert.equal((await call(api+'/platform/gateways','a')).status,403);
    assert.equal((await call(api+'/platform/gateways','platform')).status,200);
    assert.equal((await call(api+'/config/paystack','a',{enabled:false})).status,403);
    assert.equal((await call(api+'/config/paystack','platform',{is_production:false})).status,400);
    assert.equal((await call(api+'/initiate','a',{gateway:'paystack',amount:'NaN'})).status,400);
    for (const id of ['free','expired','wrongtenant','wronguser']) {
      assert.equal((await call(api+'/initiate',id,{gateway:'paystack',amount:100})).status,403,id);
    }
    assert.equal((await call(api+'/initiate','unavailable',{gateway:'paystack',amount:100})).status,503);
    assert.equal((await call(api+'/initiate','a',{gateway:'airtel',amount:100})).status,503);
    const p=createPaymentRequest({gateway:'paystack',amount:100,metadata:{business_id:'A'}});
    updatePaymentRequest(p.id,{status:'success',receipt_reference:'fixture'});
    assert.equal((await call(api+'/status/'+p.id,'a')).status,200);
    assert.equal((await call(api+'/status/'+p.id,'b')).status,404);
    assert.equal((await call(api+'/link-sale','b',{payment_request_id:p.id,receipt_no:'R1'})).status,404);
    assert.equal((await call(api+'/link-sale','a',{payment_request_id:p.id,receipt_no:'R1',sale_id:'S1'})).status,200);
    assert.equal((await call(api+'/link-sale','a',{payment_request_id:p.id,receipt_no:'R2',sale_id:'S2'})).status,409);
    const q=createPaymentRequest({gateway:'paystack',amount:100,metadata:{business_id:'A'}});
    assert.equal((await call(api+'/link-sale','a',{payment_request_id:q.id,receipt_no:'R3'})).status,409);
    const payload={event:'charge.success',data:{reference:q.checkout_request_id,currency:'KES',status:'success',amount:10000}};
    const signed=body=>({'x-paystack-signature':createHmac('sha512','sk_live_fixture_only').update(JSON.stringify(body)).digest('hex')});
    assert.equal((await call(api+'/callbacks/paystack',null,payload)).status,401);
    const bad={...payload,data:{...payload.data,amount:undefined}};
    await call(api+'/callbacks/paystack',null,bad,signed(bad));
    assert.equal(getPaymentRequest(q.id).status,'pending');
    const wrong={...payload,data:{...payload.data,currency:'USD'}};
    await call(api+'/callbacks/paystack',null,wrong,signed(wrong));
    assert.equal(getPaymentRequest(q.id).status,'pending');
    await call(api+'/callbacks/paystack',null,payload,signed(payload));
    assert.equal(getPaymentRequest(q.id).status,'success');
    await call(api+'/callbacks/paystack',null,bad,signed(bad));
    assert.equal(getPaymentRequest(q.id).status,'success');
    assert.equal((await call(api+'/simulate/'+q.id,'a',{})).status,404);
    for(const page of ['/','/index.html','/sell.html','/download.html','/admin/index.html','/payment-complete.html','/assets/js/dogo-data.js','/service-worker.js']) assert.equal((await call(page)).status,200,page);
    for(const page of ['/server.js','/payments/store.js','/.env','/package.json','/api/unknown']) assert.equal((await call(page)).status,404,page);
  }finally{
    globalThis.fetch=actualFetch;
    await new Promise(resolve=>server.close(resolve));
  }
});

test('independent rate limit buckets do not consume each other',()=>{
  const a=rateLimit({max:1,windowMs:60000}), b=rateLimit({max:1,windowMs:60000});
  const req={ip:'fixture',baseUrl:'/api/payments',headers:{}};
  let hits=0,status=200;
  const res={set(){},status(n){status=n;return this;},json(){}};
  a(req,res,()=>hits++); b(req,res,()=>hits++); a(req,res,()=>hits++);
  assert.equal(hits,2); assert.equal(status,429);
});

test('frontend payment contract and inline JavaScript syntax',async()=>{
  for(const file of ['index.html','sell.html','admin/index.html','payment-complete.html']){
    const html=await readFile(file,'utf8');
    for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
      if(/\bsrc\s*=|type\s*=\s*["'](?:application\/json|application\/ld\+json|module)["']/i.test(match[1])) continue;
      assert.doesNotThrow(()=>new Function(match[2]),file);
    }
  }
  const legacy=await readFile('index.html','utf8');
  assert.match(legacy,/api\/payments\/status\/\$\{encodeURIComponent\(paymentRequestId\)\}/);
  const till=await readFile('sell.html','utf8');
  assert.match(till,/authorizationUrl: r\.authorization_url/);
  assert.match(till,/checkout\.paystack\.com/);
});
