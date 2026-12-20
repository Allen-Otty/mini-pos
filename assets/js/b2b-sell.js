(function(){
'use strict';
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;return a;};
const checked=r=>{if(r.error)throw r.error;return r.data;};
const status=s=>{$('sell-status').textContent=s;};
let ctx={businessId:null},seller=null,editing=null,ownProducts=[];
function parseTiers(text){
  const rows=text.split(',').map(x=>x.trim()).filter(Boolean).map(x=>{const [q,p]=x.split(':').map(v=>Number(v.trim()));return {min_qty:q,unit_price:p};});
  if(!rows.length||rows.some(r=>!(r.min_qty>0)||!(r.unit_price>=0)))throw new Error('Write tiers as quantity:price, for example 1:500, 12:480');
  if(new Set(rows.map(r=>r.min_qty)).size!==rows.length)throw new Error('Each tier quantity must be different.');
  return rows;
}
async function loadSeller(){
  const rows=checked(await sb.from('b2b_sellers').select('*').or('business_id.eq.'+(ctx.businessId||'00000000-0000-0000-0000-000000000000')+',created_by.eq.'+ctx.userId).limit(5));
  seller=rows.find(s=>s.business_id&&s.business_id===ctx.businessId)||rows[0]||null;
  $('reg-card').hidden=!!seller;$('console').hidden=!seller;
  if(!seller){if(ctx.businessId){$('r-name').value=ctx.businessName||'';}return;}
  $('seller-title').textContent=seller.name;
  $('seller-state').textContent=seller.status==='approved'?'Approved: buyers can see your catalogue.':seller.status==='pending'?'Waiting for administrator approval. You can prepare your catalogue meanwhile.':'Suspended. Contact Dogo support.';
  $('p-min').value=seller.min_order_value;$('p-fee').value=seller.delivery_fee;$('i-import').hidden=!seller.business_id;
  $('i-product-field').hidden=!seller.business_id;
  if(seller.business_id){
    ownProducts=checked(await sb.from('products').select('id,name,price,unit,track_lots,track_serials,item_type').eq('business_id',ctx.businessId).eq('archived',false).order('name').range(0,999)).filter(p=>!p.track_lots&&!p.track_serials&&p.item_type!=='service');
    $('i-product').replaceChildren(el('option','Choose existing product'));$('i-product').firstChild.value='';
    ownProducts.forEach(p=>{const opt=el('option',p.name);opt.value=p.id;$('i-product').append(opt);});
  }
  await Promise.all([loadItems(),loadCredit()]);
}
async function loadItems(){
  const rows=checked(await sb.from('b2b_items').select('id,product_id,stock_units_per_unit,name,unit,pack_size,moq,available_qty,active,b2b_price_tiers(min_qty,unit_price)').eq('seller_id',seller.id).order('name').limit(500));
  const body=$('item-rows');body.replaceChildren();
  for(const it of rows){
    const tiers=it.b2b_price_tiers.slice().sort((a,b)=>a.min_qty-b.min_qty);
    const edit=el('button','Edit'),tog=el('button',it.active?'Hide':'Show'),act=el('td',null);
    edit.className=tog.className='dogo-btn dogo-btn--outline dogo-btn--sm';edit.type=tog.type='button';
    edit.onclick=()=>{editing=it.id;$('i-product').value=it.product_id||'';$('i-product').disabled=true;$('i-factor').value=it.stock_units_per_unit;$('i-name').value=it.name;$('i-unit').value=it.unit;$('i-pack').value=it.pack_size;$('i-moq').value=it.moq;$('i-avail').value=it.available_qty==null?'':it.available_qty;$('i-tiers').value=tiers.map(t=>t.min_qty+':'+t.unit_price).join(', ');$('i-name').focus();};
    tog.onclick=async()=>{try{checked(await sb.from('b2b_items').update({active:!it.active}).eq('id',it.id));await loadItems();}catch{status('Could not update the item.');}};
    act.append(edit,document.createTextNode(' '),tog);
    const tr=el('tr',null);tr.append(el('td',it.name+(it.active?'':' (hidden)')),el('td',tiers.map(t=>t.min_qty+'+: '+D.kes(t.unit_price)).join(' · ')),el('td',it.product_id?'Linked POS stock':it.available_qty==null?'Made to order':String(it.available_qty)),act);body.append(tr);
  }
}
async function loadCredit(){
  const rows=checked(await sb.from('b2b_credit_terms').select('*').eq('seller_id',seller.id).limit(200)),body=$('credit-rows');body.replaceChildren();
  for(const c of rows){
    const b=el('button',c.enabled?'Disable':'Enable');b.type='button';b.className='dogo-btn dogo-btn--outline dogo-btn--sm';
    b.onclick=async()=>{try{checked(await sb.from('b2b_credit_terms').update({enabled:!c.enabled}).eq('seller_id',seller.id).eq('buyer_business_id',c.buyer_business_id));await loadCredit();}catch{status('Could not update credit.');}};
    const tr=el('tr',null),act=el('td',null);act.append(b);tr.append(el('td',c.buyer_business_id),el('td',D.kes(c.credit_limit)),el('td',String(c.terms_days)+(c.enabled?'':' (disabled)')),act);body.append(tr);
  }
}
$('i-product').onchange=()=>{const p=ownProducts.find(x=>x.id===$('i-product').value);if(p){$('i-name').value=p.name;$('i-unit').value=p.unit||'pc';$('i-tiers').value='1:'+p.price;}};
$('reg-form').onsubmit=async e=>{e.preventDefault();try{
  checked(await sb.rpc('b2b_register_seller',{p_name:$('r-name').value.trim(),p_phone:$('r-phone').value.trim(),p_town:$('r-town').value.trim(),p_about:$('r-about').value.trim(),p_dogo_shop:!!ctx.businessId}));
  await loadSeller();status('Application submitted.');
}catch(err){status(err.message||'Could not submit the application.');}};
$('prof-form').onsubmit=async e=>{e.preventDefault();try{checked(await sb.from('b2b_sellers').update({min_order_value:Number($('p-min').value||0),delivery_fee:Number($('p-fee').value||0)}).eq('id',seller.id));status('Terms saved.');}catch{status('Could not save terms.');}};
$('item-form').onsubmit=async e=>{e.preventDefault();try{
  const tiers=parseTiers($('i-tiers').value);
  const row={seller_id:seller.id,name:$('i-name').value.trim(),unit:$('i-unit').value.trim()||'pc',pack_size:$('i-pack').value.trim(),moq:Number($('i-moq').value||1),available_qty:$('i-avail').value===''?null:Number($('i-avail').value)};
  checked(await sb.rpc('b2b_save_item',{p_seller:seller.id,p_item:editing,p_product:seller.business_id?$('i-product').value||null:null,p_name:row.name,p_unit:row.unit,p_pack:row.pack_size,p_moq:row.moq,p_available:row.available_qty,p_factor:Number($('i-factor').value||1),p_tiers:tiers}));
  editing=null;$('i-product').disabled=false;e.target.reset();$('i-unit').value='pc';$('i-moq').value='1';await loadItems();status('Item saved.');
}catch(err){status(err.message||'Could not save the item.');}};
$('i-import').onclick=async()=>{try{
  const prods=ownProducts;
  const existing=new Set(checked(await sb.from('b2b_items').select('product_id').eq('seller_id',seller.id).limit(1000)).map(p=>p.product_id));
  const pending=prods.filter(p=>!existing.has(p.id));
  if(!pending.length||!confirm('Import '+pending.length+' eligible products as hidden drafts?'))return;
  for(const p of pending)checked(await sb.rpc('b2b_save_item',{p_seller:seller.id,p_item:null,p_product:p.id,p_name:p.name,p_unit:p.unit||'pc',p_pack:'',p_moq:1,p_available:null,p_factor:1,p_tiers:[{min_qty:1,unit_price:Number(p.price||0)}]}));
  await loadItems();status('Imported as hidden items. Review prices, then press Show on each item.');
}catch(err){status(err.message||'Import failed.');}};
$('credit-form').onsubmit=async e=>{e.preventDefault();try{
  checked(await sb.from('b2b_credit_terms').upsert({seller_id:seller.id,buyer_business_id:$('c-code').value.trim(),credit_limit:Number($('c-limit').value),terms_days:Number($('c-days').value||14),enabled:true},{onConflict:'seller_id,buyer_business_id'}));
  e.target.reset();$('c-days').value='14';await loadCredit();status('Credit terms saved.');
}catch(err){status(err.message&&/foreign key/i.test(err.message)?'That buyer code was not found.':'Could not save credit terms.');}};
async function signIn(create){
  const email=$('a-email').value.trim(),password=$('a-pass').value;
  const r=create?await sb.auth.signUp({email,password}):await sb.auth.signInWithPassword({email,password});
  if(r.error){status(r.error.message);return;}
  if(!r.data.session){status('Check your email to confirm the account, then sign in.');return;}
  location.reload();
}
$('a-in').onclick=()=>signIn(false);$('a-up').onclick=()=>signIn(true);
(async()=>{
  try{
    const {data:{session}}=await sb.auth.getSession();
    if(!session){$('auth-card').hidden=false;status('');return;}
    ctx.userId=session.user.id;
    const prof=await sb.from('profiles').select('business_id').eq('id',session.user.id).maybeSingle();
    if(prof.data&&prof.data.business_id){const c=await D.boot('b2b',{});if(!c)return;ctx=Object.assign(c,{userId:session.user.id,businessName:c.business&&c.business.name});if(c.offline){status('Connect to the internet to sell wholesale.');return;}}
    await loadSeller();status('');
  }catch(e){status('Wholesale selling is not available. Confirm database setup and sign-in.');}
})();
})();
