"""Run after npm run build with Python Playwright and Chromium. No network traffic."""
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
import shutil

base = 'https://shop.invalid'
root = Path('dist').resolve()
stub = """
let available=!location.search.includes('partial');
const ctx={session:{user:{id:'a'}},profile:{role:'admin',branch_id:'main'},businessId:'shop'};
const store={name:'Fixture',town:'Town',slug:'fixture',published:false};
const actions=[];
window.DogoData={boot:async()=>({...ctx,offline:!navigator.onLine}),requireSession:async()=>({...ctx,profile:{...ctx.profile,business_id:'shop'}}),kes:String,
 sb:{rpc:async(name,args)=>{
 if(name==='market_queue'&&!available)return {error:{code:'PGRST202'}};
 if(name==='market_action')actions.push(args);
 return {data:name==='market_queue'?[{...store,id:'shop',state:'Draft',products:[]}]:{operator_authorized:true}};
 },from:table=>{
 const data=({marketplace_stores:store,products:[{id:'item',name:'Soap',price:40},{id:'tracked',name:'Tracked',track_serials:true,price:100}],marketplace_listings:[]})[table];
 return {data,select(){return this},eq(){return this},order(){return this},in(){return this},range(){return this},maybeSingle(){return this}};
 }}};
"""

def intercept(route):
    url = urlparse(route.request.url)
    file = (root / url.path.lstrip('/')).resolve()
    if url.hostname != 'shop.invalid' or not file.is_relative_to(root) or not file.is_file():
        return route.abort()
    if file.name == 'dogo-data.js':
        return route.fulfill(body=stub,content_type='text/javascript')
    route.fulfill(path=file)

with sync_playwright() as api:
    browser=api.chromium.launch(executable_path=shutil.which('chromium'))
    page=browser.new_page(viewport={'width':390,'height':814},service_workers='block')
    page.set_default_timeout(3500)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('**/*',intercept)
    page.goto(base+'/marketplace-admin.html')
    assert not errors, errors
    for color in ['#003032','#1e2a78','#5b0fa8','#0b5d3b','#7a0c0c']:
        page.evaluate('c=>DogoTheme.apply(c,true)',color)
        page.locator('nav a[href="#catalogue"]').click()
        expect(page.locator('#listing-rows')).to_contain_text('Soap')
        page.locator('#listing-rows input').first.check()
        page.locator('nav a[href="#storefront"]').click()
        page.go_back()
        expect(page.locator('#listing-rows input').first).to_be_checked()
        page.go_forward()
        expect(page.locator('#store-form')).to_be_visible()
    page.locator('#m-town').fill('Draft town')
    page.reload()
    expect(page.locator('#m-town')).to_have_value('Draft town')
    page.locator('nav a[href="#catalogue"]').click()
    page.locator('#rules').check()
    page.locator('#publish-products').click()
    assert page.evaluate('actions[0]')==dict(shop='shop',op='Publish',ids=['item'],accepted=True)
    page.context.set_offline(True)
    page.reload()
    expect(page.locator('#market-status')).to_contain_text('Offline')
    expect(page.locator('body')).to_contain_text('Saved catalogue')
    page.context.set_offline(False)
    expect(page.locator('#listing-rows')).to_contain_text('Soap')
    assert not errors,errors
    page.goto(base+'/marketplace-admin.html?partial#listings-section')
    expect(page.locator('#market-status')).to_contain_text('Publishing is temporarily unavailable')
    expect(page.locator('#listing-rows')).to_contain_text('Soap')
    expect(page.locator('#publish-products')).to_be_disabled()
    page.evaluate('available=true')
    page.locator('nav a[href="#overview"]').click()
    page.locator('#retry-store-access').click()
    page.locator('nav a[href="#catalogue"]').click()
    expect(page.locator('#publish-products')).to_be_enabled()
    page.locator('#select-products').click()
    expect(page.locator('#listing-rows input').last).to_be_disabled()
    page.locator('#rules').check()
    page.locator('#publish-products').click()
    assert page.evaluate('actions[0].ids')==['item']
    assert not errors,errors
    browser.close()
