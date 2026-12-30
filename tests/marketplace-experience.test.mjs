import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class E{
 constructor(tag){this.tag=tag;this.children=[];this.attrs=new Map();this.textContent='';this.hidden=false;this.disabled=false;this.value='';this.open=false;}
 append(...items){this.children.push(...items);}
 replaceChildren(...items){this.children=items;}
 setAttribute(k,v){this.attrs.set(k,String(v));}
 getAttribute(k){return this.attrs.get(k);}
 addEventListener(){}
 showModal(){this.open=true;}
 close(){this.open=false;}
 scrollIntoView(){}
}
const run=(file,env)=>vm.runInNewContext(fs.readFileSync(new URL('../assets/js/'+file,import.meta.url),'utf8'),env);
const flush=()=>new Promise(r=>setImmediate(r));
function harness(){
 const ids=new Map(),storage=new Map(),get=id=>{if(!ids.has(id))ids.set(id,new E('id'));return ids.get(id);};
 return {get,storage,env:{document:{getElementById:get,createElement:t=>new E(t)},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},location:{search:'',origin:'https://example.test'},URLSearchParams,URL,confirm:()=>true,window:{marketIdentity:{id:"test",requireAccount:()=>true,headers:async()=>({})},open(){}},setTimeout:()=>0,clearTimeout:()=>{}}};
}
test('category discovery, quick ordering, recent items, and saved listings use current RPC results',async()=>{
 const {get,storage,env}=harness();
 const soap={product_id:'1',slug:'alpha',store_name:'Alpha',town:'Nairobi',name:'Soap',category:'Cleaning',price:120,unit:'bottle',whatsapp:'254712345678'};
 const tea={product_id:'2',slug:'beta',store_name:'Beta',town:'Kisumu',name:'Tea',category:'Groceries',price:250,whatsapp:'254711111111'};
 let published=[soap,tea];const calls=[];
 env.fetch=async(url,opts)=>{const params=JSON.parse(opts.body);calls.push(params);return {ok:true,json:async()=>url.endsWith('stores')?[{slug:'alpha',name:'Alpha',town:'Nairobi'}]:published.filter(p=>!params.store_slug||p.slug===params.store_slug)};};
 run('marketplace.js',env);await flush();
 assert.equal(get('category-chips').children[1].textContent,'Cleaning');
 get('category-chips').children[1].onclick();await flush();assert.ok(calls.some(c=>c.q==='Cleaning'));
 get('quick-view').onclick();assert.equal(get('quick-basket').hidden,false);
 const card=get('products').children[0],actions=card.children.at(-2);
 card.children.at(-1).onclick();assert.equal(get('cart-toggle').textContent,'Cart (1)');assert.equal(get('cart').open,false);assert.match(get('quick-total').textContent,/120/);
 actions.children[0].onclick();assert.equal(get('product-dialog').open,true);assert.equal(get('recent-toggle').hidden,false);get('details-close').onclick();
 actions.children[1].onclick();assert.equal(actions.children[1].getAttribute('aria-pressed'),'true');
 assert.deepEqual(JSON.parse(storage.get('dogo_marketplace_saved_v1:test')),[{id:'1',slug:'alpha',name:'Soap'}]);
 // A changed price must be read from the public catalogue, not persisted data.
 published=[{...soap,price:155},tea];get('saved-toggle').onclick();await flush();
 const fresh=get('collection-items').children[0];assert.ok(fresh.children.some(c=>String(c.textContent).includes('155.00')));
 get('collection-close').onclick();
 published=[tea];get('saved-toggle').onclick();await flush();assert.equal(get('collection-items').children.length,0);assert.match(get('collection-status').textContent,/no longer discoverable/);
});
test('restored cart revalidates current prices and keeps uncertain checkout locked',async()=>{
 const {get,storage,env}=harness();
 const token='a'.repeat(64),product={product_id:'1',slug:'alpha',store_name:'Alpha',town:'Nairobi',name:'Soap',category:'Cleaning',price:155,unit:'bottle',whatsapp:'254712345678'};
 storage.set('dogo_marketplace_cart_v1:test',JSON.stringify({items:[{id:'1',slug:'alpha',name:'Soap',qty:2}],pending:[['alpha',token]]}));
 const calls=[];env.fetch=async(url,options)=>{calls.push(url);return {ok:true,json:async()=>url.endsWith('stores')?[]:url.endsWith('dogo_sponsored_products')?[]:[product]};};
 run('marketplace.js',env);await flush();await flush();
 assert.match(get('cart-total').textContent,/310.00/);
 assert.equal(get('cart-toggle').textContent,'Cart (2)');
 assert.equal(get('checkout').disabled,true);
 assert.equal(get('recover-order').hidden,false);
 assert.ok(calls.every(url=>!url.endsWith('/orders')),'restoration must not create orders');
 assert.deepEqual(JSON.parse(storage.get('dogo_marketplace_cart_v1:test')).pending,[['alpha',token]]);
});
test('tracking uses server event dates and totals, never marks sandbox payment as real, and resets a changed code',async()=>{
 const {get,env}=harness();const code='a'.repeat(64),other='b'.repeat(64);
 const order={id:'order-reference',store_name:'Alpha',status:'test_paid',items:[{name:'Soap',quantity:2,unit_price:120}],subtotal:240,delivery_fee:0,total:240,fulfillment:'pickup',receipt:'sandbox-receipt',updated_at:'2026-12-20T05:00:00Z',events:[{status:'received',at:'2026-12-20T04:00:00Z'},{status:'test_paid',at:'2026-12-20T05:00:00Z'}]};
 const calls=[];let next={...order};
 env.fetch=async(url,opts)=>{calls.push({url,token:JSON.parse(opts.body).token});return {ok:true,json:async()=>({success:true,order:next,payment_url:null})};};
 env.location.assign=()=>{throw Error('unexpected redirect');};
 await run('marketplace-order.js',env);
 get('track-code').value=code;get('track-form').onsubmit({preventDefault(){}});await flush();
 assert.equal(get('order-details').hidden,false);assert.match(get('order-note').textContent,/Sandbox/);
 const paymentStep=get('order-progress').children[2];assert.equal(paymentStep.className,'upcoming');
 assert.equal(get('order-history').children.length,2);assert.match(get('order-receipt').textContent,/Sandbox reference/);
 assert.match(get('order-total').textContent,/240.00/);
 next={...order,status:'awaiting_payment',receipt:null};get('refresh-order').onclick();await flush();
 assert.equal(get('pay-order').hidden,false);
 get('track-code').value=other;get('pay-order').onclick();await flush();assert.equal(calls.filter(c=>c.url.endsWith('/pay')).length,0);
 get('track-code').oninput();assert.equal(get('order-details').hidden,true);assert.equal(get('pay-order').hidden,true);
});
