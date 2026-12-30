import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=new URL('../../',import.meta.url);
const files=fs.readdirSync(root).filter(x=>x.endsWith('.html')).concat(['admin/index.html','admin/revenue.html','pos-system-kenya/index.html','inventory-management-kenya/index.html','restaurant-pos-kenya/index.html','pos-system-kenya/locations/index.html']);
const palettes={'#003032':'#123c2e','#1e2a78':'#1e2a78','#5b0fa8':'#5b0fa8','#0b5d3b':'#0b5d3b','#7a0c0c':'#7a0c0c'};
const browser=await chromium.launch({...process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{}});
const failures=[];let checked=0;
try{
 for(const width of [360,768,1280]){
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
  const page=await context.newPage();
  await page.route('**/*',route=>{
   const u=new URL(route.request().url());if(u.hostname!=='localhost')return route.abort();
   const rel=decodeURIComponent(u.pathname.slice(1));if(rel.includes('..'))return route.abort();
   const file=new URL(rel,root);if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
   let body=fs.readFileSync(file);
   if(rel.endsWith('.html')){
    let html=body.toString().replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,t=>/dogo-(theme|ui)\.js/.test(t)?t:'');
    if(html.includes('dogoNavRoot'))html=html.replace('</body>','<script src="/assets/js/app-shell.js"></script><script>DogoShell.render({businessName:"Fixture Merchant",businessType:"Retail Shop",role:"admin",isAdmin:true});</script></body>');
    body=html;
   }
   return route.fulfill({contentType:rel.endsWith('.html')?'text/html':rel.endsWith('.css')?'text/css':rel.endsWith('.js')?'application/javascript':'application/octet-stream',body});
  });
  for(const [key,color] of Object.entries(palettes)){
   await page.goto('http://localhost:8765/marketplace.html');
   await page.evaluate(key=>{localStorage.setItem('dogo_appearance_v1',key);},key);
   for(const file of files){
    await page.goto('http://localhost:8765/'+file,{waitUntil:'domcontentloaded'});
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    const result=await page.evaluate(()=>({color:getComputedStyle(document.documentElement).getPropertyValue('--dogo-brand-forest').trim(),width:document.documentElement.scrollWidth,viewport:innerWidth,overflow:[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>innerWidth+2&&e.getBoundingClientRect().width>0).slice(0,3).map(e=>e.tagName+'.'+e.className)}));
    checked++;
    if(result.color!==color||result.width>width+2)failures.push({file,key,width,...result});
   }
  }
  await context.close();
 }
}finally{await browser.close();}
console.log(JSON.stringify({checked,failures},null,2));
assert.equal(failures.length,0,'theme or responsive module failures');
