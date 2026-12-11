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

test('checkout and M-Pesa settings page scripts compile', () => {
  for (const path of ['index.html', 'sell.html', 'tables.html', 'bills.html', 'settings.html']) {
    const page = fs.readFileSync(path, 'utf8');
    for (const [, attributes, body] of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!body.trim() || /\btype=["']application\/(?:ld\+)?json["']/i.test(attributes)) continue;
      assert.doesNotThrow(() => new vm.Script(body, { filename: path }));
    }
  }
});
