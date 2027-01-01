import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';

test('built local HTML destinations exist',()=>{
 for(const dir of ['dist','dist/admin']){
  for(const file of readdirSync(dir).filter(f=>f.endsWith('.html'))){
   const source=readFileSync(dir+'/'+file,'utf8');
   for(const [,path] of source.matchAll(/<a\b[^>]*?\bhref=["']([./\w-]+\.html)(?:[?#"'])/gi)){
    assert.ok(existsSync(path.startsWith('/')?resolve('dist','.'+path):resolve(dir,path)),file+' → '+path);
   }
  }
 }
});
test('site actions, app update, storefront and sharing targets',()=>{
 const home=readFileSync('index.html','utf8');
 for(const hash of ['home','signin','dashboard'])assert.match(home,new RegExp('href="#'+hash+'"[^>]*onclick="[^"]*(siteGo|switchTab)'));
 assert.match(home,/id="updGo" href="download.html"/);
 assert.ok(home.includes("g.href = isEl ? U.exe : 'download.html#android'"));
 assert.ok(home.includes('id="dlApk" href="download.html#android"'));
 const shop=readFileSync('assets/js/marketplace-admin.js','utf8');
 assert.ok(shop.includes('https://wa.me/?text='));
 assert.ok(shop.includes("location.origin+'/s/'+encodeURIComponent(store.slug)"));
 assert.ok(shop.includes('qr.addData(link)'));
});
