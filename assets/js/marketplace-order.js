(function(){
'use strict';
const $=id=>document.getElementById(id), el=(t,v,c)=>{const e=document.createElement(t);e.textContent=v;if(c)e.className=c;return e;};
const valid=t=>/^[a-f0-9]{64}$/.test(t),money=v=>v===null||v===undefined?'Awaiting quotation':'KES '+Number(v).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
const names={received:'Order received',awaiting_payment:'Merchant confirmed — awaiting payment',payment_pending:'Awaiting Pesapal confirmation',payment_review:'Payment under review',payment_failed:'Payment not confirmed — contact merchant',paid:'Payment confirmed',preparing:'Preparing order',ready_for_pickup:'Ready for pickup',out_for_delivery:'Out for delivery',completed:'Completed',declined:'Order declined',test_paid:'Sandbox payment confirmed — not a real payment',payment_reversed:'Payment reversed — contact merchant'};
let timer=null,current=null,generation=0,paymentUrl=null;
async function call(path,token){const r=await fetch('/api/marketplace/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store'});const d=await r.json();if(!r.ok||!d.success)throw Error(d.error||'Request failed');return d;}
function status(s){$('track-status').textContent=s;}
function validURL(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['pay.pesapal.com','cybqa.pesapal.com'].includes(u.hostname);}catch{return false;}}
function render(o,url=null){
 paymentUrl=validURL(url)?url:null;
 current=o;$('order-details').hidden=false;$('order-store').textContent=o.store_name;$('order-ref').textContent='Order reference: '+o.id;$('order-note').textContent=names[o.status]||o.status;
 const progress=['received','awaiting_payment','paid','preparing',o.fulfillment==='delivery'?'out_for_delivery':'ready_for_pickup','completed'];
 const p=$('order-progress');p.replaceChildren();for(const step of progress)p.append(el('li',names[step],o.status===step?'current':''));if(o.events?.length){const history=el('ul','');for(const event of o.events)history.append(el('li',(names[event.status]||event.status)+' · '+new Date(event.at).toLocaleString('en-KE')));p.append(history);}
 const list=$('order-items');list.replaceChildren();for(const item of o.items){const row=el('div','','order-line');row.append(el('span',item.quantity+' × '+item.name),el('span',item.unit_price===null?'Price on request':money(Number(item.unit_price)*item.quantity)));list.append(row);}
 $('order-delivery').textContent=(o.fulfillment==='delivery'?'Delivery: ':'Pickup: ')+(o.delivery_fee===null?'To be confirmed':money(o.delivery_fee));$('order-total').textContent='Total: '+money(o.total);$('order-receipt').textContent=o.receipt?'Pesapal confirmation: '+o.receipt:'';
 $('pay-order').hidden=o.status!=='awaiting_payment'&&!paymentUrl;$('pay-order').textContent=paymentUrl?'Continue secure payment':'Pay securely with Pesapal';$('pay-order').disabled=false;
}
async function refresh(){const code=$('track-code').value.trim();if(!valid(code)){status('Enter the full tracking code.');return;}
 const number=++generation;clearTimeout(timer);$('copy-code').disabled=false;$('refresh-order').disabled=true;
 try{const result=await call('track',code);if(number!==generation)return;try{localStorage.setItem('dogo_marketplace_tracking',code);}catch{}render(result.order,result.payment_url);status('Order status updated.');}
 catch(e){if(number!==generation)return;$('order-details').hidden=true;status(e.message||'Unable to refresh.');}
 finally{if(number===generation){$('refresh-order').disabled=false;timer=setTimeout(refresh,30000);}}
}
$('track-form').onsubmit=e=>{e.preventDefault();refresh();};$('refresh-order').onclick=refresh;
$('pay-order').onclick=async()=>{if(paymentUrl){location.assign(paymentUrl);return;}if(!current||current.status!=='awaiting_payment'||!confirm('Pay '+money(current.total)+' through Pesapal?'))return;
 $('pay-order').disabled=true;clearTimeout(timer);try{const d=await call('pay',$('track-code').value.trim());render(d.order,d.payment_url);status(d.message||'Continue to payment.');if(paymentUrl){location.assign(paymentUrl);return;}}catch(e){status(e.message||'Payment status uncertain. Do not repeat until you refresh.');}finally{if(!paymentUrl)await refresh();}
};
$('copy-code').onclick=async()=>{try{await navigator.clipboard.writeText($('track-code').value);status('Tracking code copied. Keep it private.');}catch{status('Select and copy the code manually.');}};
$('forget-code').onclick=()=>{if(!confirm('Remove the saved code from this device? Copy it first if you still need access.'))return;++generation;clearTimeout(timer);try{localStorage.removeItem('dogo_marketplace_tracking');sessionStorage.removeItem('dogo_marketplace_tracking');}catch{}$('track-code').value='';$('order-details').hidden=true;$('copy-code').disabled=true;status('Saved tracking code removed.');};
try{$('track-code').value=localStorage.getItem('dogo_marketplace_tracking')||sessionStorage.getItem('dogo_marketplace_tracking')||'';}catch{}
if(valid($('track-code').value))refresh();
})();
