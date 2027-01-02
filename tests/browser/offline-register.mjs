// Real register, service worker, browser storage and offline events. Only remote services are fixtures.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {chromium} from 'playwright';
const root=new URL('../../',import.meta.url);
const fake=String.raw`
(()=>{
 const user={id:'seller',email_confirmed_at:'ok'}, profile={id:user.id,business_id:'shop',active:true,role:'admin'};
 const product={id:'item',name:'Tea',price:100,stock:5,unit:'piece',code:'T',vat_rate:0};
 const tables={profiles:profile,businesses:{id:'shop',name:'Local test',active:true},products:[product,{...product,id:'measured',code:'WEIGHT',name:'Rice',unit:'kg',price:333}],customers:[],
  shift_sessions:[{id:'open',business_id:'shop',user_id:'seller',status:'OPEN',created_at:new Date().toISOString(),opening_float:0}],
  register_tills:[{id:'till',name:'One'}],sales:[]};
 const network=()=>!navigator.onLine||localStorage.network==='down';
 const lost={error:{message:'Failed to fetch',code:''},status:0};
 const sb={auth:{getSession:async()=>({data:{session:{user}}}),onAuthStateChange(){}},
 functions:{invoke:async()=>({data:null})},
 from(name){const query={select(){return query},order(){return query},eq(){return query},is(){return query},
   limit(){return query},maybeSingle(){return query},then(resolve){resolve(network()?lost:{data:tables[name]||[]})}};return query},
 rpc:async(name,args)=>{
   if(network())return lost;
   if(name==='register_stock')return {data:[{product_id:'item',available:localStorage.synced?4:5},{product_id:'measured',available:5}]};
   if(name==='issue_offline_pricing')return {data:{id:'grant',issuedAt:new Date(Date.now()-1000).toISOString(),
    expiresAt:new Date(Date.now()+3600000).toISOString(),shiftId:args.p_shift,products:{item:{price:100,vat_rate:0,version:'3'},measured:{version:'4',price:333,vat_rate:0,amount_unit:'kg'}}}};
   if(name==='sync_authorized_offline_sale'){
    localStorage.attempts=JSON.stringify([...JSON.parse(localStorage.attempts||'[]'),args]);
    if(!localStorage.allowSync)return {error:{message:'Unavailable'},status:503};
    localStorage.synced=String(Number(localStorage.synced||0)+1);return {data:'confirmed'};
   }
   if(name==='process_register_sale')localStorage.unexpected='yes';
   return {data:null};
 }};
 window.supabase={createClient:()=>sb};
})();`;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const send=(text,type='text/javascript')=>{res.writeHead(200,{'Content-Type':type});res.end(text)};
 if(path==='/sell.html'){res.writeHead(307,{Location:'/sell'});res.end();return;}
 if(path==='/fixture-client.js')return send(fake);
 if(path==='/service-worker.js'||path==='/sell'){
  const text=readFileSync(new URL(path==='/sell'?'sell.html':'service-worker.js',root),'utf8')
    .replaceAll('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2','/fixture-client.js')
    .replace(/https:\/\/[^"' ]+/g,'/unused');
  return send(text,path==='/sell'?'text/html':'text/javascript');
 }
 const file=new URL(path.slice(1),root);
 if(path.startsWith('/assets/')&&file.href.startsWith(root.href)&&existsSync(file)&&statSync(file).isFile())return send(readFileSync(file),path.endsWith('.css')?'text/css':'text/javascript');
 res.writeHead(404);res.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{});
try {
 const context=await browser.newContext({viewport:{width:390,height:844}});
 const errors=[];
 async function open(path){
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
  await page.goto(base+path);
  return page;
 }
 let page=await open('/sell');
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
 await page.getByText(/Offline ready/).waitFor();
 await page.locator('#switchOffline').click();
 await page.getByText(/Offline sales ·/).waitFor();
 await context.setOffline(true);
 await page.close();
 page=await open('/sell');
 await page.locator('[data-id=item]').click();
 await page.locator('#payBtn').click();
 await page.locator('#receiptBox').getByText(/Saved on this device/).waitFor();
 const queued=()=>page.evaluate(()=>DogoData.Offline.queue('seller'));
 const [sale]=await queued();
 assert.equal(sale.authorization.p_total,100);
 assert.equal(sale.authorization.p_shift,'open');
 assert.equal(sale.authorization.p_sale_key,sale.args.p_offline_uuid);
 await page.close();
 page=await open('/sell.html');
 await page.getByText(/Offline sales ·/).waitFor();
 assert.match(await page.locator('[data-id=item]').textContent(),/4 left/);
 assert.equal((await queued()).length,1);
 await context.setOffline(false);
 await page.waitForFunction(()=>localStorage.attempts);
 assert.equal((await queued()).length,1,'503 leaves sale queued');
 await page.reload();
 await page.locator('[data-id=item]').waitFor();
 assert.match(await page.locator('[data-id=item]').textContent(),/4 left/,'failed reconnect preserves the local deduction');
 assert.equal((await queued()).length,1);
 await page.evaluate(()=>{localStorage.allowSync='yes';window.dispatchEvent(new Event('online'))});
 await page.waitForFunction(()=>!DogoData.Offline.queue('seller').length);
 const attempts=await page.evaluate(()=>JSON.parse(localStorage.attempts));
 assert.ok(attempts.length>=2);
 for (const attempt of attempts) assert.deepEqual(attempt,sale.authorization);
 assert.equal(await page.evaluate(()=>localStorage.synced),'1','one acknowledged sale');
 await page.evaluate(()=>{localStorage.network='down'});
 await page.reload();
 await page.getByText(/Offline sales ·/).waitFor();
 assert.equal(await page.evaluate(()=>localStorage.unexpected),undefined);
 await context.setOffline(true);
 await page.locator('[data-id="measured"]').click();
 await page.getByLabel('Sell by',{exact:true}).selectOption('amount');
 await page.getByLabel('Amount in KES').fill('100');
 await page.getByRole('button',{name:'Confirm amount'}).click();
 await page.locator('#payBtn').click();
 await page.locator('#receiptBox').getByText(/Saved on this device/).waitFor();
 await page.reload();
 await page.getByText(/Offline sales ·/).waitFor();
 const [measured]=await queued();
 assert.equal(measured.authorization.p_total,100);
 assert.deepEqual(measured.authorization.p_items,[{product_id:'measured',qty:0.3,amount:100,version:'4'}]);
 assert.match(await page.locator('[data-id=measured]').textContent(),/4[.]7/);
 await page.evaluate(()=>{
  const off=DogoData.Offline,grant=off.cacheGet('offline_pricing','seller');
  off.cacheSet('offline_pricing','seller',{...grant,expiresAt:'2020-01-01T00:00:00Z'});
 });
 await context.setOffline(true);
 await page.reload();
 await page.locator('[data-id=item]').click();
 await page.locator('#payBtn').click();
 assert.deepEqual(await queued(),[measured],'expired grant refused, existing receipt preserved');
 assert.deepEqual(errors,[]);
 console.log('Offline 307 redirect, cold reload, authorized checkout, queue recovery, 503 replay, weak signal and expiry passed');
}finally{await browser.close();server.closeAllConnections();server.close();}
