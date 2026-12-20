import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.SUPABASE_ANON_KEY='isolated-test';
const {marketplaceRouter,buyerHash}=await import('../payments/marketplace-router.js');
const {requireBuyer}=await import('../payments/auth.js');

test('anonymous order, tracking and payment rejected before service access',async t=>{
 const server=express().use(marketplaceRouter).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>server.close());
 for(const route of ['orders','track','pay']){
   const response=await fetch('http://127.0.0.1:'+server.address().port+'/'+route,{method:'POST'});
   assert.equal(response.status,401);
 }
});
test('buyer identity comes from Auth and scopes tracking codes',async t=>{
 const req={headers:{authorization:'Bearer test'},body:{buyerId:'other'}};
 let status;
 const res={status(n){status=n;return this},json(){}};
 let user={id:'buyer',is_anonymous:true,email_confirmed_at:'2026-01-01'};
 t.mock.method(globalThis,'fetch',async()=>Response.json(user));
 const run=()=>requireBuyer(req,res,()=>{status=200});
 await run();assert.equal(status,403);
 user.is_anonymous=false;
 await run();assert.equal(status,200);assert.equal(req.buyerId,'buyer');
 assert.notEqual(buyerHash(req.buyerId,'a'.repeat(64)),buyerHash('other','a'.repeat(64)));
});
