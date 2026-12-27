(function(){
'use strict';
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;return a;};
const checked=r=>{if(r.error)throw r.error;return r.data;};
const status=s=>{$('ord-status').textContent=s;};
const SEL='*,b2b_sellers(name),b2b_order_items(*),b2b_order_events(*),b2b_payments(*)';
let ctx,products=[],itemMap=new Map();
const btn=(label,fn,primary)=>{const b=el('button',label);b.type='button';b.className='dogo-btn dogo-btn--'+(primary?'primary':'outline')+' dogo-btn--sm';b.onclick=async()=>{b.disabled=true;try{await fn();await load();}catch(e){status(e.message||'That did not work.');b.disabled=false;}};return b;};
const rpc=async(name,args)=>checked(await sb.rpc(name,args));
async function gateway(path,body){const {data:{session}}=await sb.auth.getSession();const r=await fetch('/api/b2b/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify(body)});const d=await r.json();if(d.error)throw Error(d.error);return d;}
function openPayment(d){if(!d.payment_url)return;const u=new URL(d.payment_url);if(u.protocol!=='https:'||u.username||u.password||u.port||!['pay.pesapal.com','cybqa.pesapal.com','checkout.paystack.com'].includes(u.hostname))throw Error('Invalid payment link');if(d.sandbox&&!confirm('Sandbox payment only; no real balance will change. Continue?'))return;location.href=u.href;}

function card(o,role){
  const c=el('div',null);c.className='dogo-card';
  const other=role==='buy'?(o.b2b_sellers?.name||'Supplier'):(o.buyer_name||'Buyer');
  c.append(el('strong',o.ref_no+' · '+other),el('p',o.status.toUpperCase()+' · '+D.kes(o.total)+' · paid '+D.kes(o.paid_amount)+' ('+o.payment_status+') · '+(o.payment_terms==='credit'?'credit, due '+(o.due_date||'—'):'prepaid')));
  const lines=el('ul',null);o.b2b_order_items.forEach(i=>lines.append(el('li',i.qty+' × '+i.name+' @ '+D.kes(i.unit_price))));
  c.append(lines,el('p','Deliver to: '+o.delivery_address+(o.expected_date?' · expected '+o.expected_date:'')));
  const tl=el('ol',null);o.b2b_order_events.slice().sort((a,b)=>a.id-b.id).forEach(e=>tl.append(el('li',new Date(e.created_at).toLocaleString()+' — '+e.status+(e.note?': '+e.note:''))));
  c.append(tl);
  const row=el('div',null);row.className='dogo-btn-row';
  if(role==='sell'){
    const next={placed:[['Accept','accepted'],['Reject','rejected']],accepted:[['Mark packed','packed']],packed:[['Dispatch','dispatched']],dispatched:[['Mark delivered','delivered']]}[o.status]||[];
    for(const [label,st] of next){row.append(btn(label,async()=>{
      let when=null;if(st==='dispatched'){when=prompt('Expected delivery date (YYYY-MM-DD), or leave blank','')||null;}
      await rpc('b2b_update_order',{p_order:o.id,p_status:st,p_note:'',p_expected:when});},st==='accepted'));}
    for(const p of o.b2b_payments.filter(p=>!p.confirmed&&!p.rejected_at))row.append(btn('Confirm payment of '+D.kes(p.amount)+(p.reference?' ('+p.reference+')':''),()=>{const evidence=prompt('Confirm independently against the receiving account; record evidence (not credentials)');if(!evidence||evidence.length<8)throw Error('Evidence required');return rpc('b2b_confirm_payment',{p_payment:p.id,p_evidence:evidence});},true));
    for(const p of o.b2b_payments.filter(p=>!p.confirmed&&!p.rejected_at))row.append(btn('Reject payment',()=>{const reason=prompt('Why is this payment unverified?');if(!reason||reason.length<8)throw Error('Reason required');return rpc('b2b_reject_payment',{p_payment:p.id,p_reason:reason});}));
  }else{
    if(['placed','accepted'].includes(o.status)&&Number(o.paid_amount)===0&&!o.b2b_payments.some(p=>!p.confirmed&&!p.rejected_at))row.append(btn('Cancel order',async()=>{if(!confirm('Cancel this order?'))throw new Error('Not cancelled.');await rpc('b2b_update_order',{p_order:o.id,p_status:'cancelled',p_note:'',p_expected:null});}));
    const balance=Number(o.total)-Number(o.paid_amount);
    if(['accepted','packed','dispatched','delivered'].includes(o.status)&&balance>=1)row.append(btn('Pay securely (if enabled)',async()=>{const phone=prompt('M-Pesa phone number (no PIN)');if(!phone)throw Error('Payment cancelled');openPayment(await gateway('pay',{order_id:o.id,phone}));},true));
    row.append(btn('Check online payment',async()=>{const d=await gateway('status',{order_id:o.id});if(d.payment_url&&confirm('Resume the existing provider payment?'))openPayment(d);else alert('Payment: '+d.status+(d.sandbox?' (sandbox, not real money)':''));}));
    const pending=o.b2b_payments.filter(p=>!p.confirmed&&!p.rejected_at).reduce((a,p)=>a+Number(p.amount),0);
    if(!['rejected','cancelled'].includes(o.status)&&balance-pending>0){
      const amt=el('input',null),ref=el('input',null),m=el('select',null);amt.type='number';amt.min='1';amt.max=String(balance-pending);amt.step='0.01';amt.placeholder='Amount';ref.placeholder='M-Pesa code / reference';
      amt.className=ref.className=m.className='dogo-input';['M-Pesa','Bank','Cash','Other'].forEach(x=>m.append(el('option',x)));
      row.append(amt,m,ref,btn('Report payment',()=>rpc('b2b_record_payment',{p_order:o.id,p_amount:Number(amt.value),p_method:m.value,p_reference:ref.value.trim()})));
    }
    if(['dispatched','delivered'].includes(o.status)&&!o.received_at){
      const picks=[];
      let receiptId=crypto.randomUUID();for(const i of o.b2b_order_items.filter(i=>Number(i.received_qty)<Number(i.qty))){
        const sel=el('select',null);sel.className='dogo-input';sel.setAttribute('aria-label','Product for '+i.name);sel.append(el('option','Choose your product for '+i.name));sel.firstChild.value='';
        products.forEach(p=>{const op=el('option',p.name);op.value=p.id;sel.append(op);});
        sel.value=itemMap.get(i.item_id)||(products.find(p=>p.name.toLowerCase()===i.name.toLowerCase())||{}).id||'';
        const qty=el('input',null),factor=el('input',null),lot=el('input',null),expiry=el('input',null),serials=el('textarea',null);
        qty.type=factor.type='number';qty.min='0';qty.step='0.001';qty.max=String(Number(i.qty)-Number(i.received_qty));qty.value=qty.max;
        factor.min='0.001';factor.step='0.001';factor.value='1';lot.placeholder='Lot (if tracked)';expiry.type='date';serials.placeholder='Serials, one per line (if tracked)';
        [qty,factor,lot,expiry,serials].forEach(x=>{x.className='dogo-input';x.oninput=()=>{receiptId=crypto.randomUUID();};});sel.onchange=()=>{receiptId=crypto.randomUUID();};
        qty.setAttribute('aria-label','Received quantity of '+i.name);factor.setAttribute('aria-label','Buyer units per wholesale unit');
        picks.push([i.item_id,sel,qty,factor,lot,expiry,serials]);row.append(sel,qty,factor,lot,expiry,serials);
      }
      row.append(btn('Receive into stock',()=>rpc('b2b_receive_order',{p_order:o.id,p_receipt_id:receiptId,p_map:picks.filter(x=>Number(x[2].value)>0).map(([item_id,s,q,f,l,e,sn])=>({item_id,product_id:s.value||null,qty:Number(q.value),units_per_order_unit:Number(f.value),lot_no:l.value||null,expiry:e.value||null,serials:sn.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}))}),true));
    }
    if(o.buyer_po_id)row.append(el('small',o.received_at?'Fully received; purchase order recorded.':'Partial receipt recorded; remaining quantities can be received.'));
  }
  row.append(btn('Report issue',()=>{const reason=prompt('Describe the missing, damaged or incorrect goods / payment issue.');if(!reason||reason.length<10)throw Error('Describe the issue');return rpc('b2b_open_dispute',{p_order:o.id,p_reason:reason});}));
  c.append(row);return c;
}
async function load(){
  const buy=$('buy-list'),sell=$('sell-list');buy.replaceChildren();sell.replaceChildren();
  if(ctx.businessId){
    const rows=checked(await sb.from('b2b_orders').select(SEL).eq('buyer_business_id',ctx.businessId).order('created_at',{ascending:false}).limit(50));
    rows.forEach(o=>buy.append(card(o,'buy')));if(!rows.length)buy.append(el('p','You have not placed any wholesale orders.'));
  }else buy.append(el('p','Buying needs a Dogo business account.'));
  const mem=checked(await sb.from('b2b_seller_members').select('seller_id'));
  const shop=ctx.businessId?checked(await sb.from('b2b_sellers').select('id').eq('business_id',ctx.businessId)):[];
  const ids=[...new Set([...mem.map(x=>x.seller_id),...shop.map(x=>x.id)])];
  $('sell-card').hidden=!ids.length;
  if(ids.length){
    const rows=checked(await sb.from('b2b_orders').select(SEL).in('seller_id',ids).order('created_at',{ascending:false}).limit(50));
    rows.forEach(o=>sell.append(card(o,'sell')));if(!rows.length)sell.append(el('p','No orders from buyers yet.'));
  }
}
(async()=>{
  try{
    const {data:{session}}=await sb.auth.getSession();
    if(!session){location.href='b2b-sell.html';return;}
    const prof=await sb.from('profiles').select('business_id').eq('id',session.user.id).maybeSingle();
    if(prof.data&&prof.data.business_id){ctx=await D.boot('b2b',{});if(!ctx)return;if(ctx.offline){status('Connect to the internet to manage B2B orders.');return;}
      products=checked(await sb.from('products').select('id,name').eq('business_id',ctx.businessId).eq('archived',false).order('name').limit(1000));
      itemMap=new Map(checked(await sb.from('b2b_buyer_item_map').select('item_id,product_id').eq('buyer_business_id',ctx.businessId)).map(x=>[x.item_id,x.product_id]));
    }else ctx={businessId:null};
    await load();status('');
  }catch(e){status('B2B orders are not available. Confirm database setup and sign-in.');}
})();
})();
