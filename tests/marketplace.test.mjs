import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const root=new URL('../',import.meta.url);
class E{
 constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.hidden=false;this.value='';this.disabled=false;}
 append(...x){this.children.push(...x);}replaceChildren(...x){this.children=x;}
 setAttribute(){}addEventListener(){}showModal(){this.open=true;}close(){this.open=false;}
}
const flush=()=>new Promise(r=>setImmediate(r));
test('authenticated browsing / single merchant cart / quote opens merchant WhatsApp',async()=>{
 const ids=new Map(),get=id=>{if(!ids.has(id))ids.set(id,new E('id'));return ids.get(id);};
 const stores=[{slug:'alpha',name:'Alpha',town:'Nairobi',whatsapp:'254712345678'}];
 const products=[{product_id:'1',slug:'alpha',store_name:'Alpha',name:'Soap',price:120,unit:'bottle',whatsapp:'254712345678'},
 {product_id:'2',slug:'beta',store_name:'Beta',name:'Book',price:null,whatsapp:'254711111111'}];
 let opened;const calls=[];
 const env={document:{getElementById:get,createElement:t=>new E(t)},location:{search:'',origin:'https://example.test'},URLSearchParams,
 fetch:async (url,options)=>{calls.push(JSON.parse(options.body));return{ok:true,json:async()=>url.endsWith('stores')?stores:products};},window:{marketIdentity:{id:"test",requireAccount:()=>true,headers:async()=>({})},open:url=>opened=url}};
 vm.runInNewContext(fs.readFileSync(new URL('assets/js/marketplace.js',root),'utf8'),env);
 await flush();assert.equal(get('stores').children.length,1);assert.equal(get('products').children.length,2);assert.ok(calls.every(c=>c.take===24));
 const button=idx=>get('products').children[idx].children.at(-1);
 button(0).onclick();assert.equal(get('cart-toggle').textContent,'Cart (1)');assert.equal(get('checkout').disabled,false);
 button(1).onclick();assert.match(get('cart-note').textContent,/One shop/);assert.equal(get('cart-toggle').textContent,'Cart (1)');
 get('checkout').onclick();assert.match(opened,/^https:\/\/wa.me\/254712345678\?text=/);assert.match(decodeURIComponent(opened),/1 × Soap/);assert.doesNotMatch(decodeURIComponent(opened),/Book/);
});
test('public RPC SQL restricts opted-in, approved, active stores and archived items',()=>{
 const sql=fs.readFileSync(new URL('supabase/marketplace-phase1.sql',root),'utf8');
 assert.match(sql,/s\.published and b\.active and m\.approved and not p\.archived/);
 assert.match(sql,/p\.id=l\.product_id and p\.business_id=l\.business_id/);
 assert.match(sql,/revoke all on public\.marketplace_stores,public\.marketplace_listings,public\.marketplace_moderation from anon/);
 assert.match(sql,/case when l\.show_price then p\.price else null end/);
 assert.doesNotMatch(sql,/p\.cost|p\.stock|b\.owner_phone|b\.kra_pin/);
});
