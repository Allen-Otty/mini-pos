// Exercise buyer pages under the Android origin without contacting any real service.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
const root=new URL('../../',import.meta.url),base='https://dogo-pos.app';
const pid='00000000-0000-0000-0000-000000000301';
const product={product_id:pid,slug:'sample',name:'Tea',price:100,unit:'piece',store_name:'Fixture',town:'Town'};
const order={id:pid,store_name:'Fixture',status:'completed',created_at:new Date().toISOString(),total:90,
 items:[{product_id:pid,name:'Tea',unit_price:100,quantity:1}],subtotal:100,delivery_fee:0,voucher_discount:10};
const auth=`
const user={id:'buyer',email_confirmed_at:'yes'};
const sb={auth:{getSession:async()=>({data:{session:{user,access_token:'fixture'}}}),
getUser:async()=>({data:{user}}),onAuthStateChange(){}},
from:()=>({data:[],select(){return this},eq(){return this},maybeSingle(){return {data:null}}}),
rpc:async(name,input)=>({data:{coins:7,code:'local',vouchers:[{shop:'local',name:'Fixture',amount:10,
minimum:70,collected:!!input?.collect,orderCoins:5,reviewCoins:2,referralCoins:10}]}})};
window.supabase={createClient:()=>sb};`;
const browser=await chromium.launch(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
 page.setDefaultTimeout(8000);
 const errors=[],actions=[];
 let liked=false,comment='',review=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   if(req.method()==='OPTIONS')return route.fulfill({headers:{'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'* ,authorization,content-type,apikey','Access-Control-Allow-Methods':'POST, GET'}});
   const ok=json=>route.fulfill({json,headers:{'Access-Control-Allow-Origin':base}});
   if(path.startsWith('/rest/v1/rpc/')){
     const rpc=path.split('/').pop();
     if(rpc==='marketplace_browse_products'||rpc==='marketplace_offers')return ok([product]);
     if(rpc==='marketplace_extras')return ok([{product_id:pid,verified:true,likes:Number(liked),liked,comments:comment?[{mine:true,comment}]:[],
       gallery:['https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/second.jpg'],
       video:[pid,pid,pid+'.mp4'].join('/'),rating:4,reviews:[{rating:4,comment:'Good'}],was_price:120,offer_ends:'2099-01-01T00:00Z'}]);
     if(rpc==='market_react'){
       assert.equal(req.headers().authorization,'Bearer fixture');
       const {action,body}=req.postDataJSON();actions.push(action);
       if(action==='like')liked=true;
       if(action==='comment')comment=body;
       if(action==='remove')comment='';
       return ok(null);
     }
     return ok([]);
   }
   if(path.startsWith('/api/marketplace/')){
     assert.equal(url.origin,'https://dogopos.co.ke');
     assert.equal(req.headers().authorization,'Bearer fixture');
     if(path.endsWith('/reviews')){review=req.postDataJSON();return ok({success:true});}
     return ok({success:true,orders:[order],order,issues:[]});
   }
   if(url.hostname==='cdn.jsdelivr.net' && path.includes('supabase'))return route.fulfill({contentType:'text/javascript',body:auth});
   if(url.origin!==base)return route.abort();
   const file=new URL(path.slice(1),root);
   if(!file.href.startsWith(root.href)||!existsSync(file))return route.abort();
   return route.fulfill({path:file.pathname});
 });
 await page.goto(base+'/marketplace.html');
 await page.locator('#market-offers').getByText('Flash sales').waitFor();
 await page.locator('#products .market-verified').first().waitFor();
 await page.locator('#products .product-visual').first().click();
 await page.locator('#details-body video').waitFor();
 await page.getByRole('button',{name:/♡ Like/}).click();
 await page.getByRole('button',{name:/♥ Liked/}).waitFor();
 await page.locator('.market-discussion textarea').fill('Is this in stock?');
 await page.getByText('Post comment').click();
 await page.getByText('Remove my comment').click();
 await page.getByText('Post comment').waitFor();
 assert.deepEqual(actions,['like','comment','remove']);
 await page.goto(base+'/my-dogo.html?account=1');
 await page.locator('#account-orders summary').click();
 await page.locator('#account-orders').getByText(/KES 90/).waitFor();
 await page.locator('#account-rewards summary').click();
 await page.getByText('Collect voucher').click();
 await page.getByText(/Collected ·/).waitFor();
 await page.evaluate(()=>localStorage.setItem('dogo_marketplace_tracking:buyer','a'.repeat(64)));
 await page.goto(base+'/marketplace-order.html');
 await page.getByText('Send review').click();
 await page.getByText('Thank you').waitFor();
 assert.equal(review.order_id,order.id);
 assert.equal(review.product_id,pid);
 assert.equal(review.rating,5);
 assert.deepEqual(errors,[]);
 console.log('Buyer offers, verified badge, video, likes/comments, account orders, voucher and review passed');
}finally{await browser.close();}
