import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>fs.readFileSync(new URL('../../'+p,import.meta.url),'utf8');
// Use actual shared styles and shell, but deliberately no production request.
// Public page markup is rendered without data scripts; identity route has a
// separate unit assertion. Merchant shell is exercised with a known teller.
const shop=read('marketplace.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,tag=>tag.includes('dogo-theme.js')?tag:'');
const account=read('my-dogo.html').replace(/<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2"><\/script>/,'<script>window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})};</script>');
const shell='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/css/theme.css"><script src="/assets/js/dogo-theme.js"></script></head><body><div id="dogoHeaderRoot"></div><div id="dogoNavRoot"></div><main class="dogo-page"><h1>Register</h1><button class="dogo-btn dogo-btn--primary">Pay</button></main><script src="/assets/js/app-shell.js"></script><script>DogoShell.render({businessName:"Test merchant",businessType:"Retail Shop",role:"teller",isAdmin:false,themeColor:"#5b0fa8"});</script></body></html>';
const browser=await chromium.launch({...(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{})});
try{
 for(const width of [360,768,1280]){
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.hostname!=='localhost')return route.abort();
   const p=url.pathname.slice(1);
   if(p==='marketplace.html')return route.fulfill({contentType:'text/html',body:shop});
   if(p==='my-dogo.html')return route.fulfill({contentType:'text/html',body:account});
   if(p==='sell.html')return route.fulfill({contentType:'text/html',body:shell});
   if(/^assets\/(css|js)\/[a-z0-9.-]+$/.test(p)&&fs.existsSync(new URL('../../'+p,import.meta.url)))return route.fulfill({contentType:p.endsWith('.js')?'application/javascript':'text/css',body:read(p)});
   return route.fulfill({status:404,body:''});
  });
  await page.goto('http://localhost:8765/my-dogo.html?join=1');
  await page.locator('#signupRoles').waitFor({state:'visible'});
  assert.equal(await page.locator('[name="signupRole"]').count(),2);
  await page.locator('#roleSeller').check();
  assert.equal(await page.locator('#roleSeller').isChecked(),true);
  assert.equal(await page.locator('#roleBuyer').isChecked(),false);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'signup overflow '+width);
  await page.goto('http://localhost:8765/marketplace.html');
  const selector=page.locator('[data-dogo-appearance] select');
  await selector.selectOption('#1e2a78');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--dogo-brand-forest').trim()),'#1e2a78');
  await page.reload();
  assert.equal(await selector.inputValue(),'#1e2a78');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'shop overflow '+width);
  await page.goto('http://localhost:8765/sell.html');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--dogo-brand-forest').trim()),'#1e2a78');
  assert.equal(await page.locator('.dogo-mobile-primary').isVisible(),width<900);
  assert.equal(await page.locator('.dogo-mobile-primary a[href="settings.html"]').count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'shell overflow '+width);
  await page.goto('http://localhost:8765/marketplace.html');
  assert.equal(await selector.inputValue(),'#1e2a78','tenant-specific palette did not overwrite personal preference');
  await page.close();
  console.log('Unified buyer/merchant palette and navigation at '+width+'px');
 }
}finally{await browser.close();}
