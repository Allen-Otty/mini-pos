(function () {
'use strict';
const endpoint = 'https://uzwomzkzqrpiumtnniik.supabase.co/rest/v1/rpc/';
const key = 'sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D';
const $ = id => document.getElementById(id);
const node = (tag,text,cls) => {const e=document.createElement(tag);if(text!==null)e.textContent=text;if(cls)e.className=cls;return e;};
const money = value => 'KES '+Number(value).toLocaleString('en-KE',{maximumFractionDigits:2,minimumFractionDigits:2});
const linkFor = slug => 'marketplace.html?shop='+encodeURIComponent(slug);
const shop = new URLSearchParams(location.search).get('shop') || '';
const validPhone = p => /^254[17]\d{8}$/.test(p);
const cart = new Map();
let checkoutToken=null;
let generation=0, search='', offsets={stores:0,products:0};
async function rpc(name,data) {
const r=await fetch(endpoint+name,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});
if(!r.ok)throw Error('Marketplace unavailable');return r.json();
}
function storeCard(s) {
 const el=node('article',null,'dogo-card store-card'), a=node('a','Visit shop');a.href=linkFor(s.slug);
 el.append(node('h3',s.name),node('p',s.town||'Kenya'),node('p',s.about||''),a);return el;
}
function productCard(p) {
 const el=node('article',null,'dogo-card product-card');
 if(typeof p.photo_url==='string'&&p.photo_url.startsWith('https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/')) {
 const img=node('img',null);img.src=p.photo_url;img.alt=p.name;img.loading='lazy';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>img.replaceWith(node('div','Photo unavailable','product-placeholder')));el.append(img);
 } else el.append(node('div','Photo unavailable','product-placeholder'));
 const a=node('a',p.store_name+(p.town?' · '+p.town:''));a.href=linkFor(p.slug);
 const button=node('button','Add to cart','dogo-btn dogo-btn--primary dogo-btn--block');button.onclick=()=>add(p);
 el.append(node('h3',p.name),a,node('p',p.category||''),node('p',p.description||''),node('p',p.price===null?'Request quote':money(p.price)+(p.unit?' / '+p.unit:''),'price'),button);return el;
}
async function load(type,append=false) {
 const id=generation; const isStore=type==='stores';const status=$(isStore?'store-state':'product-state'), grid=$(type),more=$(isStore?'more-stores':'more-products');
 more.hidden=true; if(!append)grid.replaceChildren();status.textContent='Loading…';
 try {
 const rows=await rpc('marketplace_browse_'+type,{q:search,store_slug:shop,take:24,skip:offsets[type]});
 if(id!==generation)return;
 if(!Array.isArray(rows))throw Error('Invalid response');
 rows.forEach(r=>grid.append(isStore?storeCard(r):productCard(r)));
 offsets[type]+=rows.length;more.hidden=rows.length<24;
 status.textContent=rows.length||append?'':(isStore?'No participating shops match this search.':'No published products match your search.');
 
 }catch(e){if(id===generation)status.textContent='Unable to load the marketplace. Please try again.';}
}
async function loadShop(){try{const rows=await rpc('marketplace_browse_stores',{q:'',store_slug:shop,take:1,skip:0});const s=rows[0];const summary=$('store-summary');summary.hidden=false;if(!s){summary.replaceChildren(node('p','This shop is not currently published.'));return;} $('product-heading').textContent=s.name+' — products';summary.replaceChildren(node('h2',s.name),node('p',s.town||'Kenya'),node('p',s.about||''));document.title=s.name+' | Dogo Market';}catch(e){$('store-summary').hidden=false;$('store-summary').textContent='Could not load this shop.';}}
function refresh(){generation++;offsets={stores:0,products:0};if(!shop)load('stores');else{$('store-heading').hidden=true;$('store-state').hidden=true;loadShop();}load('products');}
function add(p){if(checkoutToken){$('cart-note').textContent='You have started checkout. Recover your existing order before changing this cart.';$('cart').showModal();return;}if(!validPhone(p.whatsapp))return;
 const first=cart.values().next().value;
 if(first&&first.p.slug!==p.slug){$('cart-note').textContent='One shop per order. Checkout or remove the existing items before starting another shop’s order.';$('cart').showModal();return;}
 const old=cart.get(p.product_id);if(!old&&cart.size>=25){$('cart-note').textContent='This basket has 25 items. Please checkout before adding more.';$('cart').showModal();return;}
 cart.set(p.product_id,{p,qty:Math.min((old?.qty||0)+1,99)});$('cart-note').textContent='Added to your basket.';renderCart();$('cart').showModal();
}
function renderCart(){const div=$('cart-items');div.replaceChildren();let total=0,quote=false,count=0;
 for(const [id,item] of cart){count+=item.qty;if(item.p.price===null)quote=true;else total+=Number(item.p.price)*item.qty;
 const line=node('div',null,'cart-line'),label=node('span',item.p.name),qty=node('input',null,'dogo-input'),remove=node('button','Remove','dogo-btn dogo-btn--outline dogo-btn--sm');qty.type='number';qty.min='1';qty.max='99';qty.value=item.qty;qty.setAttribute('aria-label','Quantity for '+item.p.name);qty.onchange=()=>{if(checkoutToken){renderCart();return;}item.qty=Math.max(1,Math.min(99,Math.floor(Number(qty.value)||1)));renderCart();};qty.disabled=remove.disabled=!!checkoutToken;remove.onclick=()=>{cart.delete(id);renderCart();};line.append(label,qty,remove);div.append(line);}
 $('cart-toggle').textContent='Cart ('+count+')';$('cart-total').textContent=cart.size?(quote?'Some prices are on request. ': '')+'Estimated priced items: '+money(total):'Your basket is empty.';$('checkout').disabled=!cart.size||!!checkoutToken;$('inapp-checkout').disabled=!cart.size;
}
$('checkout').onclick=()=>{const first=cart.values().next().value;if(!first||!validPhone(first.p.whatsapp))return;
 const lines=Array.from(cart.values()).map(({p,qty})=>qty+' × '+p.name+' — '+(p.price===null?'price on request':money(p.price)+' each'));
 const text='Hello '+first.p.store_name+', I found your store on Dogo Market. Please confirm my order:\n\n'+lines.join('\n')+'\n\nPlease confirm availability, total price and pickup/delivery options.\nStore: '+location.origin+'/'+linkFor(first.p.slug);
 window.open('https://wa.me/'+first.p.whatsapp+'?text='+encodeURIComponent(text),'_blank','noopener,noreferrer');$('cart-note').textContent='Order prepared in WhatsApp. Please send the message to the merchant.';
};
// One high-entropy tracking credential per submission; never put it in the URL.
$('inapp-checkout').onclick=()=>{$('order-form').hidden=false;$('cart-note').textContent='Review your details below.';};
$('order-method').onchange=()=>{const delivery=$('order-method').value==='delivery';$('address-label').hidden=!delivery;$('order-address').required=delivery;};
$('order-form').onsubmit=async e=>{
 e.preventDefault();const first=cart.values().next().value;if(!first)return;
 const btn=$('submit-order');btn.disabled=true;
 try{
  if(!checkoutToken) checkoutToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  try{localStorage.setItem('dogo_marketplace_tracking',checkoutToken);}catch{try{sessionStorage.setItem('dogo_marketplace_tracking',checkoutToken);}catch{throw Error('Tracking storage unavailable');}}
  $('recover-order').hidden=false;renderCart();
  const response=await fetch('/api/marketplace/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:checkoutToken,slug:first.p.slug,customer:$('order-name').value,phone:$('order-phone').value,fulfillment:$('order-method').value,address:$('order-address').value,items:Array.from(cart.values()).map(i=>({product_id:i.p.product_id,quantity:i.qty}))}),cache:'no-store'});
  const data=await response.json();if(!response.ok||!data.success){$('cart-note').textContent=data.error||'Order unavailable. Keep your tracking code.';return;}
  location.assign('marketplace-order.html');
 }catch{$('cart-note').textContent='Unable to confirm the submission. Use Recover or Track before creating another order.';}finally{btn.disabled=false;}
};
$('search-form').onsubmit=e=>{e.preventDefault();search=$('search').value.trim();refresh();};
$('more-stores').onclick=()=>load('stores',true);$('more-products').onclick=()=>load('products',true);$('cart-toggle').onclick=()=>{$('cart-note').textContent='';renderCart();$('cart').showModal();};$('cart-close').onclick=()=>$('cart').close();refresh();
})();

