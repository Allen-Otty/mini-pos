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
  if((mode==='missing'||mode==='deniedSave')&&['marketplace_merchant_readiness','marketplace_my_listing_statuses'].includes(name))return {data:null,error:{code:'PGRST202',message:'Function missing'}};
  if(mode==='statusMissing'&&name==='marketplace_my_listing_statuses')return {data:null,error:{code:'PGRST202',message:'Function missing'}};
  if(mode==='service'&&name==='marketplace_merchant_readiness')throw Error('Service unavailable');
  if(mode==='denied'&&name==='marketplace_merchant_readiness')return {data:{operator_authorized:false,profile_complete:true,published:false,approved:true,selected_count:0,reviewed_count:0}};
  if(mode==='denied'&&name==='marketplace_my_listing_statuses')return {data:null,error:{code:'42501',message:'Permission denied'}};
  if(name==='marketplace_merchant_readiness')return {data:{operator_authorized:true,profile_complete:true,published:store.published,approved:true,selected_count:listed.size,reviewed_count:0,payment_schema_available:true,location_schema_available:true,branch_id:store.branch_id||null}};
  if(name==='marketplace_my_listing_statuses')return {data:args.p_products.map(product_id=>({product_id,status:listed.has(product_id)?'Awaiting review':'POS only'}))};
  if(name==='marketplace_publish_products'){window.testWrites.push({rpc:name,args});if(mode==='bulkMissing')return {data:null,error:{code:'PGRST202',message:'Function missing'}};for(const p of args.p_products)args.p_publish?listed.add(p):listed.delete(p);return {data:listed.size};}
  if(name==='register_list_deliveries')return {data:null,error:{code:'PGRST202',message:'function missing'}};
  return {data:null,error:null};
 }};
 window.DogoData={sb,boot:async()=>({businessId:bid,business:{name:'Fixture Shop'},profile:{role:'admin'},platform:null}),paymentApi:async()=>({gateways:[{gateway:'paystack',configured:false}]}),kes:n=>'KES '+Number(n).toFixed(2)};
})();`;
const browser=await chromium.launch({...process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{}});
try{
 for(const width of [360,768,1280]){
  const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const u=new URL(route.request().url());if(u.hostname!=='localhost')return route.abort();
   if(u.pathname.startsWith('/api/marketplace/merchant/'))return route.fulfill({json:u.pathname.endsWith('/issues')?{success:true,issues:[{id:'issue',kind:'refund',status:'open',order_id:'fixture-order',message:'Refund request fixture'}]}:{success:true,orders:[],more:false}});
   const rel=u.pathname.slice(1);if(!/^[a-zA-Z0-9/_.-]+$/.test(rel))return route.abort();
   try{let body=read(rel);if(rel.endsWith('.html'))body=body.replace(/<script\b[^>]*src="https:[^>]*><\/script>/gi,'').replace(/<script\b[^>]*src="assets\/js\/dogo-data.js"[^>]*><\/script>/,'<script>'+fixture+'testStoreState.mode='+JSON.stringify(u.searchParams.get('testMode')||'healthy')+';</script>');return route.fulfill({contentType:rel.endsWith('.html')?'text/html':rel.endsWith('.css')?'text/css':'application/javascript',body});}catch{return route.fulfill({status:404,body:''});}
  });
  await page.goto('http://localhost:8765/marketplace-admin.html');
  await page.locator('#merchant-section').waitFor({state:'visible'});
  await page.locator('#listing-rows input[type=checkbox]').check();
  await page.locator('#publish-products').click();
  await page.waitForFunction(()=>document.querySelector('#listing-rows').textContent.includes('Awaiting review'));
  const publish=await page.evaluate(()=>testWrites.find(w=>w.rpc==='marketplace_publish_products'));
  assert.deepEqual(publish.args.p_products,['00000000-0000-0000-0000-000000000301']);assert.equal(publish.args.p_publish,true);
  assert.equal(await page.evaluate(()=>testWrites.some(w=>w.table==='products')),false,'publishing must not duplicate products');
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
   await page.goto('http://localhost:8765/marketplace-admin.html?testMode='+mode);
   await page.locator('#merchant-section').waitFor({state:'visible'});
   assert.match(await page.locator('#approval-status').textContent(),/approved.*unpublished/);
   await page.locator('#listing-rows input[type=checkbox]').check();
   await page.locator('#m-name').fill('Unsaved name');
   if(mode==='bulkMissing'){
    await page.locator('#m-branch').selectOption('00000000-0000-0000-0000-000000000101');
    await page.locator('#publish-products').click();
    await page.waitForFunction(()=>document.querySelector('#publish-products').disabled);
   }else if(mode==='deniedSave'){
    await page.locator('#save-storefront').click();
    await page.waitForFunction(()=>document.querySelector('#save-storefront').disabled);
   }
   assert.equal(await page.locator('#publish-products').isDisabled(),true);
   assert.equal(await page.locator('#unpublish-products').isDisabled(),true);
   assert.match(await page.locator('#listing-write-status').textContent(),mode==='denied'||mode==='deniedSave'?/operator access/:mode==='service'?/could not be checked/:/store update/);
   if(mode==='denied'||mode==='deniedSave'){
    assert.equal(await page.locator('#save-storefront').isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'List product',exact:true}).isDisabled(),true);
    // Programmatic submission is also guarded; no extra write after denial.
    const before=await page.evaluate(()=>testWrites.length);
    await page.locator('#store-form').evaluate(form=>form.dispatchEvent(new Event('submit',{cancelable:true})));
    assert.equal(await page.evaluate(()=>testWrites.length),before);
   }else assert.equal(await page.locator('#save-storefront').isDisabled(),false,'legacy per-item/store writes still use tenant RLS');
   assert.equal(await page.locator('#listing-rows input[type=checkbox]').isChecked(),true);
   assert.match(await page.locator('#selection-status').textContent(),/1 selected/);
   await page.evaluate(()=>testStoreState.mode='healthy');
   await page.locator('#retry-store-access').click();
   await page.waitForFunction(()=>!document.querySelector('#publish-products').disabled&&!document.querySelector('#retry-store-access').disabled);
   assert.equal(await page.locator('#m-name').inputValue(),'Unsaved name');
   assert.equal(await page.locator('#listing-rows input[type=checkbox]').isChecked(),true);
   if(mode==='bulkMissing')assert.equal(await page.locator('#m-branch').inputValue(),'00000000-0000-0000-0000-000000000101');
   await page.locator('#publish-products').click();
   await page.waitForFunction(()=>document.querySelector('#listing-rows').textContent.includes('Awaiting review'));
   assert.equal(await page.evaluate(()=>testWrites.filter(w=>w.rpc==='marketplace_publish_products').at(-1).args.p_products.length),1);
   assert.equal(await page.evaluate(()=>testWrites.some(w=>w.table==='products')),false);
   assert.deepEqual(errors,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   console.log('My Store '+mode+' failure and retry at '+width+'px');
  }
  await page.close();
 }
}finally{await browser.close();}
