(function(){
'use strict';
const $=id=>document.getElementById(id),D=window.DogoData,el=(tag,text)=>{const e=document.createElement(tag);if(text!==null)e.textContent=text;return e;},money=v=>v===null||v===undefined?'Quotation required':D.kes(v);
let page=0;
const status=v=>$('orders-status').textContent=v;
const names={received:'New order',awaiting_payment:'Awaiting customer payment',payment_pending:'Awaiting payment provider verification',payment_review:'Payment requires reconciliation',payment_failed:'Payment failed',paid:'Payment confirmed',preparing:'Preparing',ready_for_pickup:'Ready for pickup',out_for_delivery:'Out for delivery',completed:'Completed',declined:'Declined',test_paid:'Sandbox test — no real payment',payment_reversed:'Payment reversed'};
async function call(path,data){
 const {data:{session}}=await D.sb.auth.getSession();if(!session?.access_token)throw Error('Sign in again.');
 const r=await fetch((D.paymentApiBase||'')+'/api/marketplace/merchant/'+path,{...(typeof AbortSignal!=='undefined'&&AbortSignal.timeout?{signal:AbortSignal.timeout(15000)}:{}),method:data?'POST':'GET',headers:{Authorization:'Bearer '+session.access_token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{}),cache:'no-store'});
 const d=await r.json();if(!r.ok||!d.success)throw Error(d.error||'Request failed');return d;
}
function button(text,action,primary=false){const b=el('button',text);b.className='dogo-btn dogo-btn--sm '+(primary?'dogo-btn--primary':'dogo-btn--outline');b.onclick=async()=>{b.disabled=true;try{await action();}catch(e){status(e.message||'Update failed.');}finally{b.disabled=false;}};return b;}
function field(name,type,value){const label=el('label',name+' '),input=el('input',null);input.type=type;label.className='dogo-field';input.className='dogo-input';input.value=value;input.min='0';input.max='250000';input.step='.01';input.required=true;label.append(input);return {label,input};}
function card(o){
 const c=el('article',null);c.className='dogo-card';c.append(el('h3',o.customer_name+' · '+(names[o.status]||o.status)),el('p','Reference: '+o.id),el('p','Phone: '+o.phone+' · '+o.fulfillment),el('p',o.address||'Pickup at store'));if(o.stock_state==='short')c.append(el('p','Stock shortfall: this paid order could not be taken from stock. Restock or arrange a refund.'));
 const actions=el('div',null);actions.className='dogo-btn-row';const fields=new Map();for(const i of o.items){c.append(el('p',i.quantity+' × '+i.name+' — '+money(i.unit_price)));if(o.status==='received'&&i.unit_price===null){const f=field('Quote per unit — '+i.name,'number','');fields.set(i.product_id,f.input);c.append(f.label);}}
 c.append(el('p','Subtotal: '+money(o.subtotal)+' · Delivery: '+money(o.delivery_fee)+(Number(o.voucher_discount)>0?' · Voucher −'+money(o.voucher_discount):'')+' · Total: '+money(o.total)));if(o.receipt)c.append(el('p','Verified receipt: '+o.receipt));
 if(o.status==='received'){
 const fee=field('Delivery fee','number','0');if(o.fulfillment==='delivery')c.append(fee.label);
 actions.append(button('Confirm quote and availability',async()=>{const quotes={};for(const [k,input] of fields){if(!input.checkValidity())throw Error('Enter all item prices.');quotes[k]=Number(input.value);}if(!fee.input.checkValidity())throw Error('Enter a valid delivery fee.');if(!confirm('Confirm stock is available and send this quote to the customer?'))return;await call('confirm',{id:o.id,delivery_fee:Number(fee.input.value),quotes});await load();},true));
 }
 const steps={received:['declined','Decline order'],awaiting_payment:['declined','Decline before payment'],paid:['preparing','Start preparing'],preparing:o.fulfillment==='pickup'?['ready_for_pickup','Ready for pickup']:['out_for_delivery','Dispatch order'],ready_for_pickup:['completed','Complete pickup'],out_for_delivery:['completed','Confirm delivery']};
 if(steps[o.status]){const [next,label]=steps[o.status];actions.append(button(label,async()=>{if(!confirm(label+'?'))return;await call('advance',{id:o.id,status:next});await load();},next!=='declined'));}
 if(actions.childElementCount)c.append(actions);
 return c;
}
async function loadIssues(){
 try{const d=await call('issues'),box=$('issue-cards');box.replaceChildren();$('issue-section').hidden=!d.issues.length;
  for(const i of d.issues){const c=el('article',null);c.className='dogo-card';c.append(el('h3',i.kind+' · '+i.status),el('p','Order: '+i.order_id),el('p',i.message));if(i.response)c.append(el('p','Your response: '+i.response));
   if(['open','accepted'].includes(i.status)){const input=el('textarea',null);input.className='dogo-textarea';input.maxLength=1000;input.setAttribute('aria-label','Response to customer');const row=el('div',null);row.className='dogo-btn-row';for(const [next,label] of [['accepted','Accept'],['rejected','Reject'],['resolved','Mark resolved']])row.append(button(label,async()=>{await call('issues',{id:i.id,status:next,response:input.value});await loadIssues();}));c.append(input,row);}
   box.append(c);}
 }catch(e){$('issue-section').hidden=false;$('issue-cards').replaceChildren(el('p',e.message||'Customer requests could not be loaded. Use Reload to retry.'));}
}
async function loadRegisterDeliveries(){
  const statusEl=$('register-delivery-status'),box=$('register-delivery-cards');
  statusEl.textContent='Loading register deliveries…';
  try{
    const r=await D.sb.rpc('register_list_deliveries');
    if(r.error)throw Error(r.error.code==='PGRST202'?'The register delivery migration is missing or the schema cache is stale. Ask the deployment owner to verify register recovery before reloading the schema.':r.error.message);
    box.replaceChildren(...(r.data||[]).map(o=>{
      const c=el('section',null);c.className='dogo-card';
      c.append(el('h3',o.receipt_no+' · '+money(o.total)),el('p',o.delivery?.address||''),el('p',o.delivery?.phone||''),el('p',o.status.replaceAll('_',' ')));
      if(o.status!=='completed'){
        const next=o.status==='preparing'?'out_for_delivery':'completed',b=el('button',next==='completed'?'Confirm delivery':'Dispatch delivery');
        b.type='button';b.className='dogo-btn dogo-btn--outline';
        b.onclick=async()=>{b.disabled=true;try{const result=await D.sb.rpc('register_update_delivery',{p_sale:o.id,p_status:next});if(result.error)throw Error(result.error.message);await loadRegisterDeliveries();}catch(e){statusEl.textContent=e.message;b.disabled=false;}};
        c.append(b);
      }
      return c;
    }));
    statusEl.textContent=(r.data||[]).length?'Register deliveries updated.':'No register deliveries.';
  }catch(e){box.replaceChildren();statusEl.textContent='Register deliveries unavailable: '+e.message;}
}
$('reload-register-deliveries').onclick=loadRegisterDeliveries;
async function load(){loadIssues();status('Loading orders…');try{const d=await call('orders?page='+page);$('order-cards').replaceChildren(...d.orders.map(card));$('prev-orders').disabled=page===0;$('next-orders').disabled=!d.more;
 const paid=d.orders.filter(o=>o.receipt&&['paid','preparing','ready_for_pickup','out_for_delivery','completed'].includes(o.status));$('collection-summary').textContent='This page: '+d.orders.length+' orders · '+paid.length+' verified payments · '+money(paid.reduce((n,o)=>n+Number(o.total),0))+' collected.';status(d.orders.length?'Orders updated.':'No orders on this page.');}
 catch(e){$('order-cards').replaceChildren();status(e.message||'Could not load orders.');}}
$('prev-orders').onclick=()=>{page=Math.max(0,page-1);load();};$('next-orders').onclick=()=>{page++;load();};$('reload-orders').onclick=load;
(async()=>{const ctx=await D.boot('marketplace',{adminOnly:true});if(!ctx)return;if(ctx.offline){status('Connect to the internet.');return;}await Promise.all([load(),loadRegisterDeliveries()]);})().catch(()=>status('Unable to open orders.'));
})();
