(function(){
'use strict';
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!==null)a.textContent=text;return a;};
let bid,ctx,store=null,products=[],listings=new Map(),moderation=new Map(),page=0,modPage=0,moreProducts=false;
const status=s=>{$('market-status').textContent=s;};
function checked(result){if(result.error)throw result.error;return result.data;}
function saveError(error, fallback) {
 if (error?.code === '42501') {
  return 'Save denied. Use an active business admin account authorized as a marketplace operator for this shop. Store approval alone does not grant editing access.';
 }
 return fallback;
}
async function loadStore(){
 store=checked(await sb.from('marketplace_stores').select('business_id,slug,name,town,about,whatsapp,published').eq('business_id',bid).maybeSingle());
 const approval=checked(await sb.from('marketplace_moderation').select('approved').eq('business_id',bid).maybeSingle());
 if(store){$('m-name').value=store.name;$('m-slug').value=store.slug;$('m-town').value=store.town;$('m-phone').value=store.whatsapp;$('m-about').value=store.about;$('m-publish').checked=store.published;}
 else {$('m-name').value=ctx.business?.name||'';$('m-slug').value=(ctx.business?.name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,63);}
 $('approval-status').textContent=store?(approval?.approved?'Approved by Dogo Market.':'Not approved yet. Contact the Dogo Market team to request review.'):'Save your storefront to choose products.';
 $('store-link').hidden=!(store?.published&&approval?.approved);if(store)$('store-link').href='marketplace.html?shop='+encodeURIComponent(store.slug);
 $('listings-section').hidden=!store;if(store)await loadProducts();
}
async function loadProducts() {
 const {data,error}=await sb.from('products').select('id,name,price,category').eq('business_id',bid).eq('archived',false).order('name').order('id').range(page*50,page*50+50);
 if(error)throw error;moreProducts=data.length>50;products=data.slice(0,50);listings=new Map();
 if(products.length){const rows=checked(await sb.from('marketplace_listings').select('product_id,show_price').eq('business_id',bid).in('product_id',products.map(p=>p.id)));rows.forEach(l=>listings.set(l.product_id,l));}
 renderProducts();
}
function renderProducts(){
 const body=$('listing-rows');body.replaceChildren();$('prev-product').disabled=page===0;$('next-product').disabled=!moreProducts;
 const q=$('product-filter').value.toLowerCase();
 for(const p of products.filter(p=>(p.name+' '+(p.category||'')).toLowerCase().includes(q))){
 const tr=el('tr',null), listing=listings.get(p.id),toggle=el('button',listing?'Unlist':'List product'),mode=el('button',listing?.show_price===false?'Quote only':'Show price');toggle.className=mode.className='dogo-btn dogo-btn--outline dogo-btn--sm';mode.disabled=!listing;
 toggle.onclick=async()=>{toggle.disabled=true;try{if(listing)checked(await sb.from('marketplace_listings').delete().eq('business_id',bid).eq('product_id',p.id));else checked(await sb.from('marketplace_listings').insert({business_id:bid,product_id:p.id,show_price:true}));await loadProducts();status('Listing saved.');}catch(e){status(saveError(e, 'Could not save listing.'));toggle.disabled=false;}};
 mode.onclick=async()=>{mode.disabled=true;try{checked(await sb.from('marketplace_listings').update({show_price:!listing.show_price}).eq('business_id',bid).eq('product_id',p.id));await loadProducts();status('Pricing mode saved.');}catch(e){status(saveError(e, 'Could not update pricing.'));mode.disabled=false;}};
 const action=el('td',null),pricing=el('td',null);action.append(toggle);pricing.append(mode);tr.append(el('td',p.name),el('td',D.kes(p.price)),action,pricing);body.append(tr);
 }
}
async function loadModeration(){
 const rows=checked(await sb.from('marketplace_stores').select('business_id,name,town,about,whatsapp,slug,published').order('name').order('business_id').range(modPage*25,modPage*25+25)), more=rows.length>25;rows.splice(25);
 const ids=rows.map(s=>s.business_id);
 moderation=new Map();if(ids.length){const ms=checked(await sb.from('marketplace_moderation').select('business_id,approved').in('business_id',ids));ms.forEach(m=>moderation.set(m.business_id,m.approved));}
 const body=$('moderation-rows');body.replaceChildren();$('mod-prev').disabled=modPage===0;$('mod-next').disabled=!more;
 for(const s of rows){const tr=el('tr',null),approved=moderation.get(s.business_id)===true,btn=el('button',approved?'Suspend listing':'Approve store'),review=el('button','Review'),action=el('td',null),reviewCell=el('td',null),name=el('td',s.name);name.append(el('small',' / '+s.slug));action.append(btn);reviewCell.append(review);tr.append(name,el('td',s.town),el('td',(approved?'Approved':'Not approved')+(s.published?' / opted in':' / hidden')),reviewCell,action);body.append(tr);btn.className=review.className='dogo-btn dogo-btn--outline dogo-btn--sm';
 review.onclick=async()=>{review.disabled=true;try{
 const ps=checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:0}));
 const detail=el('td',null);detail.colSpan=5;detail.append(el('p',s.about||'No description'),el('p','Public WhatsApp: '+s.whatsapp),el('p','Selected products for review:'));const ul=el('ul',null);let reviewPage=0;const paint=rows=>{ul.replaceChildren();rows.forEach(p=>{const li=el('li',p.name+' — '+(p.category||'Uncategorised')+' · '+(p.approved?'Approved':'Needs review')+' · '+(p.description||''));const b=el('button',p.approved?'Reject listing':'Approve listing');b.className='dogo-btn dogo-btn--outline dogo-btn--sm';b.onclick=async()=>{const reason=prompt('Product review reason (minimum 8 characters)');if(!reason||reason.trim().length<8)return;try{checked(await sb.rpc('marketplace_listing_review',{p_business:s.business_id,p_product:p.product_id,p_approve:!p.approved,p_reason:reason}));paint(checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:reviewPage*50})));}catch(e){status('Listing review failed.');}};li.append(b);ul.append(li);});};paint(ps);const next=el('button','Next 50'),prev=el('button','Previous 50');next.onclick=async()=>{reviewPage++;paint(checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:reviewPage*50})));};prev.onclick=async()=>{reviewPage=Math.max(0,reviewPage-1);paint(checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:reviewPage*50})));};detail.append(prev,next);detail.append(ul);const row=el('tr',null);row.append(detail);tr.after(row);
 // The catalogue may be activated before checkout. Keep the product review usable.
 const destinationResult=await sb.from('marketplace_payment_destinations').select('enabled,account_ref,notification_id,is_live').eq('business_id',s.business_id).maybeSingle();
 if(destinationResult.error){detail.append(el('p','Payment setup is unavailable. Do not enable checkout until the payment service has been verified.'));return;}
 const destination=destinationResult.data;
 const form=el('form',null),title=el('h4','Approved Pesapal merchant account'),help=el('p','The operator must verify account ownership and register the approved IPN endpoint, then configure the matching server-side credentials. Withdrawals are handled by Pesapal.');
 const account=el('input',null),notification=el('input',null),live=el('input',null),verify=el('input',null),save=el('button','Save approved account');account.placeholder='Verified account reference';notification.placeholder='Pesapal IPN notification ID';account.value=destination?.account_ref||'';notification.value=destination?.notification_id||'';account.required=notification.required=true;live.type=verify.type='checkbox';live.checked=destination?.is_live===true;verify.checked=destination?.enabled===true;save.type='submit';account.className=notification.className='dogo-input';save.className='dogo-btn dogo-btn--primary';
 const accountLabel=el('label','Verified account reference'),notificationLabel=el('label','Pesapal IPN notification ID');accountLabel.className=notificationLabel.className='dogo-field';accountLabel.append(account);notificationLabel.append(notification);const llabel=el('label',' Live provider account (unchecked = sandbox only)');llabel.prepend(live);
 const vlabel=el('label',' Verified merchant ownership; enable checkout');vlabel.prepend(verify);const options=el('div',null);options.className='dogo-btn-row';options.append(llabel,vlabel);form.append(title,help,accountLabel,notificationLabel,options,save);
 form.onsubmit=async e=>{e.preventDefault();if(verify.checked&&!confirm('Enable checkout only after independently verifying the merchant account and registering its IPN?'))return;save.disabled=true;try{checked(await sb.from('marketplace_payment_destinations').upsert({business_id:s.business_id,enabled:verify.checked,account_ref:account.value,notification_id:notification.value,is_live:live.checked},{onConflict:'business_id'}));status('Merchant account approval saved.');}catch{status('Unable to save merchant approval.');}finally{save.disabled=false;}};
 detail.append(form);
 }catch(e){status('Unable to review selected products.');review.disabled=false;}};
 btn.onclick=async()=>{if(!confirm((approved?'Suspend':'Approve')+' '+s.name+' in Dogo Market?'))return;btn.disabled=true;try{const reason=prompt('Review or suspension reason (at least 8 characters)');if(!reason||reason.trim().length<8){btn.disabled=false;return;}checked(await sb.rpc('marketplace_admin_review',{p_business:s.business_id,p_approved:!approved,p_reason:reason}));await loadModeration();status('Moderation saved.');}catch(e){status('Moderation failed.');btn.disabled=false;}};
 }
}
$('store-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;if(b)b.disabled=true;try{
 const payload={business_id:bid,name:$('m-name').value.trim(),slug:$('m-slug').value.trim(),town:$('m-town').value.trim(),whatsapp:$('m-phone').value.trim(),about:$('m-about').value.trim(),published:$('m-publish').checked};
 checked(await sb.from('marketplace_stores').upsert(payload,{onConflict:'business_id'}));await loadStore();status('Storefront saved.');if(ctx.platform)await loadModeration();
 }catch(e){status(e.code==='23505'?'This store link is already in use. Choose another slug.':saveError(e, 'Could not save storefront. Check the details and try again.'));}finally{if(b)b.disabled=false;}};
$('product-filter').oninput=renderProducts;$('prev-product').onclick=()=>{page=Math.max(0,page-1);loadProducts().catch(()=>status('Could not load products.'));};$('next-product').onclick=()=>{page++;loadProducts().catch(()=>status('Could not load products.'));};
$('mod-prev').onclick=()=>{modPage=Math.max(0,modPage-1);loadModeration().catch(()=>status('Could not load moderation.'));};$('mod-next').onclick=()=>{modPage++;loadModeration().catch(()=>status('Could not load moderation.'));};
(async()=>{try{ctx=await D.boot('marketplace',{adminOnly:true});if(!ctx)return;if(ctx.offline){status('Connect to the internet to manage your public store.');return;}bid=ctx.businessId;if(ctx.platform){$('moderation').hidden=false;await loadModeration();}if(ctx.profile?.role==='admin'&&bid){try{await loadStore();$('merchant-section').hidden=false;}catch(e){if(!ctx.platform)throw e;}}status('');}catch(e){status('Marketplace is not available. Confirm database setup and sign-in.');}})();
})();

