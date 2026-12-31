(function(){
'use strict';
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!==null)a.textContent=text;return a;};
let bid,ctx,store=null,products=[],listings=new Map(),moderation=new Map(),page=0,modPage=0,moreProducts=false;
const selected=new Set(),listingStates=new Map();
let locationReady=false,locationInitialized=false,experienceReady=false,operatorAuthorized=null,checkingAccess=false,storeCheckIssue='';
const platformMode=new URLSearchParams(location.search).get("scope")==="platform";
if(platformMode){location.replace("admin/index.html#market");return;}
const status=s=>{$('market-status').textContent=s;};
function checked(result){if(result.error)throw result.error;return result.data;}
const missingSchema=error=>['PGRST202','PGRST204','PGRST205','42P01','42703','42883'].includes(error?.code);
function syncWriteAccess(){
 const denied=operatorAuthorized===false;
 const message=denied?'Editing is unavailable for this Dogo ID. Ask the platform owner to verify your marketplace operator access for this business, then retry.':!experienceReady?(storeCheckIssue||'Checking publication access. Your selection and POS stock are unchanged.'):'';
 $('store-write-status').textContent=denied?message:'';
 $('listing-write-status').textContent=message;
 document.querySelectorAll('[data-market-write]').forEach(button=>{
  button.disabled=checkingAccess||denied||(button.dataset.marketWrite==='bulk'&&(!experienceReady||operatorAuthorized!==true))||(button.dataset.marketWrite==='pricing'&&button.dataset.listed!=='true');
 });
 $('retry-store-access').disabled=checkingAccess;
}
function allowWrite(bulk=false){
 if(checkingAccess||operatorAuthorized===false||(bulk&&(!experienceReady||operatorAuthorized!==true))){syncWriteAccess();return false;}
 return true;
}
function saveError(error, fallback) {
 if (error?.code === '42501') {
  operatorAuthorized=false;syncWriteAccess();
  return 'Save denied. Use an active business admin account authorized as a marketplace operator for this shop. Store approval alone does not grant editing access.';
 }
 return fallback;
}
async function loadReadiness(){
 $('store-setup').hidden=false;
 checkingAccess=true;syncWriteAccess();
 try{
 const result=await sb.rpc('marketplace_merchant_readiness');
 if(result.error)throw result.error;
 const r=result.data;
 experienceReady=true;storeCheckIssue='';operatorAuthorized=r.operator_authorized===true;
 locationReady=r.location_schema_available===true;
 $('store-location').hidden=!locationReady;
 if(locationReady){const draftBranch=locationInitialized?$('m-branch').value:r.branch_id||'';const branches=checked(await sb.from('branches').select('id,name').eq('business_id',bid).eq('active',true));$('m-branch').replaceChildren(el('option','Main store'));$('m-branch').firstElementChild.value='';for(const b of branches){const option=el('option',b.name);option.value=b.id;$('m-branch').append(option);}$('m-branch').value=draftBranch;locationInitialized=true;}
 const steps=[['Business profile',r.profile_complete],['Select catalogue products',r.selected_count>0],['Publish storefront and complete approval',r.published&&r.approved&&r.reviewed_count>0&&r.operator_authorized]];
 $('setup-checklist').replaceChildren(...steps.map(([name,done])=>el('li',(done?'Complete: ':'To do: ')+name)));
 let payment=false;
 try{const p=await D.paymentApi('/gateways');payment=(p.gateways||[]).some(g=>g.gateway==='paystack'&&g.configured);$('setup-checklist').append(el('li',(payment?'Configured: ':'To do: ')+'Paystack payments — sandbox acceptance required'));}catch{$('setup-checklist').append(el('li','Paystack setup could not be verified. Open payment settings.'));}
 const complete=steps.every(([,done])=>done)&&payment;
 $('setup-checklist').hidden=complete;
 $('store-setup').querySelector('h2').textContent=complete?'Store operations':'Store setup';
 $('setup-status').textContent=!r.operator_authorized?'This account needs marketplace operator verification by the platform owner. Store approval does not authorize editing.':!r.payment_schema_available?'Checkout schema is missing; catalogue publishing remains independent.':r.selected_count>r.reviewed_count?'Some selected products await approval or have changed since review.':'Store publication and account checks updated.';
 }catch(error){
  experienceReady=false;locationReady=false;$('store-location').hidden=true;
  storeCheckIssue=missingSchema(error)?'Bulk publishing is unavailable until Dogo completes the store update. Your selection and POS stock are unchanged.':'Publication access could not be checked. Retry store checks; your selection is retained.';
  if(error?.code==='42501')operatorAuthorized=false;
  else if(operatorAuthorized!==false)operatorAuthorized=null;
  $('setup-checklist').replaceChildren();
  $('setup-checklist').hidden=false;
  $('store-setup').querySelector('h2').textContent='Store setup';
  $('setup-status').textContent=missingSchema(error)?'Store checks are unavailable until Dogo completes the store update. Store approval and operator access are separate checks.':error?.code==='42501'?'An active business admin account is required. Ask the platform owner to check your access.':'Store checks could not be loaded. Retry to verify your account and publication status.';
 }finally{checkingAccess=false;syncWriteAccess();}
}
async function loadStore(){
 store=checked(await sb.from('marketplace_stores').select('business_id,slug,name,town,about,whatsapp,published').eq('business_id',bid).maybeSingle());
 const approval=checked(await sb.from('marketplace_moderation').select('approved').eq('business_id',bid).maybeSingle());
 if(store){$('m-name').value=store.name;$('m-slug').value=store.slug;$('m-town').value=store.town;$('m-phone').value=store.whatsapp;$('m-about').value=store.about;$('m-publish').checked=store.published;}
 else {$('m-name').value=ctx.business?.name||'';$('m-slug').value=(ctx.business?.name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,63);}
 $('approval-status').textContent=store?(approval?.approved?'Store approval: approved. '+(store.published?'Store is opted in.':'Store is unpublished.')+' Public visibility also requires a verified operator and approved product listings.':'Store approval: awaiting review. Contact the Dogo Market team to request review.'):'Save your storefront to choose products.';
 $('store-link').hidden=!(store?.published&&approval?.approved);if(store)$('store-link').href='marketplace.html?shop='+encodeURIComponent(store.slug);
 await loadShare(store&&store.published&&approval?.approved);
 $('listings-section').hidden=!store;if(store)await loadProducts();
}
async function loadShare(live){
 const box=$('share-section');box.hidden=!live;if(!live)return;
 const profile=location.origin+'/s/'+encodeURIComponent(store.slug);
 $('share-profile').href=profile;$('share-profile').textContent=profile;
 $('share-wa').href='https://wa.me/?text='+encodeURIComponent('Shop '+store.name+' on Dogo: '+profile);
 $('paid-share').hidden=true;
 const [f,p]=await Promise.all([sb.from('dogo_storefronts').select('link_slug,paid_until,suspended').eq('business_id',bid).maybeSingle(),sb.from('dogo_storefront_plan').select('price_monthly,grace_days').maybeSingle()]);
 if(f.error||p.error){$('share-plan').textContent='';return;}
 const row=f.data,active=row&&!row.suspended&&Date.parse(row.paid_until)+(p.data?.grace_days||0)*86400000>Date.now();
 $('share-plan').textContent=active?'Dedicated link paid until '+new Date(row.paid_until).toLocaleDateString('en-KE')+'.':(row?'Your dedicated link is not active. Your products, orders and POS are unaffected. ':'')+(p.data?.price_monthly?'Dedicated link and QR code: '+D.kes(p.data.price_monthly)+' per month. Contact Dogo to activate.':'Dedicated links are not on sale yet.');
 if(!active)return;
 const link=location.origin+'/s/'+encodeURIComponent(row.link_slug);
 $('paid-share').hidden=false;$('share-dedicated').textContent=link;$('share-dedicated').href=link;
 $('share-subdomain').textContent='Subdomain (live once Dogo enables wildcard DNS): '+row.link_slug+'.dogopos.co.ke';
 const qr=window.qrcode(0,'M');qr.addData(link);qr.make();$('share-qr').src=qr.createDataURL(6,12);
}
function storefrontControls(businessId){
 const form=el('form',null),slug=el('input',null),months=el('input',null),amount=el('input',null),ref=el('input',null),save=el('button','Record payment and activate'),suspend=el('button','Suspend link'),resume=el('button','Resume link');
 slug.placeholder='Link name e.g. celpas';months.type='number';months.min='1';months.max='24';months.placeholder='Months';amount.type='number';amount.min='0';amount.step='0.01';amount.placeholder='Amount received (KES)';ref.placeholder='Payment reference';
 for(const i of [slug,months,amount,ref]){i.className='dogo-input';i.required=true;i.setAttribute('aria-label',i.placeholder);}
 save.type='submit';suspend.type=resume.type='button';save.className='dogo-btn dogo-btn--primary';suspend.className=resume.className='dogo-btn dogo-btn--outline';
 form.append(el('h4','Dedicated storefront link'),slug,months,amount,ref,save,suspend,resume);
 form.onsubmit=async e=>{e.preventDefault();if(!confirm('Confirm this payment was received?'))return;save.disabled=true;try{checked(await sb.rpc('storefront_activate',{p_business:businessId,p_slug:slug.value.trim().toLowerCase(),p_months:Number(months.value),p_amount:Number(amount.value),p_reference:ref.value.trim()}));status('Storefront link activated.');}catch(x){status(x.message||'Could not activate the link.');}finally{save.disabled=false;}};
 const toggle=value=>async()=>{const reason=prompt('Reason (at least 8 characters)');if(!reason)return;try{checked(await sb.rpc('storefront_suspend',{p_business:businessId,p_suspended:value,p_reason:reason}));status('Storefront updated.');}catch(x){status(x.message||'Could not update the link.');}};
 suspend.onclick=toggle(true);resume.onclick=toggle(false);
 return form;
}
$('plan-form').onsubmit=async e=>{e.preventDefault();try{checked(await sb.rpc('storefront_set_plan',{p_price:$('plan-price').value?Number($('plan-price').value):null,p_grace:Number($('plan-grace').value)}));status('Storefront pricing saved.');}catch(x){status(x.message||'Could not save pricing.');}};
async function loadEscalations(){const {data,error}=await sb.from('marketplace_order_issues').select('order_id,kind,message,response,created_at').eq('status','escalated').order('created_at',{ascending:false}).limit(50);const box=$('escalations');box.replaceChildren();if(error)return;box.append(el('h3','Escalated requests ('+data.length+')'));for(const i of data)box.append(el('p',i.kind+' · order '+i.order_id+' · '+i.message+(i.response?' · Merchant: '+i.response:'')));}
async function loadPlan(){const {data,error}=await sb.from('dogo_storefront_plan').select('price_monthly,grace_days').maybeSingle();$('plan-form').hidden=!!error;if(data){$('plan-price').value=data.price_monthly??'';$('plan-grace').value=data.grace_days;}}
async function loadProducts() {
 const {data,error}=await sb.from('products').select('id,name,price,category').eq('business_id',bid).eq('archived',false).order('name').order('id').range(page*50,page*50+50);
 if(error)throw error;moreProducts=data.length>50;products=data.slice(0,50);listings=new Map();
 if(products.length){const rows=checked(await sb.from('marketplace_listings').select('product_id,show_price').eq('business_id',bid).in('product_id',products.map(p=>p.id)));rows.forEach(l=>listings.set(l.product_id,l));
 listingStates.clear();const states=await sb.rpc('marketplace_my_listing_statuses',{p_products:products.map(p=>p.id)});if(!states.error)for(const s of states.data||[])listingStates.set(s.product_id,s.status);else if(states.error.code==='42501')saveError(states.error);else if(missingSchema(states.error)){experienceReady=false;storeCheckIssue='Product review checks are unavailable until Dogo completes the store update. Your selection is retained.';}}
 renderProducts();
}
function renderProducts(){
 const body=$('listing-rows');body.replaceChildren();$('prev-product').disabled=page===0;$('next-product').disabled=!moreProducts;
 const q=$('product-filter').value.toLowerCase();
 for(const p of products.filter(p=>(p.name+' '+(p.category||'')).toLowerCase().includes(q))){
 const tr=el('tr',null), selection=el('td',null),checkbox=el('input',null);checkbox.type='checkbox';checkbox.checked=selected.has(p.id);checkbox.setAttribute('aria-label','Select '+p.name);checkbox.onchange=()=>{if(checkbox.checked)selected.add(p.id);else selected.delete(p.id);$('selection-status').textContent=selected.size+' selected';};selection.append(checkbox);const listing=listings.get(p.id),toggle=el('button',listing?'Unlist':'List product'),mode=el('button',listing?.show_price===false?'Quote only':'Show price');toggle.className=mode.className='dogo-btn dogo-btn--outline dogo-btn--sm';mode.disabled=!listing;
 toggle.dataset.marketWrite='listing';mode.dataset.marketWrite='pricing';mode.dataset.listed=String(!!listing);
 toggle.onclick=async()=>{if(!allowWrite())return;toggle.disabled=true;try{if(listing)checked(await sb.from('marketplace_listings').delete().eq('business_id',bid).eq('product_id',p.id));else checked(await sb.from('marketplace_listings').insert({business_id:bid,product_id:p.id,show_price:true}));await loadProducts();status('Listing saved.');}catch(e){status(saveError(e, 'Could not save listing.'));}finally{syncWriteAccess();}};
 mode.onclick=async()=>{if(!listing||!allowWrite())return;mode.disabled=true;try{checked(await sb.from('marketplace_listings').update({show_price:!listing.show_price}).eq('business_id',bid).eq('product_id',p.id));await loadProducts();status('Pricing mode saved.');}catch(e){status(saveError(e, 'Could not update pricing.'));}finally{syncWriteAccess();}};
 const action=el('td',null),pricing=el('td',null);action.append(el('span',listingStates.get(p.id)||(listing?'Selected — review unverified':'POS only')),toggle);pricing.append(mode);tr.append(selection,el('td',p.name),el('td',D.kes(p.price)),action,pricing);['Select','Product','Price','Public listing','Pricing'].forEach((label,i)=>tr.children[i].dataset.label=label);body.append(tr);
 }
 syncWriteAccess();
}
async function loadModeration(){
 const rows=checked(await sb.from('marketplace_stores').select('business_id,name,town,about,whatsapp,slug,published').order('name').order('business_id').range(modPage*25,modPage*25+25)), more=rows.length>25;rows.splice(25);
 const ids=rows.map(s=>s.business_id);
 moderation=new Map();if(ids.length){const ms=checked(await sb.from('marketplace_moderation').select('business_id,approved').in('business_id',ids));ms.forEach(m=>moderation.set(m.business_id,m.approved));}
 const body=$('moderation-rows');body.replaceChildren();$('mod-prev').disabled=modPage===0;$('mod-next').disabled=!more;
 for(const s of rows){const tr=el('tr',null),approved=moderation.get(s.business_id)===true,btn=el('button',approved?'Suspend listing':'Approve store'),review=el('button','Review'),action=el('td',null),reviewCell=el('td',null),name=el('td',s.name);name.append(el('small',' / '+s.slug));action.append(btn);reviewCell.append(review);tr.append(name,el('td',s.town),el('td',(approved?'Approved':'Not approved')+(s.published?' / opted in':' / hidden')),reviewCell,action);body.append(tr);btn.className=review.className='dogo-btn dogo-btn--outline dogo-btn--sm';
 review.onclick=async()=>{review.disabled=true;try{
 const ps=checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:0}));
 const detail=el('td',null);detail.colSpan=5;detail.append(storefrontControls(s.business_id));detail.append(el('p',s.about||'No description'),el('p','Public WhatsApp: '+s.whatsapp),el('p','Selected products for review:'));const ul=el('ul',null);let reviewPage=0;const paint=rows=>{ul.replaceChildren();rows.forEach(p=>{const li=el('li',p.name+' — '+(p.category||'Uncategorised')+' · '+(p.approved?'Approved':'Needs review')+' · '+(p.description||''));const b=el('button',p.approved?'Reject listing':'Approve listing');b.className='dogo-btn dogo-btn--outline dogo-btn--sm';b.onclick=async()=>{const reason=prompt('Product review reason (minimum 8 characters)');if(!reason||reason.trim().length<8)return;try{checked(await sb.rpc('marketplace_listing_review',{p_business:s.business_id,p_product:p.product_id,p_approve:!p.approved,p_reason:reason}));paint(checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:reviewPage*50})));}catch(e){status('Listing review failed.');}};li.append(b);ul.append(li);});};paint(ps);const next=el('button','Next 50'),prev=el('button','Previous 50');next.onclick=async()=>{reviewPage++;paint(checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:reviewPage*50})));};prev.onclick=async()=>{reviewPage=Math.max(0,reviewPage-1);paint(checked(await sb.rpc('marketplace_listing_review_queue',{p_business:s.business_id,p_skip:reviewPage*50})));};detail.append(prev,next);detail.append(ul);const row=el('tr',null);row.append(detail);tr.after(row);
 // The catalogue may be activated before checkout. Keep the product review usable.
 const destinationResult=await sb.from('marketplace_payment_destinations').select('enabled,account_ref,notification_id,is_live,provider').eq('business_id',s.business_id).maybeSingle();
 if(destinationResult.error){detail.append(el('p','Payment setup is unavailable. Do not enable checkout until the payment service has been verified.'));return;}
 const destination=destinationResult.data?.provider==='paystack'?destinationResult.data:null;
 const form=el('form',null),title=el('h4','Approved Paystack merchant account'),help=el('p','The operator must verify account ownership and configure the shared Paystack webhook, then configure the matching server-side credentials. Settlement is handled by Paystack.');
 const account=el('input',null),notification=el('input',null),live=el('input',null),verify=el('input',null),save=el('button','Save approved account');account.placeholder='Verified account reference';notification.placeholder='Account approval UUID';account.value=destination?.account_ref||'';notification.value=destination?.notification_id||'';account.required=notification.required=true;live.type=verify.type='checkbox';live.checked=destination?.is_live===true;verify.checked=destination?.enabled===true;save.type='submit';account.className=notification.className='dogo-input';save.className='dogo-btn dogo-btn--primary';
 const accountLabel=el('label','Verified account reference'),notificationLabel=el('label','Account approval UUID');accountLabel.className=notificationLabel.className='dogo-field';accountLabel.append(account);notificationLabel.append(notification);const llabel=el('label',' Live provider account (unchecked = sandbox only)');llabel.prepend(live);
 const vlabel=el('label',' Verified merchant ownership; enable checkout');vlabel.prepend(verify);const options=el('div',null);options.className='dogo-btn-row';options.append(llabel,vlabel);form.append(title,help,accountLabel,notificationLabel,options,save);
 form.onsubmit=async e=>{e.preventDefault();if(verify.checked&&!confirm('Enable checkout only after independently verifying the merchant account and configuring the shared webhook?'))return;save.disabled=true;try{checked(await sb.from('marketplace_payment_destinations').upsert({business_id:s.business_id,provider:"paystack",enabled:verify.checked,account_ref:account.value,notification_id:notification.value,is_live:live.checked},{onConflict:'business_id'}));status('Merchant account approval saved.');}catch{status('Unable to save merchant approval.');}finally{save.disabled=false;}};
 detail.append(form);
 }catch(e){status('Unable to review selected products.');review.disabled=false;}};
 btn.onclick=async()=>{if(!confirm((approved?'Suspend':'Approve')+' '+s.name+' in Dogo Market?'))return;btn.disabled=true;try{const reason=prompt('Review or suspension reason (at least 8 characters)');if(!reason||reason.trim().length<8){btn.disabled=false;return;}checked(await sb.rpc('marketplace_admin_review',{p_business:s.business_id,p_approved:!approved,p_reason:reason}));await loadModeration();status('Moderation saved.');}catch(e){status('Moderation failed.');btn.disabled=false;}};
 }
}
$('store-preview').onclick=()=>{$('store-preview-body').replaceChildren(el('h3',$('m-name').value),el('p',$('m-town').value),el('p',$('m-about').value),el('p','Public contact: '+$('m-phone').value));$('store-preview-dialog').showModal();};
$('store-preview-close').onclick=()=>$('store-preview-dialog').close();
$('select-products').onclick=()=>{for(const p of products.filter(p=>(p.name+' '+(p.category||'')).toLowerCase().includes($('product-filter').value.toLowerCase())))selected.add(p.id);renderProducts();$('selection-status').textContent=selected.size+' selected';};
async function publishSelection(publish){
 if(!allowWrite(true))return;
 if(!selected.size){status('Select catalogue products first.');return;}
 if(selected.size>50){status('Select at most 50 products per batch.');return;}
 const buttons=[$('publish-products'),$('unpublish-products')];buttons.forEach(b=>b.disabled=true);
 try{checked(await sb.rpc('marketplace_publish_products',{p_products:[...selected],p_publish:publish}));selected.clear();$('selection-status').textContent='Selection saved. Publication still requires store and product approval.';await loadReadiness();await loadProducts();}catch(e){if(missingSchema(e)){experienceReady=false;storeCheckIssue='Bulk publishing is unavailable until Dogo completes the store update. Your selection is retained.';status(storeCheckIssue);}else status(saveError(e,e.message||'Could not save selection.'));}finally{syncWriteAccess();}
}
$('publish-products').onclick=()=>publishSelection(true);$('unpublish-products').onclick=()=>publishSelection(false);
$('store-form').onsubmit=async e=>{e.preventDefault();if(!allowWrite())return;const b=e.submitter;if(b)b.disabled=true;try{
 const payload={business_id:bid,name:$('m-name').value.trim(),slug:$('m-slug').value.trim(),town:$('m-town').value.trim(),whatsapp:$('m-phone').value.trim(),about:$('m-about').value.trim(),published:$('m-publish').checked};
 if(locationReady)payload.branch_id=$('m-branch').value||null;
 checked(await sb.from('marketplace_stores').upsert(payload,{onConflict:'business_id'}));await loadReadiness();await loadStore();status('Storefront saved.');if(platformMode&&ctx.platform?.isPrimaryOwner)await loadModeration();
 }catch(e){status(e.code==='23505'?'This store link is already in use. Choose another slug.':saveError(e, 'Could not save storefront. Check the details and try again.'));}finally{syncWriteAccess();}};
$('retry-store-access').onclick=async()=>{await loadReadiness();if(store)try{await loadProducts();}catch{status('Could not refresh listing status. Your selection is retained.');}};
$('product-filter').oninput=renderProducts;$('prev-product').onclick=()=>{page=Math.max(0,page-1);loadProducts().catch(()=>status('Could not load products.'));};$('next-product').onclick=()=>{page++;loadProducts().catch(()=>status('Could not load products.'));};
$('mod-prev').onclick=()=>{modPage=Math.max(0,modPage-1);loadModeration().catch(()=>status('Could not load moderation.'));};$('mod-next').onclick=()=>{modPage++;loadModeration().catch(()=>status('Could not load moderation.'));};
(async()=>{try{ctx=await D.boot('marketplace',{adminOnly:true});if(!ctx)return;if(ctx.offline){status('Connect to the internet to manage your public store.');return;}bid=ctx.businessId;if(platformMode&&!ctx.platform?.isPrimaryOwner){status('Platform owner access required.');return;}if(platformMode&&ctx.platform?.isPrimaryOwner){$('moderation').hidden=false;await loadPlan();await loadEscalations();await loadModeration();}if(!platformMode&&ctx.profile?.role==='admin'&&bid){try{await loadReadiness();await loadStore();$('merchant-section').hidden=false;}catch(e){if(!ctx.platform)throw e;}}status('');}catch(e){status('Marketplace is not available. Confirm database setup and sign-in.');}})();
})();

