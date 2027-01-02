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
 await flush();assert.equal(get('stores').children.length,1);assert.equal(get('products').children.length,2);assert.ok(calls.filter(c=>Object.hasOwn(c,"take")).every(c=>c.take===24));
 const button=idx=>get('products').children[idx].children.at(-1);
 button(0).onclick();assert.equal(get('cart-toggle').textContent,'Cart (1)');assert.equal(get('checkout').disabled,false);
 get('checkout').onclick();assert.match(opened,/^https:\/\/wa.me\/254712345678\?text=/);assert.match(decodeURIComponent(opened),/1 × Soap/);assert.doesNotMatch(decodeURIComponent(opened),/Book/);
 // A second shop joins the basket; WhatsApp (single recipient) is disabled.
 button(1).onclick();assert.equal(get('cart-toggle').textContent,'Cart (2)');assert.equal(get('checkout').disabled,true);assert.match(get('multi-note').textContent,/2 shops/);
});
test('public RPC SQL restricts opted-in, approved, active stores and archived items',()=>{
 const sql=fs.readFileSync(new URL('supabase/marketplace-phase1.sql',root),'utf8');
 assert.match(sql,/s\.published and b\.active and m\.approved and not p\.archived/);
 assert.match(sql,/p\.id=l\.product_id and p\.business_id=l\.business_id/);
 assert.match(sql,/revoke all on public\.marketplace_stores,public\.marketplace_listings,public\.marketplace_moderation from anon/);
 assert.match(sql,/case when l\.show_price then p\.price else null end/);
 assert.doesNotMatch(sql,/p\.cost|p\.stock|b\.owner_phone|b\.kra_pin/);
});
test('multi-shop checkout places one separately tracked order per shop',async()=>{
 const ids=new Map();const get=id=>{if(!ids.has(id))ids.set(id,new E('id'));return ids.get(id);};
 const products=[{product_id:'1',slug:'alpha',store_name:'Alpha',name:'Soap',price:120,whatsapp:'254712345678'},{product_id:'2',slug:'beta',store_name:'Beta',name:'Book',price:50,whatsapp:'254711111111'}];
 const orders=[],store=new Map();let went,enabled=false;
 const env={document:{getElementById:get,createElement:t=>new E(t)},location:{search:'',origin:'https://example.test',assign:u=>went=u},URLSearchParams,crypto:globalThis.crypto,
  localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},
  fetch:async(url,o)=>{if(url==='/api/marketplace/orders'){if(!enabled)return{ok:false,json:async()=>({submitted:false,error:'Unavailable'})};orders.push(JSON.parse(o.body));return{ok:true,json:async()=>({success:true,order:{id:'o'+orders.length}})};}return{ok:true,json:async()=>url.endsWith('stores')?[]:products};},
  window:{marketIdentity:{id:'test',requireAccount:()=>true,headers:async()=>({})},open(){}}};
 vm.runInNewContext(fs.readFileSync(new URL('assets/js/marketplace.js',root),'utf8'),env);await flush();
 for(const i of [0,1])get('products').children[i].children.at(-1).onclick();
 await get('order-form').onsubmit({preventDefault(){}});
 const saved=JSON.parse(store.get('dogo_marketplace_cart_v1:test'));
 assert.deepEqual(saved.pending,[],'definitive refusal releases checkout');
 assert.equal(saved.items.length,2);
 enabled=true;
 await get('order-form').onsubmit({preventDefault(){}});
 assert.deepEqual(orders.map(o=>o.slug),['alpha','beta']);assert.notEqual(orders[0].token,orders[1].token);
 assert.deepEqual(orders.map(o=>o.items.map(i=>i.product_id)),[['1'],['2']]);assert.equal(went,'marketplace-order.html');
 assert.equal(Object.keys(JSON.parse(store.get('dogo_marketplace_tracking:test:orders'))).length,2);
});
