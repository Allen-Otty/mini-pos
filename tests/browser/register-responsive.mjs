// Isolated browser acceptance: real register DOM and styles, no production network.
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const scenario=process.env.DOGO_REGISTER_FAILURE||'';
const mock = 'window.failureMode='+JSON.stringify(scenario)+';window.testNoShift='+JSON.stringify(process.env.DOGO_REGISTER_NO_SHIFT==='1')+';'+String.raw`
const product={id:'product',name:'Test product',code:'TEST',category:'General',unit:'piece',stock:10,price:100,wholesale_price:80,vat_rate:0};
const shift={id:'shift',status:'OPEN',user_id:'cashier',opening_float:0,created_at:'2026-12-27T08:00:00Z'};
const cache=new Map();window.testRegisterReady=false;
window.testCalls=[];window.testToasts=[];
const data={products:[product,{...product,id:'measured',code:'WEIGHT',name:'Rice',unit:'kg',price:333}],customers:[],shift_sessions:window.testNoShift?[]:[shift],register_tills:[{id:'till',name:'Till 1'}],sales:[]};
const sb={
 from(table){let columns='';const q={select(value){columns=value;return q},eq(){return q},is(){return q},order(){return q},limit(){return q},single(){return Promise.resolve({data:{receipt_no:'RC-TEST'}})},then(resolve){if(!window.testRegisterReady&&((table==='register_tills'&&['tills','both'].includes(window.failureMode))||(table==='shift_sessions'&&columns==='till_id'&&window.failureMode==='column')))return Promise.resolve({error:{code:table==='register_tills'?'PGRST205':'PGRST204',message:'Missing register schema in schema cache'}}).then(resolve);return Promise.resolve({data:data[table]||[]}).then(resolve)}};return q},
 async rpc(name,args){window.testCalls.push({name,args});if(name==='register_stock'&&!window.testRegisterReady&&['stock','both'].includes(window.failureMode))return {error:{code:'PGRST202',message:'register_stock missing from schema cache'}};if(name==='register_stock')return {data:[{product_id:'product',available:10},{product_id:'measured',available:10}]};
 if(name==='issue_offline_pricing')return {data:{id:'grant',issuedAt:new Date(Date.now()-1000).toISOString(),shiftId:'shift',expiresAt:new Date(Date.now()+3600000).toISOString(),products:{measured:{version:'1',amount_unit:'kg',price:333,vat_rate:0}}}};if(name==='process_register_sale')return {data:'sale-id'};return {data:null}},
 functions:{invoke:async()=>({data:null})}
};
window.DogoData={sb,boot:async()=>({businessId:'business',profile:{id:'cashier',role:'admin'},business:{name:'Test'},isAdmin:true}),kes:n=>'KES '+Number(n).toFixed(2),esc:x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),toast:x=>window.testToasts.push(x),withTimeout:p=>p,bundleTotal:(q,p)=>Math.round(q*Number(p)*100)/100,Offline:{cacheGet:k=>cache.get(k),cacheSet:(k,u,v)=>cache.set(k,v),isOnline:()=>true,isNetworkErr:()=>false,queue:()=>[],shiftQueue:()=>[]}};
`;
const html=fs.readFileSync(new URL('../../sell.html',import.meta.url),'utf8')
 .replace(/<script\s+src="[^"]+"[^>]*><\/script>/gi, tag=>/pos-extras|app-shell|dogo-theme/.test(tag)?tag:'')
 .replace(/<link[^>]+https:\/\/fonts[^>]+>/g,'')
 .replace('<script src="assets/js/pos-extras.js"></script>','<script>'+mock+'</script><script src="assets/js/pos-extras.js"></script>');
const browser=await chromium.launch({headless:true,...(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{})});
try {
 for(const width of [360,768,1280]){
  const page=await browser.newPage({viewport:{width,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname!=='localhost')return route.abort();
   if(url.pathname==='/sell.html')return route.fulfill({contentType:'text/html',body:html});
   if(['/assets/js/app-shell.js','/assets/js/dogo-theme.js','/assets/css/brand.css'].includes(url.pathname))return route.fulfill({path:new URL('../..'+url.pathname,import.meta.url).pathname});
   if(url.pathname==='/assets/js/pos-extras.js')return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(new URL('../../assets/js/pos-extras.js',import.meta.url),'utf8')});
   if(url.pathname==='/assets/css/theme.css')return route.fulfill({contentType:'text/css',body:fs.readFileSync(new URL('../../assets/css/theme.css',import.meta.url),'utf8')});
   return route.fulfill({status:404,body:''});
  });
  await page.goto('http://localhost:8765/sell.html');
  if(scenario){
   await page.locator('#registerReadiness').waitFor({state:'visible'});
   assert.match(await page.locator('#registerReadinessTitle').textContent(),/update required/);
   assert.equal(await page.locator('#payBtn').isDisabled(),true);
   assert.equal(await page.locator('[data-id="product"]').count(),1,'read-only catalogue retained');
   assert.equal(await page.locator('[data-id="product"]').isDisabled(),['stock','both'].includes(scenario));
   assert.equal(await page.locator('#btnConfirmOpenShift').isDisabled(),true);
   if(process.env.DOGO_REGISTER_NO_SHIFT==='1')assert.equal(await page.locator('#btnTriggerOpenShift').isDisabled(),true);else assert.match(await page.locator('#shiftStatusBar').textContent(),/shift active/i);
   assert.equal(await page.evaluate(()=>testCalls.some(c=>c.name==='process_register_sale')),false);
   await page.evaluate(()=>window.testRegisterReady=true);
   await page.locator('#retryRegisterReadiness').click();
   await page.locator('#registerReadiness').waitFor({state:'hidden'});
  }
  if(process.env.DOGO_REGISTER_NO_SHIFT==='1'){assert.equal(await page.locator('#btnTriggerOpenShift').isDisabled(),false);assert.deepEqual(errors,[]);await page.close();console.log('Missing-column closed-shift recovery passed at '+width+'px');continue;}
  await page.locator('[data-id="measured"]').click({timeout:10000});
  await page.getByLabel('Sell by',{exact:true}).selectOption('amount',{timeout:5000});
  await page.getByLabel('Amount in KES').fill('100');
  await page.getByRole('button',{name:'Confirm amount'}).click();
  assert.match(await page.locator('#total').textContent(),/100\.00/);
  assert.equal(await page.locator('#priceMode').isDisabled(),true);
  assert.match(await page.locator('.measured-qty').textContent(),/0\.3 kg/);
  await page.locator('#payTiles [data-m="card"]').click();
  await page.locator('#payBtn').click();
  await page.waitForFunction(()=>window.testCalls.some(c=>c.name==='process_register_sale'));
  const amountSale=await page.evaluate(()=>window.testCalls.find(c=>c.name==='process_register_sale').args);
  assert.deepEqual(amountSale.p_items,[{product_id:'measured',qty:0.3,amount:100}]);
  assert.deepEqual(amountSale.p_tenders,[{method:'card',amount:100}]);
  assert.equal(amountSale.p_total,100);
  assert.deepEqual(errors,[]);
  await page.locator('#rcClose').click();
  await page.evaluate(()=>{window.testCalls.length=0;});
  await page.locator('[data-id="product"]').click({timeout:10000});
  await page.evaluate(()=>DogoShell.render({businessName:'Test shop',role:'admin',isAdmin:true}));
  await page.locator('#saleOptions summary').click();
  await page.locator('#priceMode').selectOption('wholesale');
  await page.locator('#saleDiscount').fill('10');
  await page.locator('#payTiles [data-m="split"]').click();
  await page.locator('#splitCash').fill('20');
  assert.match(await page.locator('#total').textContent(),/72\.00/);
  assert.match(await page.locator('#splitRemainder').textContent(),/52\.00/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow at '+width);
  await page.locator('#dogoMobileMore').click();
  await page.locator('#dogoToolSearch').fill('invoices');
  assert.ok(await page.locator('.dogo-tools a[href="invoices.html#invoice"]').isVisible());
  await page.locator('.dogo-mobile-primary a[href="sell.html"]').click();
  await page.locator('#splitCash').waitFor();
  assert.equal(await page.locator('#splitCash').inputValue(),'20');
  assert.match(await page.locator('#total').textContent(),/72\.00/);
  await page.locator('#payBtn').click();
  await page.waitForFunction(()=>window.testCalls.some(c=>c.name==='process_register_sale'));
  const call=await page.evaluate(()=>window.testCalls.find(c=>c.name==='process_register_sale').args);
  assert.equal(call.p_total,72);assert.equal(call.p_mode,'wholesale');assert.equal(call.p_discount,10);
  assert.deepEqual(call.p_tenders,[{method:'cash',amount:20},{method:'card',amount:52}]);
  await page.waitForTimeout(150);
  assert.deepEqual(errors,[]);
  console.log('Register checkout and responsive layout passed at '+width+'px');
  await page.close();
 }
}finally{await browser.close();}
