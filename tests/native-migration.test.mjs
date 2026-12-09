import test from 'node:test';
import assert from 'node:assert/strict';
import {proxyApi} from '../api-proxy.js';
import fs from 'node:fs';
import vm from 'node:vm';
test('native origins preflight and authenticated request forwarding',async()=>{
 for(const origin of ['app://dogo','https://dogo-pos.app']){
 const url='https://dogopos.co.ke/api/payments/gateways';
 const pre=await proxyApi(new Request(url,{method:'OPTIONS',headers:{origin}}),{});
 assert.equal(pre.status,204);assert.equal(pre.headers.get('access-control-allow-origin'),origin);
 const r=await proxyApi(new Request(url,{headers:{origin,authorization:'Bearer test'}}),{API_PROXY_SECRET:'a'.repeat(32)},async(_,opts)=>{assert.equal(opts.headers.get('authorization'),'Bearer test');return Response.json({ok:true});});
 assert.equal(r.headers.get('access-control-allow-origin'),origin);
 }
 assert.equal((await proxyApi(new Request('https://dogopos.co.ke/api/payments/gateways',{method:'OPTIONS',headers:{origin:'null'}}),{})).status,403);
});
test('legacy recovery retains ambiguous and other-tenant records',()=>{
 const src=fs.readFileSync('assets/js/dogo-data.js','utf8');
 const fn=src.slice(src.indexOf('    function recoverLegacy(ctx)'),src.indexOf('    function watch(ctx)'));
 const store=new Map([['dogo_off_sales_u',[{args:{p_business_id:'a'}},{args:{p_business_id:'b'}},{args:{}}]]]);
 const ctx={profile:{id:'u',business_id:'a'}};
 vm.runInNewContext(fn+';recoverLegacy(ctx);recoverLegacy(ctx);',{ctx,k:(n,u)=>n+u,lsGet:(k,d)=>store.get(k)||d,lsSet:(k,v)=>{store.set(k,v);return true;}});
 assert.equal(store.get('salesu').length,1);assert.equal(store.get('dogo_off_sales_u').length,2);
});
