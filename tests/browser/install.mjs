// The Android installer itself requires a device. Simulate only its Capacitor boundary.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root = new URL('../../',import.meta.url);
const base = 'https://dogopos.co.ke';
const browser = await chromium.launch(process.env.DOGO_CHROMIUM_PATH ? {executablePath:process.env.DOGO_CHROMIUM_PATH} : {});
try {
 for (const native of [false,true]) {
  const page=await browser.newPage({viewport:{width:390,height:844},userAgent:'Android',serviceWorkers:'block'});
  const errors=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='allen-otty.github.io')return route.fulfill({body:'window.DOGO_BUILD = 2099010101;',headers:{'access-control-allow-origin':'*'}});
   if(url.origin!==base || url.pathname.startsWith('/downloads/'))return route.abort();
   const file=new URL(url.pathname.slice(1),root);
   if(!file.href.startsWith(root.href)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
   return route.fulfill({path:file.pathname});
  });
  if(native)await page.addInitScript(()=>{
    window.Capacitor={isNativePlatform:()=>true,Plugins:{AppUpdater:{
      getUpdateStatus:async()=>({state:localStorage.state||'idle',percent:49}),
      downloadUpdate:async()=>{localStorage.count=String(Number(localStorage.count||0)+1);localStorage.state='downloading';},
      installUpdate:async()=>{localStorage.opened='yes';return {state:'installer'};}
    }}};
  });
  await page.goto(base+'/download.html#android');
  const capture=async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.DOGO_SCREENSHOTS)await page.screenshot({path:process.env.DOGO_SCREENSHOTS+'/'+name+'.png'});
  };
  if(native){
    await page.getByRole('button',{name:'Download update'}).click();
    await page.getByText(/49%/).waitFor();
    await page.evaluate(()=>localStorage.state='ready');
    await page.reload();
    const install=page.getByRole('button',{name:'Install update'});
    await install.waitFor();
    assert.equal(await page.evaluate(()=>localStorage.opened),undefined);
    await capture('android-install');
    await install.click();
    await page.getByText(/Confirm Update/).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.opened),'yes');
    assert.equal(await page.evaluate(()=>localStorage.count),'1');
    await page.evaluate(()=>localStorage.state='failed');
    await page.reload();
    await page.getByRole('button',{name:'Retry download'}).waitFor();
    assert.equal(await install.isVisible(),false);
  }else{
    assert.equal(await page.locator('#downloadApk').getAttribute('href'),base+'/downloads/Dogo-POS.apk');
    assert.equal(await page.locator('#installWeb').isVisible(),false);
    await page.evaluate(()=>{
      const event=new Event('beforeinstallprompt',{cancelable:true});
      event.prompt=async()=>{window.promptCalls=(window.promptCalls||0)+1;};
      event.userChoice=Promise.resolve({outcome:'accepted'});
      window.dispatchEvent(event);
      window.scrollTo(0,0);
    });
    await capture('browser-install');
    await page.getByRole('button',{name:'Install web app'}).click();
    assert.equal(await page.evaluate(()=>window.promptCalls),1);
    await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
    await page.getByText(/Web app installed/).waitFor();
  }
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(native?'Android update UI passed with simulated plugin':'APK link and web install prompt handling passed');
 }
}finally{await browser.close();}
