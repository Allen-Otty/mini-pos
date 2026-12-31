import test from 'node:test';
import assert from 'node:assert/strict';
import {proxyApi} from '../api-proxy.js';
import {validateProduction} from '../production-config.js';
import {rateLimit,clientIp} from '../payments/rate-limit.js';
test('same-origin API health check uses the fixed upstream and still requires edge configuration',async()=>{
 let calls=0;
 const request=new Request('https://dogopos.co.ke/api/healthz');
 const send=async(url,options)=>{calls++;assert.equal(url,'https://dogo-pos-api.onrender.com/api/healthz');assert.equal(options.headers.get('x-dogo-proxy-secret'),'a'.repeat(32));return Response.json({status:'ok'});};
 assert.equal((await proxyApi(request,{},send)).status,503);assert.equal(calls,0);
 const r=await proxyApi(request,{API_PROXY_SECRET:'a'.repeat(32)},send);
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'ok'});assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal((await proxyApi(new Request('https://dogopos.co.ke/api/healthz/private'),{API_PROXY_SECRET:'a'.repeat(32)},send)).status,404);
});
test('proxy preserves auth and raw webhook bytes without forwarding spoofed headers',async()=>{
 const body='{"amount": 10}';
 const r=await proxyApi(new Request('https://dogopos.co.ke/api/payments/callbacks/paystack?x=1',{method:'POST',body,headers:{authorization:'Bearer test','x-paystack-signature':'sig','x-forwarded-for':'fake',cookie:'secret'}}),{API_PROXY_SECRET:'test-secret-012345678901234567890123'},async(url,opts)=>{
 assert.equal(url,'https://dogo-pos-api.onrender.com/api/payments/callbacks/paystack?x=1');
 assert.equal(opts.headers.get('x-dogo-proxy-secret'),'test-secret-012345678901234567890123');assert.equal(opts.headers.get('authorization'),'Bearer test');assert.equal(opts.headers.get('x-paystack-signature'),'sig');assert.equal(opts.headers.has('cookie'),false);assert.equal(opts.headers.has('x-forwarded-for'),false);assert.equal(await new Response(opts.body).text(),body);assert.equal(opts.redirect,'manual');return Response.json({ok:true});
 });assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
});
test('proxy rejects foreign origin, unknown routes and redirects',async()=>{
 const fail=()=>{throw Error('must not fetch');};
 assert.equal((await proxyApi(new Request('https://dogopos.co.ke/api/payments/initiate',{method:'POST',headers:{origin:'https://evil.example'}}),{API_PROXY_SECRET:'test-secret-012345678901234567890123'},fail)).status,403);
 assert.equal((await proxyApi(new Request('https://dogopos.co.ke/api/private'),{API_PROXY_SECRET:'test-secret-012345678901234567890123'},fail)).status,404);
 assert.equal((await proxyApi(new Request('https://dogopos.co.ke/api/payments/gateways'),{API_PROXY_SECRET:'test-secret-012345678901234567890123'},async()=>Response.redirect('https://evil.example'))).status,502);
});
test('production config fails closed without leaking secret values',()=>{
 assert.throws(()=>validateProduction({NODE_ENV:'production'}),/SUPABASE_URL/);
 const env={NODE_ENV:'production',SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'test',APP_URL:'https://example.invalid',UPSTASH_REDIS_REST_URL:'https://example.invalid',UPSTASH_REDIS_REST_TOKEN:'test',API_PROXY_SECRET:'test-secret-012345678901234567890123'};
 assert.doesNotThrow(()=>validateProduction(env));assert.throws(()=>validateProduction({...env,MPESA_ENVIRONMENT:'production'}),/MPESA_PASSKEY/);
 assert.throws(()=>validateProduction({...env,APP_URL:'http://example.invalid'}),/APP_URL/);
});
test('rate limiter ignores spoofed forwarding header and isolates route buckets',()=>{
 const req={ip:'127.0.0.1',headers:{'x-forwarded-for':'fake'}};assert.equal(clientIp(req),'127.0.0.1');
 let passed=0,status=0;const res={set(){},status(n){status=n;return this;},json(){}};
 const a=rateLimit({max:1,windowMs:60000}),b=rateLimit({max:1,windowMs:60000});a(req,res,()=>passed++);a(req,res,()=>passed++);b(req,res,()=>passed++);assert.equal(passed,2);assert.equal(status,429);
});
