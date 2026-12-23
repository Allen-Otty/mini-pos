// One storefront template for every merchant. The tenant comes from the hostname or
// path and is resolved by the database; nothing here grants any access.
(async function () {
'use strict';
const rpcBase='https://uzwomzkzqrpiumtnniik.supabase.co/rest/v1/rpc/';
const key='sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D';
const $=id=>document.getElementById(id);
const node=(t,v,c)=>{const e=document.createElement(t);if(v!==null)e.textContent=v;if(c)e.className=c;return e;};
const money=v=>'KES '+Number(v).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
const sub=location.hostname.toLowerCase().match(/^([a-z0-9-]+)\.dogopos\.co\.ke$/);
const dedicated=sub&&sub[1]!=='www'?sub[1]:'';
const main=dedicated?'https://dogopos.co.ke':'';
const requested=(dedicated||(location.pathname.match(/^\/s\/([^/]+)\/?$/)||[])[1]||new URLSearchParams(location.search).get('s')||'').toLowerCase();
for(const a of document.querySelectorAll('[data-main]'))a.href=main+a.getAttribute('data-main');
async function rpc(name,body){const r=await fetch(rpcBase+name,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});if(!r.ok){const e=Error('Unavailable');e.status=r.status;throw e;}return r.json();}
function unavailable(message,slug){$('store-name').textContent='Shop unavailable';$('store-status').textContent=message;if(slug){const b=$('store-buy');b.hidden=false;b.textContent='View this shop on Dogo Market';b.href=main+'/marketplace.html?shop='+encodeURIComponent(slug);}}
if(!/^[a-z0-9][a-z0-9-]{1,62}$/.test(requested))return unavailable('This shop link is not valid.');
let slug=requested,store;
try{
 let link=null;
 try{link=(await rpc('storefront_resolve',{p_link:requested}))[0]||null;}catch(e){if(e.status!==404)throw e;}
 if(link){slug=link.store_slug;if(!link.active)return unavailable('This dedicated link is not active right now.',slug);}
 else if(dedicated)return unavailable('No shop uses this link.');
 store=(await rpc('marketplace_browse_stores',{q:'',store_slug:slug,take:1,skip:0}))[0];
}catch{return unavailable('Could not load this shop. Check your connection and reload.');}
if(!store||store.slug!==slug)return unavailable('This shop is not currently published.');
const url=dedicated?'https://'+dedicated+'.dogopos.co.ke/':location.origin+'/s/'+requested;
$('canonical').href=url;document.title=store.name+' | Dogo Store';
$('store-name').textContent=store.name;$('store-town').textContent=store.town||'Kenya';$('store-about').textContent=store.about||'';
const buy=$('store-buy');buy.hidden=false;buy.href=main+'/marketplace.html?shop='+encodeURIComponent(slug);
const wa=/^254[17]\d{8}$/.test(store.whatsapp)?'https://wa.me/'+store.whatsapp:'';
if(wa){$('store-chat').hidden=false;$('store-chat').href=wa;}
$('store-share').hidden=false;
$('store-share').onclick=async()=>{try{if(navigator.share)await navigator.share({title:store.name,url});else{await navigator.clipboard.writeText(url);$('store-status').textContent='Link copied.';}}catch{}};
$('store-catalogue').hidden=false;
let skip=0,q='',generation=0;
function card(p){
 const el=node('article',null,'dogo-card product-card');
 if(typeof p.photo_url==='string'&&p.photo_url.startsWith('https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/')){const img=node('img',null);img.src=p.photo_url;img.alt=p.name;img.loading='lazy';el.append(img);}
 el.append(node('h3',p.name),node('p',p.category||''),node('p',p.price===null?'Price on request':money(p.price)+(p.unit?' / '+p.unit:''),'price'));
 const order=node('a','Order','dogo-btn dogo-btn--primary dogo-btn--block');order.href=buy.href;el.append(order);return el;
}
async function load(append){
 const id=++generation;if(!append){skip=0;$('products').replaceChildren();}
 $('product-state').textContent='Loading…';$('more').hidden=true;
 try{const rows=await rpc('marketplace_browse_products',{q,store_slug:slug,take:24,skip});if(id!==generation)return;
  for(const p of rows)$('products').append(card(p));skip+=rows.length;$('more').hidden=rows.length<24;$('product-state').textContent=skip?'':'No products match.';
 }catch{if(id===generation){$('product-state').textContent='Could not load products.';$('more').hidden=false;}}
}
$('more').onclick=()=>load(true);
$('store-search').onsubmit=e=>{e.preventDefault();q=$('q').value.trim();load(false);};
load(false);
})();
