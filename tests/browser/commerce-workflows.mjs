import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>fs.readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const fixture=`(()=>{
 const id='00000000-0000-0000-0000-000000000301',bid='00000000-0000-0000-0000-000000000101';
 const listed=new Set();window.testWrites=[];window.testStoreState={mode:'healthy'};
 let store={business_id:bid,slug:'fixture-shop',name:'Fixture Shop',town:'Luanda',whatsapp:'254712345678',about:'Fixture shop',published:false};
 const product={id,name:'Soap',price:155,category:'Household'};
 function query(table){let op='read',payload;const q={select(){return q},eq(){return q},in(){return q},order(){return q},range(){return q},limit(){return q},maybeSingle(){return q},upsert(p){op='upsert';payload=p;return q},insert(p){op='insert';payload=p;return q},update(p){op='update';payload=p;return q},delete(){op='delete';return q},then(resolve){
  if(op!=='read'){window.testWrites.push({table,op,payload});if(testStoreState.mode==='deniedSave')return Promise.resolve({data:null,error:{code:'42501',message:'Permission denied'}}).then(resolve);if(table==='marketplace_stores')store={...store,...payload};return Promise.resolve({data:null,error:null}).then(resolve);}
  const rows={marketplace_stores:store,marketplace_moderation:{approved:true},products:[product],marketplace_listings:[...listed].map(product_id=>({product_id,show_price:true})),dogo_storefronts:null,dogo_storefront_plan:null,branches:[{id:bid,name:'Branch A'}]};
  return Promise.resolve({data:rows[table]??[],error:null}).then(resolve);
 }};return q;}
 const sb={from:query,auth:{getSession:async()=>({data:{session:{access_token:'fixture-only',user:{id:'fixture-owner'}}}})},rpc:async(name,args)=>{
  const mode=testStoreState.mode;
  if((mode==='missing')&&['marketplace_merchant_readiness','marketplace_my_listing_statuses'].includes(name))return {data:null,error:{code:'PGRST202',message:'Function missing'}};
  if(mode==='statusMissing'&&name==='market_queue')return {data:null,error:{code:'PGRST202',message:'Function missing'}};
  if(mode==='service'&&name==='marketplace_merchant_readiness')throw Error('Service unavailable');
  if(mode==='denied'&&name==='marketplace_merchant_readiness')return {data:{operator_authorized:false,profile_complete:true,published:false,approved:true,selected_count:0,reviewed_count:0}};
  if(mode==='denied'&&name==='market_queue')return {data:null,error:{code:'42501',message:'Permission denied'}};
  if(name==='marketplace_merchant_readiness')return {data:{operator_authorized:true,profile_complete:true,published:store.published,approved:true,selected_count:listed.size,reviewed_count:0,payment_schema_available:true,location_schema_available:true,branch_id:store.branch_id||null}};
  if(name==='market_queue')return {data:[{id:bid,town:store.town,state:'Approved',products:[...listed].map(id=>({id,published:true}))}]};
  if(name==='market_action'){
   window.testWrites.push({rpc:name,args});
   if(mode==='bulkMissing')return {data:null,error:{code:'PGRST202',message:'Function missing'}};
   if(args.shop!==bid||!args.accepted)return {error:{code:'42501',message:'Not allowed'}};
   for(const p of args.ids)args.op==='Publish'?listed.add(p):listed.delete(p);
   return {data:null};
  }
  if(name==='register_list_deliveries')return {data:null,error:{code:'PGRST202',message:'function missing'}};
  return {data:null,error:null};
 }};
 window.DogoData={sb,requireSession:async()=>({session:{user:{id:'fixture-owner'}},profile:{business_id:bid,role:'admin'}}),
 boot:async()=>({offline:location.search==='?cached',session:{user:{id:'fixture-owner'}},businessId:bid,business:{name:'Fixture Shop'},profile:{role:'admin'},platform:null}),paymentApi:async()=>({gateways:[{gateway:'paystack',configured:false}]}),kes:n=>'KES '+Number(n).toFixed(2)};
})();`;
const browser=await chromium.launch({...process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{}});
try{
 for(const width of [360,768,1280]){
  const page=await browser.newPage({viewport:{width,height:900}});page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const u=new URL(route.request().url());if(u.hostname!=='localhost')return route.abort();
   if(u.pathname.startsWith('/api/marketplace/merchant/'))return route.fulfill({json:u.pathname.endsWith('/issues')?{success:true,issues:[{id:'issue',kind:'refund',status:'open',order_id:'fixture-order',message:'Refund request fixture'}]}:{success:true,orders:[],more:false}});
   const rel=u.pathname.slice(1);if(!/^[a-zA-Z0-9/_.-]+$/.test(rel))return route.abort();
   try{let body=read(rel);if(rel.endsWith('.html'))body=body.replace(/<script\b[^>]*src="https:[^>]*><\/script>/gi,'').replace(/<script\b[^>]*src="assets\/js\/dogo-data.js"[^>]*><\/script>/,'<script>'+fixture+'testStoreState.mode='+JSON.stringify(u.searchParams.get('testMode')||'healthy')+';</script>');return route.fulfill({contentType:rel.endsWith('.html')?'text/html':rel.endsWith('.css')?'text/css':'application/javascript',body});}catch{return route.fulfill({status:404,body:''});}
  });
  await page.goto('http://localhost:8765/marketplace-admin.html');
  const tab=name=>page.locator('nav a[href="#'+name+'"]').click();
  await tab('catalogue');
  await page.locator('#listing-rows input[type=checkbox]').waitFor();
  await page.goto('http://localhost:8765/marketplace-admin.html?cached');
  await page.waitForFunction(()=>document.querySelector('#setup-status').textContent.includes('Approved'));
  await tab('storefront');
  await page.locator('#m-name').fill('Reconnect draft');
  await page.context().setOffline(true);
  await page.waitForFunction(()=>document.querySelector('#save-storefront').disabled);
  await page.context().setOffline(false);
  await page.waitForFunction(()=>!document.querySelector('#save-storefront').disabled);
  assert.equal(await page.locator('#m-name').inputValue(),'Reconnect draft');
  await tab('catalogue');
  await page.locator('#rules').check();
  await page.locator('#listing-rows input[type=checkbox]').check();
  await page.locator('#publish-products').click();
  await page.waitForFunction(()=>document.querySelector('#listing-rows').textContent.includes('Published'));
  const publish=await page.evaluate(()=>testWrites.find(w=>w.rpc==='market_action'));
  assert.deepEqual(publish.args.ids,['00000000-0000-0000-0000-000000000301']);assert.equal(publish.args.op,'Publish');assert.equal(publish.args.accepted,true);
  assert.equal(await page.evaluate(()=>testWrites.some(w=>w.table==='products')),false,'publishing must not duplicate products');
  await tab('storefront');
  await page.locator('#m-name').fill('<img src=x onerror=alert(1)>');await page.locator('#store-preview').click();
  assert.equal(await page.locator('#store-preview-body h3').textContent(),'<img src=x onerror=alert(1)>');assert.equal(await page.locator('#store-preview-body img').count(),0);
  await page.locator('#store-preview-close').click();await page.locator('#m-name').fill('Fixture Shop');
  await page.locator('#m-branch').selectOption('00000000-0000-0000-0000-000000000101');
  await page.getByRole('button',{name:'Save storefront',exact:true}).click();
  await page.waitForFunction(()=>testWrites.some(w=>w.table==='marketplace_stores'));
  assert.equal(await page.evaluate(()=>testWrites.find(w=>w.table==='marketplace_stores').payload.branch_id),'00000000-0000-0000-0000-000000000101');
  await page.goto('http://localhost:8765/marketplace-orders.html');
  await page.waitForFunction(()=>document.querySelector('#issue-cards').textContent.includes('Refund request fixture'));
  assert.match(await page.locator('#register-delivery-status').textContent(),/migration is missing|schema cache is stale/);
  assert.equal(await page.locator('#orders-status').textContent(),'No orders on this page.');
  assert.deepEqual(errors,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('Catalogue publishing, branch setup, safe preview and orders recovery at '+width+'px');
  for(const mode of ['missing','statusMissing','denied','deniedSave','bulkMissing','service']){
   await page.goto('http://localhost:8765/marketplace-admin.html');
   await tab('catalogue');
   await page.locator('#listing-rows input[type=checkbox]').check();
   await page.locator('#rules').check();
   await tab('storefront');
   assert.match(await page.locator('#approval-status').textContent(),/Approved/);
   assert.equal(await page.locator('#m-publish').isChecked(),false);
   await page.locator('#m-name').fill('Unsaved name');
   await page.evaluate(m=>testStoreState.mode=m,mode);
   if(mode==='bulkMissing'){
    await page.locator('#m-branch').selectOption('00000000-0000-0000-0000-000000000101');
    await tab('catalogue');
    await page.locator('#publish-products').click();
   }else if(mode==='deniedSave'){
    await page.locator('#save-storefront').click();
   }else{
    await tab('overview');
    await page.locator('#retry-store-access').click();
   }
   await page.waitForFunction(()=>document.querySelector('#publish-products').disabled&&!document.querySelector('#retry-store-access').disabled);
   assert.equal(await page.locator('#publish-products').isDisabled(),true);
   assert.equal(await page.locator('#unpublish-products').isDisabled(),true);
   assert.match(await page.locator('#listing-write-status').textContent(),mode==='denied'||mode==='deniedSave'?/shop admin/:mode==='service'?/could not be checked/:/store update/);
   if(mode==='denied'||mode==='deniedSave'){
    assert.equal(await page.locator('#save-storefront').isDisabled(),true);
    assert.equal(await page.locator('[data-market-write=listing]').isDisabled(),true);
    // Programmatic submission is also guarded; no extra write after denial.
    const before=await page.evaluate(()=>testWrites.length);
    await page.locator('#store-form').evaluate(form=>form.dispatchEvent(new Event('submit',{cancelable:true})));
    assert.equal(await page.evaluate(()=>testWrites.length),before);
   }else assert.equal(await page.locator('#save-storefront').isDisabled(),true,'writes require confirmed tenant access');
   assert.equal(await page.locator('#listing-rows input[type=checkbox]').isChecked(),true);
   assert.match(await page.locator('#selection-status').textContent(),/1 selected/);
   await page.evaluate(()=>testStoreState.mode='healthy');
   await tab('overview');
   await page.locator('#retry-store-access').click();
   await page.waitForFunction(()=>!document.querySelector('#publish-products').disabled&&!document.querySelector('#retry-store-access').disabled);
   assert.equal(await page.locator('#m-name').inputValue(),'Unsaved name');
   assert.equal(await page.locator('#listing-rows input[type=checkbox]').isChecked(),true);
   if(mode==='bulkMissing')assert.equal(await page.locator('#m-branch').inputValue(),'00000000-0000-0000-0000-000000000101');
   await tab('catalogue');
   await page.locator('#publish-products').click();
   await page.waitForFunction(()=>document.querySelector('#listing-rows').textContent.includes('Published'));
   assert.equal(await page.evaluate(()=>testWrites.filter(w=>w.rpc==='market_action').at(-1).args.ids.length),1);
   assert.equal(await page.evaluate(()=>testWrites.some(w=>w.table==='products')),false);
   assert.deepEqual(errors,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   console.log('My Store '+mode+' failure and retry at '+width+'px');
  }
  await page.close();
 }
}finally{await browser.close();}
