(async function(){
'use strict';
const buyer=await window.marketIdentity;
if(!buyer.id){location.replace('my-dogo.html?next=orders');return;}
const trackingKey='dogo_marketplace_tracking:'+buyer.id;
const $=id=>document.getElementById(id), el=(t,v,c)=>{const e=document.createElement(t);e.textContent=v;if(c)e.className=c;return e;};
const valid=t=>/^[a-f0-9]{64}$/.test(t),money=v=>v===null||v===undefined?'Awaiting quotation':'KES '+Number(v).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
const names={received:'Order received',awaiting_payment:'Merchant confirmed — awaiting payment',payment_pending:'Awaiting payment provider confirmation',payment_review:'Payment under review',payment_failed:'Payment not confirmed — contact merchant',paid:'Payment confirmed',preparing:'Preparing order',ready_for_pickup:'Ready for pickup',out_for_delivery:'Out for delivery',completed:'Completed',declined:'Order declined',test_paid:'Sandbox payment confirmed — not a real payment',payment_reversed:'Payment reversed — contact merchant'};
let timer=null,current=null,generation=0,paymentUrl=null,loadedCode='',paying=false;
const dateLabel=v=>{const d=new Date(v);return v&&Number.isFinite(d.getTime())?d.toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'}):'';};
function resetDetails(){current=null;loadedCode='';paymentUrl=null;$('order-details').hidden=true;$('pay-order').hidden=true;$('copy-code').disabled=true;}
async function call(path,token){const r=await fetch((buyer.apiBase||'')+'/api/marketplace/'+path,{method:'POST',headers:await buyer.headers(),body:JSON.stringify({token}),cache:'no-store'});const d=await r.json();if(!r.ok||!d.success)throw Error(d.error||'Request failed');return d;}
function status(s){$('track-status').textContent=s;}
function validURL(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['pay.pesapal.com','cybqa.pesapal.com','checkout.paystack.com'].includes(u.hostname);}catch{return false;}}
function render(o,url=null,code=loadedCode){
 paymentUrl=validURL(url)?url:null;loadedCode=code;
 current=o;$('order-details').hidden=false;try{reviewForm(o);}catch{}$('order-store').textContent=o.store_name;$('order-ref').textContent='Order reference: '+o.id;$('order-note').textContent=names[o.status]||o.status;
 $('order-updated').textContent=dateLabel(o.updated_at)?'Last updated '+dateLabel(o.updated_at):'';
 const progress=['received','awaiting_payment','paid','preparing',o.fulfillment==='delivery'?'out_for_delivery':'ready_for_pickup','completed'];
 const events=Array.isArray(o.events)?o.events:[],seen=new Map();for(const event of events){if(event&&names[event.status])seen.set(event.status,event.at);}
 const p=$('order-progress');p.replaceChildren();
 // Only actual server-recorded events are marked complete. A sandbox or failed
 // payment never turns the live payment step into a completed milestone.
 for(const step of progress){
  const active=o.status===step,reached=seen.has(step)&&!active;
  const line=el('li','',active?'current':reached?'reached':'upcoming');if(active)line.setAttribute('aria-current','step');
  line.append(el('strong',names[step]),el('small',active?(dateLabel(seen.get(step))||'Current status'):reached?(dateLabel(seen.get(step))||'Recorded'):'Not reached yet'));p.append(line);
 }
 if(!progress.includes(o.status)){const line=el('li','', 'current exception');line.setAttribute('aria-current','step');line.append(el('strong',names[o.status]||o.status),el('small',dateLabel(seen.get(o.status))||'Current status'));p.append(line);}
 const history=$('order-history');history.replaceChildren();$('history-section').hidden=events.length===0;for(const event of [...events].reverse()){if(!event||!names[event.status])continue;const entry=el('li','');entry.append(el('strong',names[event.status]),el('small',dateLabel(event.at)));history.append(entry);}
 const list=$('order-items');list.replaceChildren();for(const item of o.items){const row=el('div','','order-line');row.append(el('span',item.quantity+' × '+item.name),el('span',item.unit_price===null?'Price on request':money(Number(item.unit_price)*item.quantity)));list.append(row);}
 $('order-subtotal').textContent='Items subtotal: '+money(o.subtotal);
 $('order-delivery').textContent='Delivery / pickup fee: '+(o.delivery_fee===null?'To be confirmed':money(o.delivery_fee));
 $('order-total').textContent=(Number(o.voucher_discount)>0?'Voucher −'+money(o.voucher_discount)+' · ':'')+'Total: '+money(o.total);
 $('order-fulfillment').textContent='Fulfilment: '+(o.fulfillment==='delivery'?'Delivery to agreed address':'Collect from the merchant');
 $('order-receipt').textContent=o.receipt?(o.status==='test_paid'?'Sandbox reference: ':'Payment reference: ')+o.receipt:'';
 $('pay-order').hidden=o.status!=='awaiting_payment'&&!paymentUrl;$('pay-order').textContent=paymentUrl?'Continue secure payment':'Pay securely with Paystack';$('pay-order').disabled=paying;$('copy-code').disabled=false;
}
async function refresh(){
 if(paying)return;
 const code=$('track-code').value.trim();if(!valid(code)){++generation;clearTimeout(timer);resetDetails();status('Enter the full tracking code.');return;}
 const number=++generation;clearTimeout(timer);if(code!==loadedCode)resetDetails();$('refresh-order').disabled=true;$('pay-order').disabled=true;
 try{const result=await call('track',code);if(number!==generation||$('track-code').value.trim()!==code)return;try{localStorage.setItem(trackingKey,code);}catch{}render(result.order,result.payment_url,code);status('Order status updated.');}
 catch(e){if(number!==generation)return;resetDetails();status(e.message||'Unable to refresh.');}
 finally{if(number===generation){$('refresh-order').disabled=false;if(loadedCode===code)timer=setTimeout(refresh,30000);}}
}
$('track-code').oninput=()=>{if(paying)return;issueOrder=null;$('issue-section').hidden=true;++generation;clearTimeout(timer);resetDetails();$('refresh-order').disabled=false;status('Press Track to load this order.');};
$('track-form').onsubmit=e=>{e.preventDefault();refresh();};$('refresh-order').onclick=refresh;
$('pay-order').onclick=async()=>{
 // A manually edited code cannot reuse another order's quote or payment URL.
 if(paying||!current||!valid(loadedCode)||$('track-code').value.trim()!==loadedCode)return;
 if(paymentUrl){location.assign(paymentUrl);return;}
 if(current.status!=='awaiting_payment'||!confirm('Pay '+money(current.total)+' through Paystack?'))return;
 const code=loadedCode;paying=true;$('pay-order').disabled=true;$('track-code').disabled=true;$('forget-code').disabled=true;$('refresh-order').disabled=true;clearTimeout(timer);
 try{const d=await call('pay',code);render(d.order,d.payment_url,code);status(d.message||'Continue to payment.');if(paymentUrl){location.assign(paymentUrl);return;}}
 catch(e){status(e.message||'Payment status uncertain. Do not repeat until you refresh.');}
 finally{paying=false;$('track-code').disabled=false;$('forget-code').disabled=false;$('refresh-order').disabled=false;if(!paymentUrl){$('pay-order').disabled=true;await refresh();}}
};
$('copy-code').onclick=async()=>{try{await navigator.clipboard.writeText($('track-code').value);status('Tracking code copied. Keep it private.');}catch{status('Select and copy the code manually.');}};
$('forget-code').onclick=()=>{if(!confirm('Remove the saved code from this device? Copy it first if you still need access.'))return;++generation;clearTimeout(timer);try{localStorage.removeItem(trackingKey);sessionStorage.removeItem(trackingKey);}catch{}$('track-code').value='';resetDetails();status('Saved tracking code removed.');};
let issueOrder=null;
async function api(path,body){const r=await fetch((buyer.apiBase||'')+'/api/marketplace/'+path,{method:body?'POST':'GET',headers:await buyer.headers(),body:body?JSON.stringify(body):undefined,cache:'no-store'});const d=await r.json();if(!r.ok||!d.success)throw Error(d.error||'Request failed');return d;}
async function loadIssues(){
 try{const d=await api('issues/mine'),list=$('issue-list');list.replaceChildren();
  for(const i of d.issues.filter(x=>x.order_id===issueOrder)){const li=el('li',i.kind+' · '+i.status+' · '+i.message+(i.response?' · Merchant: '+i.response:''));
   if(['open','accepted','rejected'].includes(i.status)){const b=el('button','Escalate to Dogo','dogo-btn dogo-btn--outline dogo-btn--sm');b.type='button';b.onclick=async()=>{try{await api('issues/escalate',{id:i.id});await loadIssues();}catch(e){status(e.message);}};li.append(b);}
   list.append(li);}
 }catch{}
}
function showIssues(id){issueOrder=id;$('issue-section').hidden=false;loadIssues();}
$('issue-form').onsubmit=async e=>{e.preventDefault();if(!issueOrder)return;try{await api('issues',{order_id:issueOrder,kind:$('issue-kind').value,message:$('issue-message').value});$('issue-message').value='';status('Request sent to the merchant.');await loadIssues();}catch(x){status(x.message);}};
async function loadMine(page=0){
 try{
  const r=await fetch((buyer.apiBase||'')+'/api/marketplace/orders/mine?page='+page,{headers:await buyer.headers(),cache:'no-store'});const d=await r.json();if(!r.ok||!d.success)throw Error();
  const list=$('my-orders');if(!page)list.replaceChildren();$('mine-section').hidden=!d.orders.length&&!page;
  let tokens={};try{tokens=JSON.parse(localStorage.getItem(trackingKey+':orders')||'{}');}catch{}
  for(const o of d.orders){
   const row=el('li',''),open=el('button',o.store_name+' · '+money(o.total)+' · '+(names[o.status]||o.status)+' · '+dateLabel(o.created_at),'dogo-btn dogo-btn--outline dogo-btn--block');open.type='button';
   open.onclick=()=>{++generation;clearTimeout(timer);showIssues(o.id);const code=tokens[o.id];if(code&&valid(code)){$('track-code').value=code;refresh();return;}$('track-code').value='';render(o,null,'');$('pay-order').hidden=true;$('copy-code').disabled=true;status(o.status==='awaiting_payment'?'Use the tracking code from the original device to pay.':'Order linked to this Dogo ID.');};
   row.append(open);list.append(row);
  }
  $('more-orders').hidden=!d.more;$('more-orders').onclick=()=>loadMine(page+1);
 }catch{if(!$('track-code').value) status('Order history unavailable. Retry when connected or enter your tracking code.');}
}
loadMine();
try{$('track-code').value=localStorage.getItem(trackingKey)||sessionStorage.getItem(trackingKey)||'';}catch{}
if(valid($('track-code').value))refresh();
// Buyers can rate the items of a completed order.
function reviewForm(o){
 document.querySelector?.('#review-box')?.remove?.();
 if(!o.id||o.status!=='completed'||!Array.isArray(o.items))return;
 const box=document.createElement('section');box.id='review-box';box.append(Object.assign(document.createElement('h3'),{textContent:'Rate your items'}));
 for(const item of o.items){
  const row=document.createElement('form'),stars=document.createElement('select'),text=document.createElement('input'),send=document.createElement('button');
  [5,4,3,2,1].forEach(n=>stars.add(new Option('★'.repeat(n),n)));text.maxLength=500;text.placeholder='Comment (optional)';
  text.className=stars.className='dogo-input';send.className='dogo-btn dogo-btn--outline';send.textContent='Send review';
  row.append(Object.assign(document.createElement('p'),{textContent:item.name}),stars,text,send);
  row.onsubmit=async e=>{e.preventDefault();send.disabled=true;
   try{const r=await fetch((buyer.apiBase||'')+'/api/marketplace/reviews',{method:'POST',headers:await buyer.headers(),body:JSON.stringify({order_id:o.id,product_id:item.product_id,rating:Number(stars.value),comment:text.value})});if(!r.ok)throw Error();send.textContent='Thank you';}
   catch{send.disabled=false;send.textContent='Failed, try again';}};
  box.append(row);
 }
 document.getElementById('order-details').append(box);
}

})();
