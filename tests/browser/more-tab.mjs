// Real account, shell and My Store scripts. Replace only the remote client.
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../../', import.meta.url);
const base = 'https://pos.invalid';
const client = `(()=>{
  const role = localStorage.getItem('role') || 'admin';
  const user = {id:'test-user',email:'owner@example.test',email_confirmed_at:'2026-01-01'};
  const profile = {id:user.id,role,active:true,business_id:'shop',full_name:'Amani K.'};
  const business = {id:'shop',name:'Lakeview Grocers',business_type:'Retail'};
  const store = {...business,slug:'lakeview',town:'Kisumu',published:true};
  const tables = {profiles:role==='buyer'?null:profile, businesses:business, marketplace_stores:store,
    marketplace_moderation:{approved:true}, products:[{id:'soap',name:'Soap',price:45}]};
  window.supabase = {createClient:()=>({
    auth:{getSession:async()=>({data:{session:{user}}}),getUser:async()=>({data:{user}}),onAuthStateChange(){}},
    functions:{invoke:async()=>({data:null})},
    rpc:async name=>({data: name==='market_queue'?[{...store,state:'Approved',products:[]}]:
      name==='marketplace_merchant_readiness'?{published:true,approved:true,operator_authorized:true}:[]}),
    from:table=>({data:table in tables?tables[table]:[], select(){return this},eq(){return this},
      order(){return this},range(){return this},limit(){return this},in(){return this},maybeSingle(){return this},then(resolve){return Promise.resolve({data:this.data}).then(resolve)}})
  })};
})();`;
const browser = await chromium.launch(process.env.DOGO_CHROMIUM_PATH?{executablePath:process.env.DOGO_CHROMIUM_PATH}:{});
try {
  for(const width of [320, 390, 768, 1280]){
    const page=await browser.newPage({viewport:{width,height:880}, serviceWorkers:'block'});
    const errors=[];
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='cdn.jsdelivr.net' && url.pathname.includes('supabase'))return route.fulfill({body:client,contentType:'application/javascript'});
      if(url.origin!==base)return route.abort();
      const rel=url.pathname.slice(1).replace(/^(my-dogo|marketplace-admin)$/,'$1.html');
      const file=new URL(rel,root);
      if(!file.href.startsWith(root.href)||!fs.existsSync(file))return route.abort();
      return route.fulfill({path:file.pathname});
    });
    const take=async name=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow at '+width);
      if(process.env.DOGO_SCREENSHOTS)await page.screenshot({path:process.env.DOGO_SCREENSHOTS+'/'+name+'-'+width+'.png'});
    };
    const more=page.locator('#dogoMobileMore');
    await page.goto(base+'/my-dogo?account=1');
    await more.waitFor();
    assert.equal(await page.locator('.dogo-buyer-primary,.dogo-sidebar,#dogoNavToggle').count(),0);
    await take('account');
    await more.click();
    await page.locator('#dogoMore').waitFor();
    assert.equal(await more.getAttribute('aria-current'),'page');
    assert.equal(await page.locator('main').isVisible(),false);
    assert.equal(await page.locator('a[href="admin/index.html"]').count(),0);
    await take('more');
    const search=page.locator('#dogoToolSearch');
    await search.fill('paystack');
    assert.equal(await page.locator('.dogo-tools a:visible').count(),1);
    await search.fill('theme');
    assert.ok(await page.locator('#dogoMore .dogo-appearance-select').isVisible());
    await search.fill('no matching tools');
    assert.ok(await page.locator('#dogoToolEmpty').isVisible());
    await search.fill('');
    for(const key of ['#1e2a78','#5b0fa8','#0b5d3b','#7a0c0c','#003032']){
      await page.locator('#dogoMore select.dogo-appearance-select').selectOption(key);
      assert.equal(await page.locator('main .dogo-appearance-select').inputValue(),key);
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.dogoPalette),key.slice(1));
    }
    await page.goBack();
    assert.ok(await page.locator('#home').isVisible());
    await page.goForward();
    await page.locator('details[data-group="my store"] summary').click();
    await page.locator('.dogo-tools a[href="marketplace-admin.html"]').click();
    await page.locator('#setup-checklist a[href="#catalogue"]').waitFor();
    await take('store');
    await page.context().setOffline(true);
    const bar=page.locator('.dogo-sync-status');
    await bar.waitFor();
    assert.match(await bar.textContent(),/Offline/);
    const box=await bar.boundingBox(),tabs=await more.boundingBox();
    if(width<900)assert.ok(box.y+box.height<=tabs.y+1,'Offline status covers navigation');
    await more.click();
    await page.locator('#dogoBackBtn').click();
    await page.locator('#store-setup').waitFor();
    await page.context().setOffline(false);
    await bar.waitFor({state:'hidden'});
    await page.waitForFunction(()=>!document.getElementById('retry-store-access').disabled);
    assert.equal(await page.locator('#submit-shop').isVisible(),false);
    await page.locator('#setup-checklist a[href="#catalogue"]').click();
    assert.equal(await page.locator('.dogo-section-tabs [aria-current]').innerText(),'Catalogue');
    await page.locator('#product-filter').fill('Soap');
    await page.locator('#listing-rows input').check();
    await more.click();
    await page.locator('#dogoBackBtn').click();
    await page.locator('#listing-rows input').waitFor();
    assert.equal(await page.locator('#product-filter').inputValue(),'Soap');
    assert.ok(await page.locator('#listing-rows input').isChecked());
    await page.locator('a[href="#insights"]').click();
    await page.locator('#insights a[href="operations.html"]').waitFor();
    await page.evaluate(()=>DogoShell.render({
      businessName:'Lakeview Grocers',role:'admin',isAdmin:true,userName:'Amani K.',roleLabel:'Owner / Admin',
      platform:{isPrimaryOwner:true,ownId:'shop',activeId:'shop',businesses:[
        {id:'shop',name:'Lakeview Grocers',business_type:'Retail'},
        {id:'second',name:'Second shop',business_type:'Retail'}
      ]},
      onSwitch:id=>window.testSwitch=id,onLogout:()=>window.testSignOut=true
    }));
    await more.click();
    await page.locator('#dogoBizSel').selectOption('second');
    assert.equal(await page.evaluate(()=>window.testSwitch),'second');
    assert.ok(await page.locator('a[href="admin/index.html"]').isVisible());
    await page.locator('#dogoSideOut').click();
    assert.ok(await page.evaluate(()=>window.testSignOut));
    await page.goto(base+'/catalog.html');
    await page.locator('#publishCatalogue').waitFor();
    assert.equal(await page.locator('#dogoMoreTitle').textContent(),'More');
    await page.locator('#publishCatalogue').click();
    await page.locator('#product-filter').waitFor();
    await page.evaluate(()=>localStorage.setItem('role','teller'));
    await page.goto(base+'/catalog.html');
    await page.waitForFunction(()=>document.querySelector('.dogo-topbar__who b')?.textContent==='Amani K.');
    assert.equal(await page.locator('#publishCatalogue').isVisible(),false);
    await page.goto(base+'/my-dogo.html?account=1&panel=more');
    await search.waitFor();
    assert.equal(await page.locator('#dogoNavRoot a[href="marketplace-admin.html"], #dogoNavRoot a[href="reports.html"]').count(),0);
    await page.evaluate(()=>window.DogoBack());
    await page.locator('#home').waitFor();
    assert.equal(page.url(),base+'/my-dogo.html?account=1');
    await page.evaluate(()=>localStorage.setItem('role','buyer'));
    await page.goto(base+'/my-dogo?account=1');
    await page.locator('#newPos').waitFor();
    assert.equal(await more.count(),0);
    assert.equal(await page.locator('.dogo-buyer-primary [aria-current]').textContent(),'Account');
    assert.deepEqual(errors,[]);
    console.log('More, account and store role navigation passed at '+width+'px');
    await page.close();
  }
} finally { await browser.close(); }
