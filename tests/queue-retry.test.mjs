import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('offline checkout survives reload and 503, then retries its original sale key exactly once',async()=>{
 const storage=new Map(), localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)};
 const ctx={profile:{id:'seller',business_id:'shop'},session:{user:{id:'seller'}}};
 const calls=[];
 const sb={auth:{getSession:async()=>({data:{session:ctx.session}})},functions:{invoke:async()=>{}},
  rpc:async(name,args)=>{
   calls.push([name,args.p_sale_key]);
   return calls.length===1?{status:503,error:{message:'Temporary gateway failure'}}:{data:'sale-id'};
  }};
 function open(){
  const navigator={onLine:false},document={addEventListener(){},createElement:()=>({style:{}}),body:{appendChild(){}}};
  let tick;
  const window={supabase:{createClient:()=>sb},addEventListener(){},dispatchEvent(){},setInterval:fn=>{tick=fn;}};
  vm.runInNewContext(fs.readFileSync('assets/js/dogo-data.js','utf8'),{window,document,navigator,localStorage,
   setTimeout(){},setInterval(){},CustomEvent:class {},location:{protocol:'https:',hostname:'example.test'}});
  const off=window.DogoData.Offline;
  off.watch(ctx);
  return {off,navigator,retry:async()=>{tick(); await new Promise(setImmediate);}};
 }
 const first=open();
 const entry={args:{p_offline_uuid:'same-id'},authorization:{p_sale_key:'same-id'}};
 assert.ok(first.off.enqueueSale('seller',entry));
 assert.ok(first.off.enqueueSale('seller',entry));
 const next=open();
 assert.equal(next.off.queue('seller').length,1);
 next.navigator.onLine=true;
 await next.retry();
 assert.equal(next.off.queue('seller').length,1);
 assert.equal(next.off.failed('seller').length,0);
 await next.retry();
 await next.retry();
 assert.equal(next.off.queue('seller').length,0);
 assert.deepEqual(calls,Array(2).fill(['sync_authorized_offline_sale','same-id']));
});
