(async function () {
'use strict';
const buyer=await window.marketIdentity;
const trackingKey='dogo_marketplace_tracking:'+buyer.id;
const endpoint = 'https://uzwomzkzqrpiumtnniik.supabase.co/rest/v1/rpc/';
const key = 'sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D';
const $ = id => document.getElementById(id);
const node = (tag,text,cls) => {const e=document.createElement(tag);if(text!==null)e.textContent=text;if(cls)e.className=cls;return e;};
const money = value => 'KES '+Number(value).toLocaleString('en-KE',{maximumFractionDigits:2,minimumFractionDigits:2});
const linkFor = slug => 'marketplace.html?shop='+encodeURIComponent(slug);
const shop = new URLSearchParams(location.search).get('shop') || '';
const validPhone = p => /^254[17]\d{8}$/.test(p);
const cart = new Map();
const cartKey='dogo_marketplace_cart_v1:'+buyer.id;
let restoringCart=false,cartRestoreFailed=false;
const ux=window.marketUx||{LAYOUTS:[],layout:()=>'grid',saved:()=>null,save(){},track(){},ready:Promise.resolve()};
const shownCategories=[];let checkoutOpened=0;
function applyLayout(){const layout=ux.layout(shownCategories);$('products').setAttribute('data-layout',layout);$('layout-choice').value=ux.saved()||'';}
let checkoutToken=null;
let trackSearch=false;
let generation=0, search=new URLSearchParams(location.search).get('q')?.slice(0,100)||'', offsets={stores:0,products:0}, quick=false;
const categories=new Set(), towns=new Set();
const collectionKeys={saved:'dogo_marketplace_saved_v1:'+buyer.id,recent:'dogo_marketplace_recent_v1:'+buyer.id};
const collectionLimit=20;
const collections={saved:[],recent:[]};
let collectionKind='saved',collectionGeneration=0;
function validReference(r){return r&&typeof r.id==='string'&&r.id.length<=64&&r.id.length>0&&typeof r.slug==='string'&&/^[a-z0-9][a-z0-9-]{2,62}$/.test(r.slug)&&typeof r.name==='string'&&r.name.length>0&&r.name.length<=100;}
if(buyer.id)for(const kind of Object.keys(collectionKeys)){try{const value=JSON.parse(localStorage.getItem(collectionKeys[kind])||'[]');if(Array.isArray(value))collections[kind]=value.filter(validReference).slice(0,collectionLimit);}catch{}}
function writeCollection(kind,entries){if(!buyer.id)return;collections[kind]=entries.slice(0,collectionLimit);try{localStorage.setItem(collectionKeys[kind],JSON.stringify(collections[kind]));}catch{}$('recent-toggle').hidden=!collections.recent.length;}
function reference(p){return {id:String(p.product_id),slug:p.slug,name:String(p.name||'').slice(0,100)};}
function isSaved(p){return collections.saved.some(r=>r.id===String(p.product_id)&&r.slug===p.slug);}
function updateSaveButton(button,p){const saved=isSaved(p);button.textContent=saved?'Saved':'Save';button.setAttribute('aria-pressed',String(saved));}
function toggleSaved(p,button){if(!buyer.requireAccount())return;const r=reference(p);if(!validReference(r))return;const found=isSaved(p);writeCollection('saved',found?collections.saved.filter(x=>x.id!==r.id||x.slug!==r.slug):[r,...collections.saved]);updateSaveButton(button,p);for(const other of document.querySelectorAll?.('[data-save-reference]')||[]){if(other.getAttribute('data-save-reference')===r.slug+':'+r.id)updateSaveButton(other,p);}if(collectionKind==='saved'&&$('collection-dialog').open&&found)loadCollection();}
function openCart(){if($('collection-dialog').open)$('collection-dialog').close();if($('product-dialog').open)$('product-dialog').close();if(!$('cart').open)$('cart').showModal();}
function setLayout(next){quick=next;$('catalogue-layout').className=quick?'catalogue-layout quick-layout':'catalogue-layout';$('grid-view').setAttribute('aria-pressed',String(!quick));$('quick-view').setAttribute('aria-pressed',String(quick));$('quick-basket').hidden=!quick;renderCart();}
function searchFor(q){search=String(q).slice(0,100).trim();try{const u=new URL(location.href);if(search)u.searchParams.set('q',search);else u.searchParams.delete('q');history.replaceState(null,'',u);}catch{}trackSearch=!!search;$('search').value=search;$('filter-status').textContent=search?'Search results for “'+search+'”':'';refresh();$('product-heading').scrollIntoView?.({block:'start'});}
function renderFilters(){
 const list=$('category-chips');list.replaceChildren();const all=node('button','All products','category-chip');all.type='button';all.setAttribute('aria-pressed',String(!search));all.onclick=()=>searchFor('');list.append(all);
 for(const category of [...categories].sort((a,b)=>a.localeCompare(b)).slice(0,20)){const button=node('button',category,'category-chip');button.type='button';button.setAttribute('aria-pressed',String(search===category));button.onclick=()=>searchFor(category);list.append(button);}
 $('category-note').hidden=!categories.size;
 const select=$('town-filter');select.replaceChildren();const first=node('option','All towns');first.value='';select.append(first);
 for(const town of [...towns].sort((a,b)=>a.localeCompare(b)).slice(0,100)){const option=node('option',town);option.value=town;select.append(option);}
 select.value=towns.has(search)?search:'';
}
function learnFilters(rows,isStore){for(const row of rows){if(typeof row.town==='string'&&row.town.trim())towns.add(row.town.trim().slice(0,100));if(!isStore&&typeof row.category==='string'&&row.category.trim())categories.add(row.category.trim().slice(0,100));}renderFilters();}

async function rpc(name,data,personal=false) {
const r=await fetch(endpoint+name,{...(typeof AbortSignal!=='undefined'&&AbortSignal.timeout?{signal:AbortSignal.timeout(15000)}:{}),method:'POST',headers:{apikey:key,'Content-Type':'application/json',...(personal?await buyer.headers():{})},body:JSON.stringify(data),cache:'no-store'});
if(!r.ok)throw Error('Marketplace unavailable');return r.json();
}
function storeCard(s) {
 const el=node('article',null,'dogo-card store-card'), a=node('a','Visit shop','store-visit');a.href=linkFor(s.slug);
 const mark=node('span',(s.name||'Shop').trim().slice(0,2).toUpperCase(),'store-mark');mark.setAttribute('aria-hidden','true');
 el.append(mark,node('h3',s.name),node('p',s.town||'Kenya'),node('p',s.about||''),a);return el;
}
function missingPhoto(p){
 const tile=node('div',null,'product-placeholder');
 const initials=String(p.name||'').trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
 tile.append(node('strong',initials||'—'),node('small','No photo'));
 return tile;
}
function productPhoto(p){
 if(typeof p.photo_url==='string'&&p.photo_url.startsWith('https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/')) {
 const img=node('img',null);img.src=p.photo_url;img.alt=p.name;img.loading='lazy';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>img.replaceWith(missingPhoto(p)));return img;
 }return missingPhoto(p);
}
function showDetails(p){
 ux.track('detail');
 const r=reference(p);if(validReference(r))writeCollection('recent',[r,...collections.recent.filter(x=>x.id!==r.id||x.slug!==r.slug)]);
 if($('collection-dialog').open)$('collection-dialog').close();
 const details=$('details-body');details.replaceChildren();$('details-title').textContent=p.name;
 // Picture first, then name and price together, the seller, the description, and a fixed buy bar.
 const head=node('div',null,'pd-head');head.append(node('h3',p.name),node('p',p.price===null?'Price on request':money(p.price),'price'));
 const meta=node('p',[p.category,p.unit?'Sold per '+p.unit:''].filter(Boolean).join(' · '),'fine');
 const seller=node('a',null,'pd-row');seller.href=linkFor(p.slug);seller.append(node('strong',p.store_name),node('small',(p.town?p.town+' · ':'')+'Visit shop'));
 const share=node('button','Share','dogo-btn dogo-btn--outline dogo-btn--sm pd-share');share.type='button';
 share.onclick=async()=>{const url=new URL(linkFor(p.slug),buyer.apiBase||location.href);url.searchParams.set('q',p.name);try{if(navigator.share)await navigator.share({title:p.name,url:url.href});else{await navigator.clipboard.writeText(url.href);share.textContent='Link copied';}}catch{}};
 const save=node('button','Save','dogo-btn dogo-btn--outline pd-heart');save.type='button';save.setAttribute('data-save-reference',p.slug+':'+p.product_id);updateSaveButton(save,p);save.onclick=()=>toggleSaved(p,save);
 const addButton=node('button',p.price===null?'Add to quote':'Add to cart','dogo-btn dogo-btn--primary');addButton.type='button';addButton.onclick=()=>{$('product-dialog').close();add(p,true);};
 const bar=node('div',null,'pd-bar');bar.append(save,addButton);
 details.append(productPhoto(p),share,head,meta,seller,node('h4','Description'),node('p',p.description||'Contact the merchant for more details.'),bar);
 extras?.details(p,details,bar).catch(()=>{});
 showOptions(p,details,head);
 showSimilar(p,details,bar);
 if(!$('product-dialog').open)$('product-dialog').showModal();
}
// Size, colour and pack choices: every option is its own published product.
async function showOptions(p,details,head){
 try{
  const rows=await rpc('marketplace_product_options',{store_slug:p.slug,pid:p.product_id});
  if(!Array.isArray(rows)||!rows.length||!head.isConnected)return;
  const me=rows.find(x=>x.product_id===p.product_id);if(!me)return;
  head.firstChild.textContent=p.name.replace(/ \([^()]*\)$/,'');
  const box=node('div',null,'pd-options');
  for(const key of Object.keys(me.options)){
   box.append(node('p',key+': '+me.options[key]));
   const line=node('div',null,'product-actions');line.style.flexWrap='wrap';
   for(const value of new Set(rows.map(x=>x.options[key]).filter(Boolean))){
    // Prefer the variant that keeps the buyer's other choices.
    const score=x=>Object.keys(me.options).filter(k=>x.options[k]===me.options[k]).length+(x.in_stock?0.5:0);
    const pick=rows.filter(x=>x.options[key]===value).sort((a,b)=>score(b)-score(a))[0];
    const note=!pick.in_stock?'Sold out':pick.left?'Only '+pick.left+' left':'';
    const on=me.options[key]===value;
    const b=node('button',value+(note?' · '+note:''),'dogo-btn dogo-btn--sm '+(on?'dogo-btn--primary':'dogo-btn--outline'));
    b.type='button';b.disabled=!pick.in_stock&&!on;
    if(/colou?r/i.test(key)){const dot=node('span',null);dot.style.cssText='display:inline-block;width:14px;height:14px;border-radius:50%;border:1px solid #888;margin-right:6px;background:'+value.toLowerCase().replace('sand','tan');b.prepend(dot);}b.setAttribute('aria-pressed',on);b.onclick=()=>showDetails(pick);line.append(b);
   }
   box.append(line);
  }
  head.after(box);
  if(!me.in_stock){const add=details.querySelector('.pd-bar .dogo-btn--primary');if(add){add.disabled=true;add.textContent='Sold out';}}
 }catch{}
}
// Same category first, otherwise more from the same shop. Only real published listings.
async function showSimilar(p,details,bar){
 const find=async(q,slug)=>{const rows=await rpc('marketplace_browse_products',{q,store_slug:slug,take:12,skip:0});return (Array.isArray(rows)?rows:[]).filter(x=>x.product_id!==p.product_id);};
 try{
  let title='Similar products',rows=p.category?await find(String(p.category).slice(0,100),''):[];
  if(!rows.length){title='More from this shop';rows=await find('',p.slug);}
  if(!rows.length||!bar.isConnected)return;
  const rail=node('div',null,'pd-similar');
  for(const x of rows.slice(0,8)){const card=node('button',null,'pd-similar-item');card.type='button';card.append(productPhoto(x),node('span',x.name),node('strong',x.price===null?'Request quote':money(x.price)));card.onclick=()=>{showDetails(x);$('product-dialog').scrollTop=0;};rail.append(card);}
  details.insertBefore(node('h4',title),bar);details.insertBefore(rail,bar);
 }catch{}
}
function productCard(p) {
 const el=node('article',null,'dogo-card product-card'), picture=node('button',null,'product-visual');
 el.setAttribute('data-pid',p.product_id);el.setAttribute('data-store',p.slug);
 picture.type='button';picture.setAttribute('aria-label','View '+p.name);picture.onclick=()=>showDetails(p);picture.append(productPhoto(p));
 const a=node('a',p.store_name+(p.town?' · '+p.town:''));a.href=linkFor(p.slug);
 const actions=node('div',null,'product-actions'),details=node('button','Details','dogo-btn dogo-btn--outline dogo-btn--sm'),save=node('button','Save','dogo-btn dogo-btn--outline dogo-btn--sm');
 details.type=save.type='button';details.onclick=()=>showDetails(p);save.setAttribute('data-save-reference',p.slug+':'+p.product_id);updateSaveButton(save,p);save.onclick=()=>toggleSaved(p,save);actions.append(details,save);
 const button=node('button',p.price===null?'Add to quote':'Add to cart','dogo-btn dogo-btn--primary dogo-btn--block');button.type='button';button.onclick=()=>add(p,!quick||$('collection-dialog').open);
 el.append(picture,node('h3',p.name),a,node('p',p.category||''),node('p',p.price===null?'Request quote':money(p.price)+(p.unit?' / '+p.unit:''),'price'),actions,button);return el;
}
async function loadCollection(){
 const id=++collectionGeneration,kind=collectionKind,entries=collections[kind].slice();
 const status=$('collection-status'),items=$('collection-items');items.replaceChildren();$('clear-collection').hidden=!entries.length;
 if(!entries.length){status.textContent=kind==='saved'?'No saved products. Save items as you browse.':'No recently viewed products.';return;}
 status.textContent='Checking current listings…';let missing=0,failed=0;
 // Re-query public approved listings: saved IDs never authorize a stale price or purchase.
 for(let i=0;i<entries.length;i+=4){
  const group=entries.slice(i,i+4);
  const results=await Promise.all(group.map(async r=>{try{const rows=await rpc('marketplace_browse_products',{q:r.name,store_slug:r.slug,take:24,skip:0});return {r,p:Array.isArray(rows)?rows.find(p=>String(p.product_id)===r.id&&p.slug===r.slug):null};}catch{return {r,error:true};}}));
  if(id!==collectionGeneration)return;
  for(const entry of results){if(entry.error){failed++;continue;}if(entry.p)items.append(productCard(entry.p));else missing++;}
 }
 status.textContent=[failed?'Some listings could not be checked. Close and reopen to retry.':'',missing?'Some items are no longer discoverable. Search the shop for alternatives.':''].filter(Boolean).join(' ');
}
function showCollection(kind){if(!buyer.requireAccount())return;collectionKind=kind;$('collection-dialog').setAttribute('data-collection',kind);$('collection-title').textContent=kind==='saved'?'Saved items':'Recently viewed';if(!$('collection-dialog').open)$('collection-dialog').showModal();loadCollection();}
async function load(type,append=false) {
 const id=generation; const isStore=type==='stores';const status=$(isStore?'store-state':'product-state'), grid=$(type),more=$(isStore?'more-stores':'more-products');
 more.hidden=true; if(!append){grid.replaceChildren(...Array.from({length:3},()=>{const e=node('div',null,'dogo-skeleton');e.setAttribute('aria-hidden','true');return e;}));}status.textContent='Loading…';
 try {
 const rows=await rpc('marketplace_browse_'+type,{q:search,store_slug:shop,take:24,skip:offsets[type]});
 if(id!==generation)return;
 if(!Array.isArray(rows))throw Error('Invalid response');
 if(!append)grid.replaceChildren();learnFilters(rows,isStore);rows.forEach(r=>grid.append(isStore?storeCard(r):productCard(r)));
 if(!isStore)extras?.cards(grid).catch(()=>{});
 offsets[type]+=rows.length;more.hidden=rows.length<24;
 if(!isStore){for(const r of rows)if(r.category)shownCategories.push(String(r.category));await ux.ready;if(id!==generation)return;applyLayout();if(rows.length)ux.track('impression',{value:rows.length});if(trackSearch&&!append){trackSearch=false;ux.track('search',{value:rows.length});}}
 status.textContent=rows.length||append?'':(isStore?'No participating shops match this search.':'No published products match your search.');
 
 }catch(e){if(id===generation){if(!append)grid.replaceChildren();status.textContent=e.name==='TimeoutError'?'The marketplace took too long to respond. ': 'The marketplace service could not load these results. ';const retry=node('button','Retry','dogo-btn dogo-btn--outline dogo-btn--sm');retry.type='button';retry.onclick=()=>load(type,append);status.append(retry);}}
}
async function loadShop(){try{const rows=await rpc('marketplace_browse_stores',{q:'',store_slug:shop,take:1,skip:0});const s=rows[0];const summary=$('store-summary');summary.hidden=false;if(!s){summary.replaceChildren(node('p','This shop is not currently published.'));return;} $('product-heading').textContent=s.name+' — products';summary.replaceChildren(node('h2',s.name),node('p',s.town||'Kenya'),node('p',s.about||''));document.title=s.name+' | Dogo Market';}catch(e){$('store-summary').hidden=false;$('store-summary').textContent='Could not load this shop.';}}
async function loadSponsored(){
 const id=generation;if(shop)return;
 try{const rows=await rpc('dogo_sponsored_products',{p_query:search});if(id!==generation)return;
 const box=$('sponsored-products');box.replaceChildren();for(const p of Array.isArray(rows)?rows:[]){const card=productCard(p),badge=node('p','Sponsored · '+p.headline,'dogo-product-label');card.append(badge);box.append(card);}$('sponsored-section').hidden=!box.children.length;
 }catch{$('sponsored-section').hidden=true;}
}
const extras=window.dogoMarketExtras?.({rpc,node,money,buyer,productCard});
if(!shop&&!search)extras?.offers().catch(()=>{});
function refresh(){const offers=$('market-offers');if(offers)offers.hidden=!!search;generation++;shownCategories.length=0;offsets={stores:0,products:0};if(!shop)load('stores');else{$('market-hero').hidden=true;$('shop-section').hidden=true;$('store-heading').hidden=true;$('store-state').hidden=true;loadShop();}load('products');loadSponsored();}
function add(p,show=true){if(!buyer.requireAccount())return;if(checkoutToken){$('cart-note').textContent='You have started checkout. Recover your existing order before changing this cart.';openCart();return;}if(!validPhone(p.whatsapp))return;
 const old=cart.get(p.product_id);if(!old&&cart.size>=25){$('cart-note').textContent='This basket has 25 items. Please checkout before adding more.';openCart();return;}
 cart.set(p.product_id,{p,qty:Math.min((old?.qty||0)+1,99)});ux.track('add_to_cart');$('cart-note').textContent='Added to your basket.';renderCart();$('cart-feedback').textContent=p.name+' added to basket.';if(show)openCart();
}
function renderCart(){
 if(!restoringCart&&!cartRestoreFailed&&buyer.id)try{localStorage.setItem(cartKey,JSON.stringify({items:[...cart.values()].map(({p,qty})=>({...reference(p),qty})),pending:[...shopTokens]}));}catch{}
 const div=$('cart-items'),summary=$('quick-items');div.replaceChildren();summary.replaceChildren();let total=0,quote=false,count=0;
 for(const [id,item] of cart){count+=item.qty;if(item.p.price===null)quote=true;else total+=Number(item.p.price)*item.qty;
 const line=node('div',null,'cart-line'),label=node('span',item.p.name+' · '+item.p.store_name),qty=node('input',null,'dogo-input'),remove=node('button','Remove','dogo-btn dogo-btn--outline dogo-btn--sm');qty.type='number';qty.min='1';qty.max='99';qty.value=item.qty;qty.setAttribute('aria-label','Quantity for '+item.p.name);qty.onchange=()=>{if(checkoutToken){renderCart();return;}item.qty=Math.max(1,Math.min(99,Math.floor(Number(qty.value)||1)));renderCart();};qty.disabled=remove.disabled=!!checkoutToken;remove.onclick=()=>{cart.delete(id);renderCart();};line.append(label,qty,remove);div.append(line);summary.append(node('p',item.qty+' × '+item.p.name,'quick-item'));}
 $('cart-toggle').textContent=$('mobile-cart-toggle').textContent='Cart ('+count+')';$('cart-total').textContent=cart.size?(quote?'Some prices are on request. ': '')+'Estimated priced items: '+money(total):'Your basket is empty.';$('quick-total').textContent=$('cart-total').textContent;$('quick-checkout').disabled=!cart.size;$('checkout').disabled=!cart.size||!!checkoutToken;$('inapp-checkout').disabled=!cart.size;
 const shops=shopGroups().size;$('checkout').disabled=$('checkout').disabled||shops>1;$('multi-note').hidden=shops<2;$('multi-note').textContent=shops<2?'':shops+' shops in this basket. Each shop gets its own order, delivery fee and payment.';
}
function shopGroups(){const groups=new Map();for(const item of cart.values()){if(!groups.has(item.p.slug))groups.set(item.p.slug,[]);groups.get(item.p.slug).push(item);}return groups;}
$('checkout').onclick=()=>{if(!buyer.requireAccount())return;const first=cart.values().next().value;if(!first||!validPhone(first.p.whatsapp))return;
 const lines=Array.from(cart.values()).map(({p,qty})=>qty+' × '+p.name+' — '+(p.price===null?'price on request':money(p.price)+' each'));
 const text='Hello '+first.p.store_name+', I found your store on Dogo Market. Please confirm my order:\n\n'+lines.join('\n')+'\n\nPlease confirm availability, total price and pickup/delivery options.\nStore: '+(buyer.apiBase||location.origin)+'/'+linkFor(first.p.slug);
 window.open('https://wa.me/'+first.p.whatsapp+'?text='+encodeURIComponent(text),'_blank','noopener,noreferrer');$('cart-note').textContent='Order prepared in WhatsApp. Please send the message to the merchant.';
};
// One high-entropy tracking credential per shop order; never put it in the URL.
$('inapp-checkout').onclick=()=>{if(!buyer.requireAccount())return;$('order-form').hidden=false;$('cart-note').textContent='Review your details below.';checkoutOpened=Date.now();ux.track('checkout_open');};
$('order-method').onchange=()=>{const delivery=$('order-method').value==='delivery';$('address-label').hidden=!delivery;$('order-address').required=delivery;};
const shopTokens=new Map();
async function restoreCart(){
 if(!buyer.id)return;
 let saved;try{saved=JSON.parse(localStorage.getItem(cartKey)||'null');}catch{return;}
 if(!saved||!Array.isArray(saved.items))return;
 restoringCart=true;
 try{
  for(const entry of (Array.isArray(saved.pending)?saved.pending:[]).slice(0,25))if(Array.isArray(entry)&&/^[a-z0-9-]{3,63}$/.test(entry[0])&&/^[a-f0-9]{64}$/.test(entry[1]))shopTokens.set(entry[0],entry[1]);
  checkoutToken=shopTokens.values().next().value||null;
  if(checkoutToken)$('recover-order').hidden=false;
  const refs=saved.items.filter(x=>validReference(x)&&Number.isInteger(x.qty)&&x.qty>0&&x.qty<=99).slice(0,25);
  const rows=await Promise.all(refs.map(async ref=>{const found=await rpc('marketplace_browse_products',{q:ref.name,store_slug:ref.slug,take:60,skip:0});const p=found.find(p=>String(p.product_id)===ref.id&&p.slug===ref.slug);return p?{p,qty:ref.qty}:null;}));
  for(const item of rows)if(item)cart.set(item.p.product_id,item);
  if(rows.some(x=>!x))$('cart-feedback').textContent='Some saved items are no longer available. Current catalogue prices are shown.';
 }catch{cartRestoreFailed=true;$('cart-feedback').textContent='Your basket could not be restored. Reload to retry; saved items have been retained.';return;}
 finally{restoringCart=false;}
 renderCart();
}
function saveToken(token){try{localStorage.setItem(trackingKey,token);}catch{try{sessionStorage.setItem(trackingKey,token);}catch{throw Error('Tracking storage unavailable');}}}
function saveOrderToken(id,token){try{const map=JSON.parse(localStorage.getItem(trackingKey+':orders')||'{}');map[id]=token;localStorage.setItem(trackingKey+':orders',JSON.stringify(Object.fromEntries(Object.entries(map).slice(-50))));}catch{}}
$('order-form').onsubmit=async e=>{
 e.preventDefault();if(!cart.size)return;
 const btn=$('submit-order');if(btn.disabled)return;
 btn.disabled=true;let placed=0;
 try{
  for(const [slug,items] of shopGroups()){
   let token=shopTokens.get(slug);
   const recovering=!!token;
   if(!token){token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');shopTokens.set(slug,token);}
   checkoutToken=token;saveToken(token);$('recover-order').hidden=false;renderCart();
   const response=await fetch((buyer.apiBase||'')+'/api/marketplace/orders',{method:'POST',headers:await buyer.headers(),body:JSON.stringify({token,slug,customer:$('order-name').value,phone:$('order-phone').value,fulfillment:$('order-method').value,address:$('order-address').value,items:items.map(i=>({product_id:i.p.product_id,quantity:i.qty}))}),cache:'no-store'});
   const data=await response.json();
   if(!response.ok||!data.success){
     // Only release a fresh cart when the API has explicitly refused it before submission.
     if(!recovering && data.submitted===false){
       shopTokens.delete(slug);
       checkoutToken=shopTokens.values().next().value||null;
       $('recover-order').hidden=!checkoutToken;
     }
     $('cart-note').textContent=items[0].p.store_name+': '+(data.error||'Order unavailable. Keep your tracking code.')+(placed?' '+placed+' other order(s) were placed; see Orders.':'');return;}
   if(data.order?.id){saveOrderToken(data.order.id,token);ux.track('order_placed',{order_id:data.order.id,value:Math.min(Date.now()-(checkoutOpened||Date.now()),3600000)});}
   placed++;for(const i of items)cart.delete(i.p.product_id);shopTokens.delete(slug);checkoutToken=null;
  }
  ux.flush?.();location.assign('marketplace-order.html');
 }catch{$('cart-note').textContent='Unable to confirm the submission. Use Recover or Track before creating another order.';}finally{btn.disabled=false;renderCart();}
};
$('search-form').onsubmit=e=>{e.preventDefault();searchFor($('search').value);};
$('town-filter').onchange=()=>searchFor($('town-filter').value);
$('layout-choice').onchange=()=>{ux.save($('layout-choice').value);applyLayout();};
$('grid-view').onclick=()=>setLayout(false);$('quick-view').onclick=()=>setLayout(true);
$('saved-toggle').onclick=()=>showCollection('saved');
$('mobile-search-toggle').onclick=()=>{
 const chips=$('category-chips');
 chips.scrollIntoView({block:'center'});
 chips.querySelector?.('button')?.focus({preventScroll:true});
};
$('recent-toggle').onclick=()=>showCollection('recent');
$('collection-close').onclick=()=>{++collectionGeneration;$('collection-dialog').close();};
$('collection-dialog').addEventListener('close',()=>{++collectionGeneration;});
$('clear-collection').onclick=()=>{if(confirm('Clear this list from this device?')){writeCollection(collectionKind,[]);loadCollection();for(const button of document.querySelectorAll?.('[data-save-reference]')||[]){const key=button.getAttribute('data-save-reference');const saved=collections.saved.some(r=>r.slug+':'+r.id===key);button.textContent=saved?'Saved':'Save';button.setAttribute('aria-pressed',String(saved));}}};
$('details-close').onclick=()=>$('product-dialog').close();
$('more-stores').onclick=()=>load('stores',true);$('more-products').onclick=()=>load('products',true);
$('cart-toggle').onclick=$('mobile-cart-toggle').onclick=$('quick-checkout').onclick=()=>{$('cart-note').textContent='';renderCart();openCart();};
$('cart-close').onclick=()=>$('cart').close();
$('recent-toggle').hidden=!collections.recent.length;renderFilters();$('search').value=search;refresh();await restoreCart();renderCart();applyLayout();ux.ready.then(()=>ux.track('view'));if(location.hash==='#cart')openCart();if(location.hash==='#wishlist')showCollection('saved');if(location.hash==='#recent')showCollection('recent');if(location.hash==='#categories')$('category-chips').scrollIntoView({block:'center'});if(location.hash==='#search')$('search').focus();
})();
