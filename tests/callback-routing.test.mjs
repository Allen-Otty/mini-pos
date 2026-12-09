import test from 'node:test';
import assert from 'node:assert/strict';
import {proxyApi} from '../api-proxy.js';
import {CSP} from '../security-headers.js';
test('all callback paths preserve raw payload and signature aliases',async()=>{
 for(const gateway of ['mpesa','kcb','paystack','airtel']){
 const body='{"amount": 10}';
 const r=await proxyApi(new Request('https://dogopos.co.ke/api/payments/callbacks/'+gateway,{method:'POST',body,headers:{'x-buni-signature':'b','x-signature':'s','x-paystack-signature':'p','x-timestamp':'t'}}),{API_PROXY_SECRET:'a'.repeat(32)},async(url,opts)=>{
 assert.ok(url.endsWith('/callbacks/'+gateway));assert.equal(await new Response(opts.body).text(),body);assert.equal(opts.headers.get('x-buni-signature'),'b');assert.equal(opts.headers.get('x-signature'),'s');return Response.json({ok:true});
 });assert.equal(r.status,200);
 }
});
test('CSP restricts default resources and embedded objects',()=>{assert.ok(CSP.includes("default-src 'self';"));assert.ok(CSP.includes("object-src 'none'"));});
