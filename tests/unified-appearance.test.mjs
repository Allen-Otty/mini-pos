import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
function setup(){
 const saved=new Map(),values=new Map();
 const window={localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},document:{documentElement:{dataset:{},style:{setProperty:(k,v)=>values.set(k,v)}},readyState:'loading',addEventListener(){}}};
 vm.runInNewContext(read('assets/js/dogo-theme.js'),{window});
 return {window,saved,values,theme:window.DogoTheme};
}
test('all original five palettes apply shared tokens and invalid values choose Dogo',()=>{
 const {theme,values,saved}=setup();
 assert.equal(Object.keys(theme.THEMES).length,5);
 for(const [key,p] of Object.entries(theme.THEMES)){
  assert.equal(theme.apply(key,true),key);
  assert.equal(values.get('--dogo-brand-forest'),p.sidebar);
  assert.equal(values.get('--dogo-brand-lime'),p.accent);
  assert.equal(theme.read(),key);
 }
 assert.equal(theme.apply('url(https://evil.test)'), '#003032');
 assert.equal(theme.read(),'#7a0c0c','uncommitted preview does not change device preference');
 assert.equal(saved.size,1);
});
test('POS, shopper, store, identity and classic use the same appearance module',()=>{
 for(const name of ['sell.html','dashboard.html','marketplace.html','marketplace-order.html','store.html','my-dogo.html','index.html','settings.html','b2b.html']){
  const html=read(name);assert.match(html,/src="\/?assets\/js\/dogo-theme\.js"/,name);
  if(html.includes('app-shell.js'))assert.ok(html.indexOf('dogo-theme.js')<html.indexOf('app-shell.js'));
 }
 const {window}=setup();
 vm.runInNewContext(read('assets/js/app-shell.js'),{window,document:{},setTimeout:()=>0,navigator:{userAgent:''},localStorage:{getItem:()=>null,setItem(){}},location:{pathname:'/',hash:''}});
 assert.equal(window.DogoShell.THEMES,window.DogoTheme.THEMES);
 for(const role of ['teller','manager','admin']){
  const menu=window.DogoShell.menuFor('Retail Shop',false,{admin:role==='admin',role});
  const allowed=new Set(menu.flatMap(x=>x.children||[x]).map(x=>x.href));
  const mobile=window.DogoShell.mobileLinks(menu);
  assert.ok(mobile.length<=4);for(const item of mobile)assert.ok(allowed.has(item.href));
 }
});
test('workspace switch uses existing Dogo ID route and canonical Paystack settings',()=>{
 assert.match(read('marketplace.html'),/my-dogo\.html\?path=business/);
 assert.match(read('assets/js/app-shell.js'),/href="marketplace\.html" aria-label="Switch to shopping"/);
 assert.match(read('assets/js/app-shell.js'),/settings\.html#tab-paystack/);
 assert.match(read('assets/js/my-dogo.js'),/lookup\.data\?\.active\) return location\.replace\('dashboard\.html'\)/);
 assert.match(read('service-worker.js'),/assets\/js\/dogo-theme\.js/);
});
test('personal palette crosses Dogo storefront subdomains through a functional preference cookie',()=>{
 const {window,theme}=setup();window.location={hostname:'dogopos.co.ke'};
 theme.apply('#5b0fa8',true);
 assert.match(window.document.cookie,/Domain=dogopos.co.ke/);
 assert.match(window.document.cookie,/SameSite=Lax; Secure/);
 window.localStorage.getItem=()=>null;
 assert.equal(theme.read(),'#5b0fa8');
 assert.doesNotMatch(read('index.html'),/appHeader'\)\.style\.background = business\.theme_color/);
});
