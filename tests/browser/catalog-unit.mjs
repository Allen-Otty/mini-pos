// Exercise the real confirmation and its write payload with no external network.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root=new URL('../../',import.meta.url),base='https://local.test';
const browser=await chromium.launch(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{});
try {
 const page=await browser.newPage({viewport:{width:390,height:850},serviceWorkers:'block'});
 page.setDefaultTimeout(6000);
 const errors=[];
 page.on('pageerror',e=>{console.error(e.message); errors.push(e.message)});
 await page.route('**/*',route=>{
  const url=new URL(route.request().url()),file=new URL(url.pathname.slice(1),root);
  if(url.origin!==base||!file.href.startsWith(root.href)||!fs.existsSync(file))return route.abort();
  if(url.pathname==='/assets/js/dogo-data.js')return route.fulfill({contentType:'text/javascript',body:`
   const sample={business_id:'shop',id:'soap',name:'Soap 100g',price:40,unit:'kg',stock:6};
   window.writes=[];
   window.DogoData={sb:{from:()=>({data:[{...sample}],select(){return this},eq(){return this},order(){return this},
     update(patch){writes.push(patch);return this},limit:async()=>({data:[]})})},
    boot:async()=>({businessId:'shop',profile:{id:'admin',role:'admin'},business:{},isAdmin:true}),
    Offline:{lsGet:(k,v)=>v,lsSet(){},isOnline:()=>true,cacheGet(){},cacheSet(key,id,val){if(key==='sell_products')window.saved=val},productQueue:()=>[]},
    withTimeout:x=>x,kes:String,esc:String,toast:()=>{}};
  `});
  return route.fulfill({path:file.pathname});
 });
 await page.goto(base+'/catalog.html');
 const button=page.getByRole('button',{name:'Sell as Piece'});
 page.once('dialog',d=>d.dismiss());await button.click();
 assert.deepEqual(await page.evaluate(()=>writes),[]);
 page.once('dialog',d=>d.accept());await button.click();
 await button.waitFor({state:'hidden'});
 const {writes,saved}=await page.evaluate(()=>({writes,saved}));
 assert.deepEqual(writes,[{unit:'piece'}]);
 assert.equal(saved[0].stock,6);assert.equal(saved[0].price,40);assert.equal(saved[0].unit,'piece');
 assert.deepEqual(errors,[]);
 console.log('Sell as Piece cancellation, confirmation and till cache passed');
}finally{await browser.close();}
