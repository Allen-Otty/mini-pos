import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import express from 'express';
import {once} from 'node:events';
import {connectionRoutes} from '../payments/connection.js';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const code=read('assets/js/connection.js');
function load({config,hostname='dogopos.com',origin='https://dogopos.com',fetcher}={}){
 const window={DOGO_CONFIG:config,location:{hostname,origin},fetch:fetcher};
 vm.runInNewContext(code,{window,URL,Date});
 return window.DogoConnection;
}
test('one connection contract across every HTML entry point',()=>{
 const pages=fs.readdirSync(new URL('../',import.meta.url)).filter(p=>p.endsWith('.html')).concat('admin/index.html');
 for(const p of pages){
  const html=read(p);
  assert.match(html,/<script src="(?:\.\.\/)?assets\/js\/connection\.js"><\/script>/,p);
  assert.ok(!html.includes('uzwomzkzqrpiumtnniik.supabase.co'),p+' duplicate Supabase origin');
  // Compile inline JS on every page; previous tests missed inline syntax errors.
  for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
   if(/\bsrc\s*=/.test(m[1])||/type\s*=\s*["'](?:application\/ld\+json|application\/json|importmap)["']/i.test(m[1]))continue;
   if(m[2].trim())assert.doesNotThrow(()=>new vm.Script(m[2],{filename:p}),p);
  }
 }
});
test('production API must identify the same Supabase project before bearer transmission',async()=>{
 const calls=[];
 const c=load({fetcher:async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>({project_ref:'wrong',contract:1})};}});
 await assert.rejects(c.apiFetch(c.apiBase+'/api/payments/initiate',{method:'POST',headers:{Authorization:'Bearer fixture'}}),/mismatch/);
 assert.equal(calls.length,1);assert.equal(calls[0].opts.headers,undefined);
 await assert.rejects(c.apiFetch('https://untrusted.example/api/payments/initiate'),/Untrusted/);
 assert.equal(calls.length,1);
});
test('matching project sends token only to configured API; redirects denied',async()=>{
 const calls=[];let c;
 c=load({fetcher:async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>({project_ref:c.projectRef,contract:1})};}});
 await c.apiFetch(c.apiBase+'/api/payments/gateways',{headers:{Authorization:'Bearer fixture'}});
 assert.equal(calls.length,2);assert.equal(calls[1].opts.headers.Authorization,'Bearer fixture');
 assert.equal(calls[1].opts.redirect,'error');
});
test('staging cannot silently use production API or cache keys',()=>{
 const c=load({config:{supabase_url:'https://stagefixture.supabase.co',publishable_key:'sb_publishable_fixture'}});
 assert.equal(c.projectRef,'stagefixture');assert.equal(c.apiBase,null);assert.notEqual(c.cacheKey('dogo_ctx_v1'),'dogo_ctx_v1');
 assert.throws(()=>load({config:{supabase_url:'https://stagefixture.supabase.co'}}),/Public Supabase key/);
 assert.throws(()=>load({config:{supabase_url:'https://stagefixture.supabase.co',publishable_key:'sb_secret_fixture'}}),/Public Supabase key/);
});
test('API handshake and explicit CORS preflight are wired to backend configuration',async()=>{
 const app=express();connectionRoutes(app,{SUPABASE_URL:'https://stagefixture.supabase.co',SUPABASE_ANON_KEY:'fixture',NODE_ENV:'production',DOGO_ALLOWED_ORIGINS:'https://stage.example'});
 app.post('/api/payments/initiate',(req,res)=>res.json({ok:true}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
 try{
  const r=await fetch(base+'/api/connection',{headers:{Origin:'https://stage.example'}});
  assert.equal(r.headers.get('access-control-allow-origin'),'https://stage.example');
  assert.deepEqual(await r.json(),{contract:1,project_ref:'stagefixture'});
  const opt=await fetch(base+'/api/payments/initiate',{method:'OPTIONS',headers:{Origin:'https://dogopos.co.ke','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}});
  assert.equal(opt.status,204);
  assert.equal(opt.headers.get('access-control-allow-origin'),'https://dogopos.co.ke');
  assert.equal((await fetch(base+'/api/connection',{headers:{Origin:'https://evil.example'}})).status,403);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
