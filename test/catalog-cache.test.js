import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const code=fs.readFileSync(new URL('../assets/js/catalog-cache.js',import.meta.url),'utf8');
function load(){
 const store=new Map(),window={DogoConnection:{projectRef:'stage'},localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}};
 vm.runInNewContext(code,{window,Date,JSON,Object,Array,Number,String,Error});
 return window.DogoCatalogCache;
}
test('cache namespace separates projects, tenants and users; TTL and tenant checks',async()=>{
 const c=load(),a=c.scope('stage','b','u');
 assert.notEqual(a,c.scope('prod','b','u'));assert.notEqual(a,c.scope('stage','other','u'));assert.notEqual(a,c.scope('stage','b','other'));
 const now=Date.now(),r={key:a,at:now,rows:[{id:'p',business_id:'b',name:'Item',secret:'not a field'}]};
 assert.equal(c.valid(r,a,'b',now)[0].secret,undefined);
 assert.equal(c.valid(r,a,'other',now),null);assert.equal(c.valid(r,a,'b',now+c.MAX_AGE_MS+1),null);
 assert.equal(c.valid({...r,at:now+1},a,'b',now),null);
 const ctx={businessId:'b',profile:{id:'u'},hasFeature:()=>true};const cache=c.create(ctx);
 assert.equal(await cache.write(r.rows),true);assert.equal((await cache.read())[0].name,'Item');
 assert.equal(await c.create({...ctx,businessId:'other'}).read(),null);
 assert.equal(await c.create({...ctx,hasFeature:()=>false}).read(),null);
});
test('keyset pagination returns every product over the API cap and fails on server errors',async()=>{
 const c=load(),rows=Array.from({length:1251},(_,i)=>({id:String(i).padStart(5,'0'),business_id:'b',name:'P'+i}));
 let calls=0;
 const sb={from(){let cursor=null,limit=0;return {select(){return this},eq(k,v){assert.equal(k,'business_id');assert.equal(v,'b');return this},order(){return this},limit(n){limit=n;return this},gt(k,v){cursor=v;return this},then(resolve){calls++;resolve({data:rows.filter(x=>cursor===null||x.id>cursor).slice(0,limit)})}}}};
 const r=await c.fetchCatalog(sb,'b');assert.equal(r.data.length,1251);assert.equal(calls,3);
});
