// Use the real catalogue and settings screens with isolated shop and gateway responses.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root=new URL('../../',import.meta.url);
const base='https://localhost:8765';
const imageBase='https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/';
const shop={slug:'lakeview',store_name:'Lakeview Grocers',town:'Kisumu',category:'Household',whatsapp:'254700000000'};
const items=[
  {...shop,product_id:'1',name:'Laundry powder',unit:'kg',price:250},
  {...shop,product_id:'2',name:'Soap',unit:'piece',price:80,photo_url:imageBase+'unavailable.png'},
  {...shop,product_id:'3',name:'Basket',unit:'piece',price:null,photo_url:imageBase+'basket.png'}
];
const browser=await chromium.launch(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{});
try{
 for(const width of [320,390,768,1280]){
  const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(9000);
  const errors=[],writes=[];
  let ready=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.url()===imageBase+'basket.png')return route.fulfill({path:new URL('icons/icon-192.png',root).pathname});
   if(url.pathname.includes('/rest/v1/rpc/')){
    const rpc=url.pathname.split('/').pop();
    if(!['marketplace_browse_products','marketplace_browse_stores','dogo_sponsored_products'].includes(rpc))return route.abort();
    return route.fulfill({json:rpc==='marketplace_browse_products'?items:rpc==='marketplace_browse_stores'?[{...shop,name:shop.store_name}]:[]});
   }
   if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('supabase'))return route.fulfill({contentType:'text/javascript',body:`
    window.supabase={createClient:()=>({
      auth:{getSession:async()=>({data:{session:{user:{id:'shop',email_confirmed_at:'yes',email:'owner@example.test'}}}}),onAuthStateChange(){}},
      from:table=>({data:table==='profiles'?{active:true,id:'shop',role:'admin',business_id:'shop'}:table==='businesses'?{id:'shop',name:'Lakeview Grocers'}:[],select(){return this},eq(){return this},limit(){return this},maybeSingle(){return this}}),
      functions:{invoke:async()=>({data:null})},rpc:async()=>({data:[]})
    })};`});
   if(url.origin!==base)return route.abort();
   if(url.pathname.startsWith('/api/')){
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname==='/api/marketplace/merchant/readiness')return route.fulfill({json:{success:true,state:ready?'sandbox':'schema'}});
    return route.fulfill(ready?{json:{success:true,gateways:[{gateway:'paystack',ready:false,enabled:false,configured:true}]}}:{status:503,json:{success:false}});
   }
   const file=new URL(url.pathname.slice(1),root);
   if(!file.href.startsWith(root.href)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
   return route.fulfill({path:file.pathname});
  });
  const capture=async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow '+width);
    if(process.env.DOGO_SCREENSHOTS&&width===390)await page.screenshot({path:process.env.DOGO_SCREENSHOTS+'/'+name+'.png'});
  };
  await page.goto(base+'/marketplace.html');
  const cards=page.locator('#products .product-card');
  await cards.first().waitFor();
  await page.locator('#product-heading').evaluate(h=>h.scrollIntoView({block:'start',behavior:'instant'}));
  await cards.nth(1).locator('.product-placeholder').waitFor();
  for(const color of ['#1e2a78','#5b0fa8','#0b5d3b','#7a0c0c','#003032']){
    await page.evaluate(key=>DogoTheme.apply(key,true),color);
    assert.ok((await cards.first().boundingBox()).height<330);
    assert.ok((await cards.first().boundingBox()).width>=Math.min(560,width-45));
    assert.match(await cards.first().locator('.price').textContent(),/250.00 \/ kg/);
    assert.match(await cards.nth(1).locator('.price').textContent(),/80.00 \/ piece/);
    assert.ok(await cards.nth(2).locator('img').count());
  }
  await capture('shop-layout');
  await cards.first().locator('.product-visual').click();
  await page.locator('#product-dialog').waitFor();
  assert.match(await page.locator('#details-body').textContent(),/Sold per kg/);
  await page.locator('#details-close').click();
  await cards.first().locator('button.dogo-btn--primary').click();
  await page.locator('#cart').waitFor();
  await page.waitForSelector('#mobile-cart-toggle[aria-current]',{state:'attached'});
  await page.locator('#cart-close').click();
  await page.waitForSelector('.market-mobile-nav a[aria-current]',{state:'attached'});
  assert.equal(await page.locator('#mobile-cart-toggle').textContent(),'Cart (1)');
  await page.goto(base+'/settings.html#tab-paystack');
  await page.waitForFunction(()=>document.getElementById('badgePaystackConfig').textContent==='UNVERIFIED');
  assert.equal(await page.locator('#btnSavePaystack').isVisible(),false);
  await page.locator('#marketPaymentStatus').filter({hasText:'Order storage is incomplete'}).waitFor();
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  const tab=await page.locator('.settings-tab-btn.is-active').boundingBox();
  assert.ok(tab.x>=0&&tab.x+tab.width<=width,'active settings tab is in view');
  await capture('payment-setup');
  ready=true;
  await page.locator('#retryPaystack').click();
  await page.locator('#btnSavePaystack').waitFor();
  await page.locator('#marketPaymentStatus').filter({hasText:'Test mode only'}).waitFor();
  assert.deepEqual(writes,[]);
  assert.deepEqual(errors,[]);
  console.log('Product cards, cart and Paystack retry passed at '+width+'px');
  await page.close();
 }
}finally{await browser.close();}
