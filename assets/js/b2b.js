(function(){
'use strict';
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;return a;};
const checked=r=>{if(r.error)throw r.error;return r.data;};
const status=s=>{$('b2b-status').textContent=s;};
let ctx,sellers=[],seller=null,items=[],cart=new Map(),hasCredit=false,requestId=null;
// Display only: the server re-prices every order from the tier table.
function priceFor(item,qty){const t=(item.b2b_price_tiers||[]).filter(x=>Number(x.min_qty)<=qty).sort((a,b)=>b.min_qty-a.min_qty)[0];return t?Number(t.unit_price):null;}
function renderSellers(){
  const q=$('seller-filter').value.toLowerCase(), box=$('seller-list');box.replaceChildren();
  for(const s of sellers.filter(s=>(s.name+' '+s.town).toLowerCase().includes(q))){
    const row=el('div',null);row.className='dogo-card';
    const title=el('strong',s.name);const sub=el('p',(s.town||'Kenya')+(s.min_order_value>0?' · minimum order '+D.kes(s.min_order_value):'')+(s.delivery_fee>0?' · delivery '+D.kes(s.delivery_fee):''));
    const btn=el('button','View catalogue');btn.className='dogo-btn dogo-btn--outline dogo-btn--sm';btn.type='button';btn.onclick=()=>openSeller(s);
    row.append(title,sub,btn);box.append(row);
  }
  if(!box.children.length)box.append(el('p','No approved suppliers match yet.'));
}
async function openSeller(s){
  seller=s;cart=new Map();requestId=null;status('Loading catalogue…');
  try{
    items=checked(await sb.from('b2b_items').select('id,product_id,name,unit,pack_size,moq,available_qty,b2b_price_tiers(min_qty,unit_price)').eq('seller_id',s.id).eq('active',true).order('name').limit(300));
    const credit=checked(await sb.from('b2b_credit_terms').select('credit_limit,terms_days,enabled').eq('seller_id',s.id).eq('buyer_business_id',ctx.businessId).maybeSingle());
    hasCredit=!!(credit&&credit.enabled);$('credit-opt').disabled=!hasCredit;
    $('credit-opt').textContent=hasCredit?'On credit (limit '+D.kes(credit.credit_limit)+', '+credit.terms_days+' days)':'On credit (not granted by this supplier)';
    $('terms').value='prepaid';
    $('cat-title').textContent=s.name;$('cat-note').textContent='Prices below are estimates. The supplier price for your quantity is confirmed when you place the order.';
    $('catalogue').hidden=false;renderItems();status('');$('catalogue').scrollIntoView();
  }catch(e){status('Could not load this catalogue.');}
}
function renderItems(){
  const body=$('item-rows');body.replaceChildren();
  for(const it of items){
    const tiers=(it.b2b_price_tiers||[]).slice().sort((a,b)=>a.min_qty-b.min_qty).map(t=>t.min_qty+'+: '+D.kes(t.unit_price)).join(' · ');
    const input=el('input',null);input.type='number';input.min='0';input.step='any';input.className='dogo-input';input.setAttribute('aria-label','Quantity of '+it.name);
    input.oninput=()=>{requestId=null;const q=Number(input.value);if(q>0)cart.set(it.id,q);else cart.delete(it.id);updateTotal();};
    const tr=el('tr',null),first=el('td',it.name);first.append(el('small',' '+it.unit+(it.pack_size?' / '+it.pack_size:'')));
    const qtyCell=el('td',null);qtyCell.append(input);
    tr.append(first,el('td',String(it.moq)),el('td',tiers||'No price'),el('td',it.product_id?'Checked against POS stock':it.available_qty==null?'Made to order':String(it.available_qty)),qtyCell);body.append(tr);
  }
  updateTotal();
}
function updateTotal(){
  let sub=0,bad=false;
  for(const [id,q] of cart){const it=items.find(x=>x.id===id),p=priceFor(it,q);if(p==null||q<Number(it.moq)||(it.available_qty!==null&&q>Number(it.available_qty)))bad=true;else sub+=q*p;}
  const fee=Number(seller?.delivery_fee||0);if(cart.size&&sub<Number(seller?.min_order_value||0))bad=true;
  $('cart-total').textContent=cart.size?('Estimated total: '+D.kes(sub+fee)+(fee?' (includes delivery '+D.kes(fee)+')':'')+(bad?' — check minimum quantities':'')):'Enter quantities to build your order.';
  $('place').disabled=!cart.size||bad||$('addr').value.trim().length<3;
}
$('addr').oninput=()=>{requestId=null;updateTotal();};$('note').oninput=()=>{requestId=null;};$('terms').onchange=()=>{requestId=null;};$('seller-filter').oninput=renderSellers;
$('place').onclick=async()=>{
  $('place').disabled=true;
  try{
    const lines=[...cart].map(([item_id,qty])=>({item_id,qty})).sort((a,b)=>a.item_id.localeCompare(b.item_id));requestId??=crypto.randomUUID();
    checked(await sb.rpc('b2b_place_order',{p_seller:seller.id,p_items:lines,p_terms:$('terms').value,p_address:$('addr').value.trim(),p_note:$('note').value.trim(),p_request_id:requestId}));
    location.href='b2b-orders.html';
  }catch(e){status(e.message||'Could not place the order.');updateTotal();}
};
(async()=>{
  try{
    ctx=await D.boot('b2b',{});if(!ctx)return;
    if(ctx.offline){status('Connect to the internet to order wholesale.');return;}
    if(!ctx.businessId){status('Wholesale ordering needs a Dogo business account.');return;}
    $('bizcode').textContent=ctx.businessId;
    sellers=checked(await sb.from('b2b_sellers').select('id,name,town,about,min_order_value,delivery_fee,kind,business_id').eq('status','approved').order('name').limit(200));
    sellers=sellers.filter(s=>s.business_id!==ctx.businessId);
    renderSellers();status(sellers.length?'':'No suppliers are approved yet.');
  }catch(e){status('Wholesale market is not available. Confirm database setup and sign-in.');}
})();
})();
