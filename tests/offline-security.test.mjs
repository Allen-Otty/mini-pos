import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
test('service worker never intercepts API, authenticated, query or unknown requests',()=>{
 const handlers={}; const self={location:{href:'https://dogopos.co.ke/service-worker.js',origin:'https://dogopos.co.ke'},addEventListener:(k,v)=>handlers[k]=v};
 vm.runInNewContext(fs.readFileSync('service-worker.js','utf8'),{self,URL,Request,Response});
 for(const [path,headers] of [['/api',{}],['/api/payments/status/1',{}],['/sell.html',{authorization:'Bearer test'}],['/sell.html?secret=1',{}],['/unknown',{}]]) {
 let intercepted=false;handlers.fetch({request:new Request(self.location.origin+path,{headers}),respondWith(){intercepted=true;}});assert.equal(intercepted,false,path);
 }
});
