// Offers, grouped options, gallery, size guide and reviews on top of marketplace.js.
window.dogoMarketExtras=({productCard,showDetails,rpc,node,money,$,shop})=>{
const info=new Map(),load=async ids=>{(await rpc('marketplace_extras',{ids})).forEach(x=>info.set(x.product_id,x));};
const card=productCard,show=showDetails;
productCard=p=>{const el=card(p);el.dataset.pid=p.product_id;return el;};
showDetails=p=>{show(p);$('details-body').dataset.pid=p.product_id;load([p.product_id]).then(()=>{
 const x=info.get(p.product_id),d=$('details-body'),bar=d.querySelector('.pd-bar');if(!x||!bar||d.dataset.pid!==p.product_id)return;
 const add=el=>d.insertBefore(el,bar),img=d.querySelector('img');
 if(x.was_price){const was=node('p',null);was.append(node('s',money(x.was_price)),node('span',x.offer_ends?' · Flash sale ends '+new Date(x.offer_ends).toLocaleString():' · Offer'));d.querySelector('.pd-head').append(was);}
 if(img&&x.gallery?.length){const row=node('div',null,'product-actions');[img.src,...x.gallery].filter(src=>typeof src==='string'&&src.startsWith('https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/')).forEach((src,i)=>{const b=node('button',null),t=node('img',null);t.src=src;t.alt='Photo '+(i+1);t.width=t.height=56;t.style.objectFit='cover';b.type='button';b.onclick=()=>{img.src=src;};b.append(t);row.append(b);});add(row);}
 if(x.size_guide){const g=node('details',null),t=node('p',x.size_guide);t.style.whiteSpace='pre-line';g.append(node('summary','Size guide'),t);add(g);}
 add(node('h4',x.rating?'★ '+x.rating+' from buyers':'No reviews yet'));
 x.reviews.forEach(r=>add(node('p','★'.repeat(r.rating)+' '+r.comment)));
}).catch(()=>{});};
let timer;const grid=$('products');
new MutationObserver(()=>{clearTimeout(timer);timer=setTimeout(async()=>{
 const cards=[...grid.querySelectorAll('[data-pid]')];if(!cards.length)return;
 try{for(let i=0;i<cards.length;i+=60)await load(cards.slice(i,i+60).map(c=>c.dataset.pid));}catch{return;}
 const seen=new Set();
 cards.forEach(c=>{const x=info.get(c.dataset.pid);if(!x)return;
  if(x.group){if(seen.has(x.group)){c.hidden=true;return;}seen.add(x.group);}
  if(c.dataset.extra)return;c.dataset.extra=1;const price=c.querySelector('.price');
  if(x.group)c.querySelector('h3').textContent=c.querySelector('h3').textContent.replace(/ \\([^()]*\\)$/,'');
  if(x.was_price&&price)price.append(' ',node('s',money(x.was_price)));
  if(x.rating&&price)price.after(node('p','★ '+x.rating));});
},150);}).observe(grid,{childList:true});
if(!shop)rpc('marketplace_offers',{}).then(rows=>{if(!rows.length)return;const s=node('section',null),list=node('div',null,'products');s.append(node('h2','Everyday offers'),list);rows.forEach(p=>list.append(productCard(p)));$('shop-section').before(s);}).catch(()=>{});
return {productCard,showDetails};
};
