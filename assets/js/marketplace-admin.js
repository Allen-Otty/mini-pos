(function(){
'use strict';
const publicOrigin=['app://dogo','https://dogo-pos.app'].includes(location.origin) || location.protocol==='app:' ? 'https://dogopos.co.ke' : location.origin;
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!==null)a.textContent=text;return a;};
let bid,ctx,store=null,products=[],listings=new Map(),moderation=new Map(),page=0,modPage=0,moreProducts=false;
const selected=new Set(),listingStates=new Map();
let locationReady=false,locationInitialized=false,experienceReady=false,operatorAuthorized=null,checkingAccess=false,storeCheckIssue='';
const platformMode=new URLSearchParams(location.search).get("scope")==="platform";
if(platformMode){location.replace("admin/index.html#market");return;}
let key,dirty=false,restored=false;
function savedState(suffix=''){
 try{return JSON.parse(sessionStorage.getItem(key+suffix)||'null')||{};}catch{return {};}
}
const fields=['m-name','m-town','m-about','m-slug','m-phone','m-branch','m-publish'];
$('store-form').addEventListener('input',()=>{dirty=true;});
function resume(){
 if(restored)return;
 restored=true;
 const saved=savedState();
 if(saved.draft){
  dirty=true;
  fields.forEach(id=>$(id)[id==='m-publish'?'checked':'value']=saved.draft[id]);
 }
 if(saved.hash===location.hash)requestAnimationFrame(()=>scrollTo(0,saved.y||0));
}

function remember(){
 try{if(key)sessionStorage.setItem(key,JSON.stringify({page,hash:location.hash,y:scrollY,
 draft:dirty?Object.fromEntries(fields.map(id=>[id,$(id)[id==='m-publish'?'checked':'value']])):null,ids:[...selected],filter:$('product-filter').value}));}catch{/* Storage may be disabled. Keep the current view. */}
}
function restore(){
 key=JSON.stringify(['store',ctx.session.user.id,bid,ctx.branchId||ctx.profile.branch_id]);
 const saved=savedState();
 page=saved.page||0;for(const id of saved.ids||[])selected.add(id);
 $('product-filter').value=saved.filter||'';$('selection-status').textContent=selected.size+' selected';
}
window.addEventListener('pagehide',remember);
function route(){
 const requested=location.hash==='#listings-section'?'catalogue':location.hash.slice(1);
 const tab=['catalogue','storefront','insights'].includes(requested)?requested:'overview';
 for(const link of document.querySelectorAll('.dogo-section-tabs a')){
  if(link.getAttribute('href')==='#'+tab)link.setAttribute('aria-current','page');
  else link.removeAttribute('aria-current');
 }
 $('merchant-section').hidden=tab!=='storefront'&&(tab!=='catalogue'||!!store);
 $('listings-section').hidden=tab!=='catalogue'||!store;
 $('store-setup').hidden=['catalogue','storefront','insights'].includes(tab);
 $('insights').hidden=tab!=='insights';
 $('share-section').style.display=tab==='storefront'?'':'none';
}
window.addEventListener('hashchange',route);
async function queue(){return checked(await sb.rpc('market_queue')).find(s=>s.id===bid);}
async function act(op,ids=[]){checked(await sb.rpc('market_action',{shop:bid,op,ids,accepted:$('rules').checked}));}
$('submit-shop').onclick=async()=>{if(!allowWrite())return;try{await act('Submit');await loadReadiness();}catch(e){status(e.message);}};
const status=s=>{$('market-status').textContent=s;};
function checked(result){if(result.error)throw result.error;return result.data;}
const missingSchema=error=>['PGRST202','PGRST204','PGRST205','42P01','42703','42883'].includes(error?.code);
function syncWriteAccess(){
 const denied=operatorAuthorized===false;
 const message=denied?'Editing is unavailable for this Dogo ID. An active shop admin account is required.':!experienceReady?(storeCheckIssue||'Checking publication access. Your selection and POS stock are unchanged.'):'';
 $('store-write-status').textContent=denied?message:'';
 $('listing-write-status').textContent=message;
 document.querySelectorAll('[data-market-write]').forEach(button=>{
  button.disabled=!navigator.onLine||ctx?.offline||checkingAccess||denied||!experienceReady||button.dataset.restricted==='true'||(button.dataset.marketWrite==='bulk'&&(!experienceReady||operatorAuthorized!==true))||(button.dataset.marketWrite==='pricing'&&button.dataset.listed!=='true');
 });
 $('retry-store-access').disabled=checkingAccess;
 $('retry-store-access').textContent=experienceReady && operatorAuthorized===true?'Refresh status':'Retry store checks';
}
function allowWrite(bulk=false){
 if(!navigator.onLine||ctx?.offline||checkingAccess||!experienceReady||operatorAuthorized===false||(bulk&&(!experienceReady||operatorAuthorized!==true))){syncWriteAccess();return false;}
 return true;
}
function saveError(error, fallback) {
 if (error?.code === '42501') {
  operatorAuthorized=false;syncWriteAccess();
  return 'Save denied. Use an active business admin account for this shop. Store approval alone does not grant editing access.';
 }
 return fallback;
}
async function loadReadiness(){
 checkingAccess=true;syncWriteAccess();
 try{
 const result=await sb.rpc('marketplace_merchant_readiness');
 if(result.error)throw result.error;
 const r=result.data;
 experienceReady=true;storeCheckIssue='';operatorAuthorized=r.operator_authorized===true;
 locationReady=r.location_schema_available===true;
 $('store-location').hidden=!locationReady;
 if(locationReady){const draftBranch=locationInitialized?$('m-branch').value:r.branch_id||'';const branches=checked(await sb.from('branches').select('id,name').eq('business_id',bid).eq('active',true));$('m-branch').replaceChildren(el('option','Main store'));$('m-branch').firstElementChild.value='';for(const b of branches){const option=el('option',b.name);option.value=b.id;$('m-branch').append(option);}$('m-branch').value=draftBranch;locationInitialized=true;}
 const model=await queue();
 const count=model?.products.filter(p=>p.published).length||0;
 const state=model?.state||'Draft';
 const complete=!!model?.town?.trim() && !!(model.name?.trim() || r.profile_complete);
 const canSubmit=complete && count>0 && ['Draft','Rejected'].includes(state) && operatorAuthorized;
 const steps=[
  ['Store profile',complete,'storefront','Complete profile'],
  [count+(count===1?' product':' products')+' published',count>0,'catalogue','Approve & publish products'],
  ['Storefront',r.published,'storefront','Publish storefront']
 ];
 $('setup-checklist').replaceChildren(...steps.map(([name,done,target,action])=>{
  const li=el('li',null),link=el('a',null);
  link.href='#'+target;
  link.dataset.done=String(!!done);
  const label=done?name:action;
  link.append(el('span',done?'✓':'○'),el('strong',label),el('small',done?'Edit':'Open'));
  li.append(link);return li;
 }));
 $('setup-status').textContent='Market admission · '+state+(model?.reason?' — '+model.reason:'');
 $('approval-status').textContent=$('setup-status').textContent;
 $('submit-shop').hidden=!canSubmit;
 $('submit-shop').disabled=!canSubmit;
 $('store-counts').textContent=count+' published · '+(model?.products.filter(p=>p.blocked).length||0)+' taken down';
 }catch(error){
  $('submit-shop').disabled=true;$('submit-shop').hidden=true;experienceReady=false;locationReady=false;$('store-location').hidden=true;
  storeCheckIssue=missingSchema(error)?'Bulk publishing is unavailable until Dogo completes the store update. Your selection and POS stock are unchanged.':'Publication access could not be checked. Retry store checks; your selection is retained.';
  if(error?.code==='42501')operatorAuthorized=false;
  else if(operatorAuthorized!==false)operatorAuthorized=null;
  $('setup-checklist').replaceChildren();
  $('setup-checklist').hidden=false;
  $('store-counts').textContent='Product totals unavailable.';
  $('setup-status').textContent=missingSchema(error)?'The store service could not find the publishing functions. Retry or contact Dogo support.':error?.code==='42501'?'An active business admin account is required. Ask the platform owner to check your access.':'Store checks could not be loaded. Retry to verify your account and publication status.';
 }finally{checkingAccess=false;syncWriteAccess();}
}
async function loadStore(){
 store=checked(await sb.from('marketplace_stores').select('business_id,slug,name,town,about,whatsapp,published').eq('business_id',bid).maybeSingle());
 const approval=checked(await sb.from('marketplace_moderation').select('approved').eq('business_id',bid).maybeSingle());
 if(dirty){/* Preserve local edits during refresh. */}
 else if(store){$('m-name').value=store.name;$('m-slug').value=store.slug;$('m-town').value=store.town;$('m-phone').value=store.whatsapp;$('m-about').value=store.about;$('m-publish').checked=store.published;}
 else {$('m-name').value=ctx.business?.name||'';$('m-slug').value=(ctx.business?.name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,63);}
 $('approval-status').textContent=$('setup-status').textContent;
 $('store-link').hidden=!(store?.published&&approval?.approved);if(store)$('store-link').href='marketplace.html?shop='+encodeURIComponent(store.slug);
 loadShare(store&&store.published&&approval?.approved).catch(()=>{$('share-plan').textContent='Sharing details unavailable.';});
 $('listings-section').hidden=!store;if(store)await loadProducts();
}
async function loadShare(live){
 const box=$('share-section');box.hidden=!live;if(!live)return;
 const profile=publicOrigin+'/s/'+encodeURIComponent(store.slug);
 $('share-profile').href=profile;$('share-profile').textContent=profile;
 $('share-wa').href='https://wa.me/?text='+encodeURIComponent('Shop '+store.name+' on Dogo: '+profile);
 $('paid-share').hidden=true;
 const [f,p]=await Promise.all([sb.from('dogo_storefronts').select('link_slug,paid_until,suspended').eq('business_id',bid).maybeSingle(),sb.from('dogo_storefront_plan').select('price_monthly,grace_days').maybeSingle()]);
 if(f.error||p.error){$('share-plan').textContent='';return;}
 const row=f.data,active=row&&!row.suspended&&Date.parse(row.paid_until)+(p.data?.grace_days||0)*86400000>Date.now();
 $('share-plan').textContent=active?'Dedicated link paid until '+new Date(row.paid_until).toLocaleDateString('en-KE')+'.':(row?'Your dedicated link is not active. Your products, orders and POS are unaffected. ':'')+(p.data?.price_monthly?'Dedicated link and QR code: '+D.kes(p.data.price_monthly)+' per month. Contact Dogo to activate.':'Dedicated links are not on sale yet.');
 if(!active)return;
 const link=publicOrigin+'/s/'+encodeURIComponent(row.link_slug);
 $('paid-share').hidden=false;$('share-dedicated').textContent=link;$('share-dedicated').href=link;
 $('share-subdomain').textContent='Subdomain (live once Dogo enables wildcard DNS): '+row.link_slug+'.dogopos.co.ke';
 const qr=window.qrcode(0,'M');qr.addData(link);qr.make();$('share-qr').src=qr.createDataURL(6,12);
}
async function loadProducts() {
 const {data,error}=await sb.from('products').select('id,name,price,category,photo_url,track_lots,track_serials').eq('business_id',bid).eq('archived',false).order('name').order('id').range(page*50,page*50+50);
 if(error)throw error;moreProducts=data.length>50;products=data.slice(0,50);listings=new Map();
 if(products.length){const rows=checked(await sb.from('marketplace_listings').select('product_id,show_price').eq('business_id',bid).in('product_id',products.map(p=>p.id)));rows.forEach(l=>listings.set(l.product_id,l));
 listingStates.clear();
 if(experienceReady)for(const p of (await queue())?.products||[])listingStates.set(p.id,p.blocked?'Taken down · '+p.blocked:p.published?'Published':'POS only');}
 renderProducts();
 try{sessionStorage.setItem(key+':summary',JSON.stringify({name:store.name,state:$('setup-status').textContent,
 items:products.map(p=>p.name+' · '+D.kes(p.price)+' · '+(listingStates.get(p.id)||'POS only'))}));}catch{}
}
function restriction(p){
 if(p.track_lots||p.track_serials)return 'POS only · lot or serial tracking';
 const state=listingStates.get(p.id);
 return state?.startsWith('Taken down')?state:'';
}
function videoEditor(product,cell){
 const editor=el('details',null),input=el('input',null),save=el('button','Publish video'),remove=el('button','Remove video');
 input.type='file';input.accept='video/mp4';input.setAttribute('aria-label','Public video for '+product.name);
 for(const b of [save,remove]){b.type='button';b.dataset.marketWrite='video';b.className='dogo-btn dogo-btn--outline dogo-btn--sm';}
 const message=el('p','Public MP4 · up to 20 MB');message.setAttribute('role','status');
 editor.append(el('summary','Product video'),input,save,remove,message);
 cell.append(editor);
 async function publish(file){
  if(!allowWrite()||editor.inert)return;
  if(file!==null&&(!file||file.type!=='video/mp4'||!file.size||file.size>20971520)){
    message.textContent='Choose an MP4 up to 20 MB.';return;
  }
  editor.inert=true;
  try{
   const path=file?bid+'/'+product.id+'/'+crypto.randomUUID()+'.mp4':null;
   if(file)checked(await sb.storage.from('market-media').upload(path,file,{upsert:false}));
   checked(await sb.rpc('market_video',{pid:product.id,path}));
   input.value='';message.textContent=file?'Video published.':'Video removed from listing.';
  }catch{message.textContent='Video change unconfirmed. Check store access and media setup.';}
  finally{editor.inert=false;}
 }
 save.onclick=()=>publish(input.files[0]);
 remove.onclick=()=>publish(null);
}
function renderProducts(){
 const body=$('listing-rows');body.replaceChildren();$('prev-product').disabled=page===0;$('next-product').disabled=!moreProducts;
 const q=$('product-filter').value.toLowerCase();
 for(const p of products.filter(p=>(p.name+' '+(p.category||'')).toLowerCase().includes(q))){
 const tr=el('tr',null), selection=el('td',null),checkbox=el('input',null);checkbox.type='checkbox';checkbox.checked=selected.has(p.id);checkbox.setAttribute('aria-label','Select '+p.name);checkbox.onchange=()=>{if(checkbox.checked)selected.add(p.id);else selected.delete(p.id);$('selection-status').textContent=selected.size+' selected';};selection.append(checkbox);const listing=listings.get(p.id),toggle=el('button',listing?'Unlist':'List product'),mode=el('button',listing?.show_price===false?'Request a quote':'Show selling price');toggle.className=mode.className='dogo-btn dogo-btn--outline dogo-btn--sm';mode.disabled=!listing;
 toggle.dataset.marketWrite='listing';mode.dataset.marketWrite='pricing';mode.dataset.listed=String(!!listing);
 const published=listingStates.get(p.id)==='Published';
 const blocked=restriction(p);
 checkbox.disabled=!!blocked||!experienceReady;
 toggle.dataset.restricted=String(!!blocked);
 toggle.textContent=published?'Unpublish':'Approve & publish';
 toggle.hidden=!!blocked;
 toggle.onclick=()=>publishSelection(!published,[p.id]);
 mode.onclick=async()=>{if(!listing||!allowWrite())return;mode.disabled=true;try{checked(await sb.from('marketplace_listings').update({show_price:!listing.show_price}).eq('business_id',bid).eq('product_id',p.id));await loadProducts();status('Pricing mode saved.');}catch(e){status(saveError(e, 'Could not update pricing.'));}finally{syncWriteAccess();}};
 const action=el('td',null),pricing=el('td',null);action.append(el('span',blocked||(!experienceReady?'Status unavailable':listingStates.get(p.id)||'POS only')),toggle);pricing.append(mode);if(published&&!blocked&&sb.storage)videoEditor(p,pricing);tr.append(selection,el('td',p.name),el('td',D.kes(p.price)),action,pricing);['Select','Product','Price','Public listing','Pricing'].forEach((label,i)=>tr.children[i].dataset.label=label);if(p.photo_url?.startsWith('https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/product-photos/')){
 const img=el('img',null);img.width=img.height=36;img.alt='';img.src=p.photo_url;tr.children[1].prepend(img);}
 body.append(tr);
 }
 syncWriteAccess();
}
$('store-preview').onclick=()=>{$('store-preview-body').replaceChildren(el('h3',$('m-name').value),el('p',$('m-town').value),el('p',$('m-about').value),el('p','Public contact: '+$('m-phone').value));$('store-preview-dialog').showModal();};
$('store-preview-close').onclick=()=>$('store-preview-dialog').close();
$('select-products').onclick=()=>{for(const p of products.filter(p=>experienceReady&&!restriction(p)&&(p.name+' '+(p.category||'')).toLowerCase().includes($('product-filter').value.toLowerCase())))selected.add(p.id);renderProducts();$('selection-status').textContent=selected.size+' selected';};
async function publishSelection(publish,ids=[...selected]){
 if(!allowWrite(true))return;
 if(publish&&!$('rules').checked){status('Accept the product rules in Catalogue before publishing.');$('rules').focus();return;}
 if(!ids.length){status('Select catalogue products first.');return;}
 if(ids.length>50){status('Select at most 50 products per batch.');return;}
 const buttons=[$('publish-products'),$('unpublish-products')];buttons.forEach(b=>b.disabled=true);
 try{await act(publish?'Publish':'Unpublish',ids);ids.forEach(id=>selected.delete(id));remember();$('selection-status').textContent=selected.size+' selected';await loadReadiness();await loadProducts();}catch(e){if(missingSchema(e)){experienceReady=false;storeCheckIssue='Bulk publishing is unavailable until Dogo completes the store update. Your selection is retained.';status(storeCheckIssue);}else status(saveError(e,e.message||'Could not save selection.'));}finally{syncWriteAccess();}
}
$('publish-products').onclick=()=>publishSelection(true);$('unpublish-products').onclick=()=>publishSelection(false);
$('store-form').onsubmit=async e=>{e.preventDefault();if(!allowWrite())return;const b=e.submitter;if(b)b.disabled=true;try{
 const payload={business_id:bid,name:$('m-name').value.trim(),slug:$('m-slug').value.trim(),town:$('m-town').value.trim(),whatsapp:$('m-phone').value.trim(),about:$('m-about').value.trim(),published:$('m-publish').checked};
 if(locationReady)payload.branch_id=$('m-branch').value||null;
 checked(await sb.from('marketplace_stores').upsert(payload,{onConflict:'business_id'}));dirty=false;remember();await loadReadiness();await loadStore();status('Storefront saved.');route();
 }catch(e){status(e.code==='23505'?'This store link is already in use. Choose another slug.':saveError(e, 'Could not save storefront. Check the details and try again.'));}finally{syncWriteAccess();}};
let recovering=false,retryTimer,attempts=0;
function retryCachedSession(){
 clearTimeout(retryTimer);
 if(attempts<4&&navigator.onLine)retryTimer=setTimeout(refresh,3000*2**attempts++);
}
function connectionNotice(){
 const offline=!navigator.onLine;
 $('submit-shop').disabled=true;
 syncWriteAccess();
 const saved=snapshot.childElementCount?' Saved catalogue shown.':'';
 status((offline?'Offline. Connect to manage your store.':'Sign-in server is slow. Retrying store access.')+saved);
 $('setup-status').textContent='Publishing requires an online admin session. POS sales are separate.';
}
function explain(error){
 if(!navigator.onLine)return 'Offline. Showing saved data.';
 if(error?.status===401||error?.code==='PGRST301')return 'Session expired. Sign in again.';
 if(error?.status===403||error?.code==='42501')return 'Shop admin permission required.';
 return 'Server could not refresh your store. Retry below.';
}
const snapshot=el('section',null);
$('market-status').after(snapshot);
async function refresh(){
 if(recovering)return;
 if(!navigator.onLine){connectionNotice();return;}
 clearTimeout(retryTimer);
 recovering=true;
 try{
  if(ctx.offline){
   const live=await D.requireSession();
   if(!live)return;
   if(live.offline){connectionNotice();retryCachedSession();return;}
   if(live.session.user.id!==ctx.session.user.id||live.profile.business_id!==bid||live.profile.branch_id!==ctx.profile.branch_id||live.profile.role!=='admin'){
    location.reload();return;
   }
   ctx.offline=false;attempts=0;
  }
  await loadReadiness();
  if(!experienceReady){
   status(operatorAuthorized===false?'Shop admin permission required.':'Publishing is temporarily unavailable. You can view your saved catalogue.');
   if(operatorAuthorized!==false){await loadStore();route();resume();}
   return;
  }
  await loadStore();
  snapshot.replaceChildren();status('');route();resume();
 }catch(error){
   status(explain(error));
   if(ctx.offline&&D.isNetworkErr?.(error))retryCachedSession();
 }finally{recovering=false;}
}
$('retry-store-access').onclick=()=>{attempts=0;refresh();};
window.addEventListener('online',()=>{if(key){attempts=0;refresh();}});
window.addEventListener('offline',()=>{if(key)connectionNotice();});
document.addEventListener('visibilitychange',()=>{if(key&&ctx.offline&&!document.hidden)refresh();});
$('product-filter').oninput=renderProducts;$('prev-product').onclick=()=>{page=Math.max(0,page-1);loadProducts().catch(()=>status('Could not load products.'));};$('next-product').onclick=()=>{page++;loadProducts().catch(()=>status('Could not load products.'));};
(async()=>{
 try{
  ctx=await D.boot('marketplace',{adminOnly:true});
  if(!ctx)return;
  bid=ctx.businessId;restore();
  $('store-setup').hidden=false;
  const saved=savedState(':summary');
  if(Array.isArray(saved.items)){
   snapshot.append(el('h3','Saved catalogue · '+saved.name),el('p',saved.state));
   for(const item of saved.items)snapshot.append(el('p',item));
  }
  if(ctx.offline)status(navigator.onLine?'Refreshing sign-in…':'Offline. Showing saved data.');
  await refresh();
 }catch(error){status(explain(error));}
})();
})();
