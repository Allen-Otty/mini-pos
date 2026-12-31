import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import net from 'node:net';
test('public output excludes backend and configuration',()=>{
 for(const p of ['server.js','worker.js','scan-invoice.js','payments','supabase','native','.git','.env','package.json','scripts','wrangler.jsonc']) assert.equal(fs.existsSync('dist/'+p),false,p);
 for(const p of ['index.html','dashboard.html','sell.html','admin/index.html','admin/cms.js','service-worker.js','payment-complete.html','pos-system-kenya/index.html']) assert.ok(fs.existsSync('dist/'+p),p);
});
test('Express serves public pages and rejects private paths',async t=>{
 const socket=net.createServer(); await new Promise(r=>socket.listen(0,'127.0.0.1',r)); const port=socket.address().port; await new Promise(r=>socket.close(r));
 const child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),NODE_ENV:'production',SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'test-only',APP_URL:'https://example.invalid',UPSTASH_REDIS_REST_URL:'https://example.invalid',UPSTASH_REDIS_REST_TOKEN:'test',API_PROXY_SECRET:'test-secret-012345678901234567890123'},stdio:'ignore'});
 t.after(()=>child.kill());
 const origin='http://127.0.0.1:'+port;
 let ready=false;
 for(let i=0;i<100;i++){try{if((await fetch(origin+'/healthz')).ok){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,100));}
 assert.ok(ready,'server started');
 for(const p of ['/','/sell.html','/admin','/legacy','/payment-complete.html']) assert.equal((await fetch(origin+p)).status,200,p);
 assert.match(await (await fetch(origin+'/')).text(),/<title>DogoPOS Kenya/);
 for(const p of ['/pos-system-kenya/','/inventory-management-kenya/','/restaurant-pos-kenya/','/pos-system-kenya/locations/']){
  const response=await fetch(origin+p);assert.equal(response.status,200,p);assert.match(await response.text(),new RegExp('rel="canonical" href="https://dogopos\\.co\\.ke'+p+'"'));
  assert.equal((await fetch(origin+p.slice(0,-1),{redirect:'manual'})).status,301,p+' canonical redirect');
 }
 for(const p of ['/server.js','/payments/store.js','/supabase/migrations/20261011_unique_receipt_numbers.sql','/.env','/package.json','/scan-invoice.js','/api/unknown']) assert.ok([403,404].includes((await fetch(origin+p)).status),p);
 assert.equal((await fetch(origin+'/healthz')).headers.get('x-content-type-options'),'nosniff');
 assert.equal((await fetch(origin+'/api/healthz')).status,403);
 const health=await fetch(origin+'/api/healthz',{headers:{'x-dogo-proxy-secret':'test-secret-012345678901234567890123'}});
 assert.equal(health.status,200);assert.deepEqual(await health.json(),{status:'ok'});assert.equal(health.headers.get('cache-control'),'no-store');
 assert.equal((await fetch(origin+'/api/payments/gateways')).status,403);
 assert.equal((await fetch(origin+'/api/payments/gateways',{headers:{'x-dogo-proxy-secret':'test-secret-012345678901234567890123'}})).status,503);
});
