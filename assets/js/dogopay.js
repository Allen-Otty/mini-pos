/* Shared modern POS checkout. All monetary values and destinations come from the ledger. */
(function(root){
 const direct=['pochi','till','paybill'], managed=['paystack','pesapal'];
 const names={cash:'Cash',pochi:'Pochi la Biashara',till:'M-Pesa Till',paybill:'M-Pesa Paybill',paystack:'Paystack (sandbox)',pesapal:'Pesapal (sandbox)'};
 async function rpc(sb,fn,args){const r=await sb.rpc(fn,args);if(r.error)throw Error(r.error.message);return Array.isArray(r.data)?r.data[0]:r.data;}
 async function edge(sb,body){const r=await sb.functions.invoke('finance-managed-payment',{body});if(r.error||r.data?.error)throw Error(r.data?.error||'Provider operation unavailable. Recover the existing checkout.');return r.data;}
 async function methods(sb,ctx){
  if(!ctx.hasFeature('mpesaStk')||ctx.offline)return ['cash'];
  const [d,m]=await Promise.all([sb.from('finance_payment_destinations').select('method').eq('business_id',ctx.businessId).eq('enabled',true),edge(sb,{action:'capabilities'}).catch(()=>({methods:[]}))]);
  return ['cash',...(d.error?[]:(d.data||[]).map(r=>r.method).filter(v=>direct.includes(v))),...(m.methods||[]).filter(v=>managed.includes(v))];
 }
 function node(tag,text){const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;}
 function safeLink(value,method){
  const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||u.hostname!==(method==='paystack'?'checkout.paystack.com':'cybqa.pesapal.com'))throw Error('Unexpected hosted checkout');return u.href;
 }
 async function open({sb,ctx,method,items,amount,customer=null,shift=null,ticket=null,table=null,onSettled,existing=null}){
  // Server-side one-open-checkout index is the authoritative recovery lock.
  if(!navigator.onLine)throw Error('Connect to use DogoPay.');
  const key=root.DogoConnection.cacheKey('finance_checkout:'+ctx.businessId+':'+ctx.profile.id);
  const previous=await sb.from('finance_checkouts').select('*').eq('business_id',ctx.businessId).eq('initiated_by',ctx.profile.id).not('state','in','(settled,cancelled,sandbox_verified)').limit(1).maybeSingle();
  if(previous.error)throw Error('Cannot verify existing checkout');
  let c=existing||previous.data;
  if(c&&!existing&&!confirm('Recover existing checkout '+c.id+' ('+names[c.method]+', KES '+c.amount+'). This is the original order, not a new payment.'))return;
  if(c&&((c.ticket_id||null)!==(ticket||null)||(c.table_id||null)!==(table||null)))throw Error('An unresolved checkout belongs to another sale. Recover it in Settings > M-Pesa > Payment reconciliation.');
  if(!c){
   let pending;try{pending=JSON.parse(localStorage.getItem(key)||'null');}catch{}
   const signature=JSON.stringify({method,items,amount,customer,shift,ticket,table});
   const id=pending?.signature===signature?pending.id:crypto.randomUUID();
   localStorage.setItem(key,JSON.stringify({id,signature}));
   c=await rpc(sb,'create_finance_checkout',{p_id:id,p_method:method,p_items:items,p_customer:customer,p_shift:shift,p_ticket:ticket,p_expected:amount,p_table:table});
  }
  const dialog=node('dialog');dialog.style.cssText='width:min(480px,94vw);max-height:90vh;overflow:auto;padding:20px;border:1px solid #9ca3af;border-radius:12px;background:var(--dogo-surface,#fff);color:var(--dogo-ink,#111827)';
  const body=node('div');dialog.append(body);document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const close=()=>dialog.close();
  const refresh=async()=>{const r=await sb.from('finance_checkouts').select('*').eq('id',c.id).single();if(r.error)throw Error(r.error.message);c=r.data;render();};
  function render(){
   body.replaceChildren(node('h2',names[c.method]||c.method),node('p','KES '+Number(c.amount).toFixed(2)),node('p','Checkout: '+c.id),node('p','Status: '+c.state));
   const msg=node('p');body.append(msg);
   const buttons=[];
   function button(label,fn){const b=node('button',label);b.type='button';b.className='dogo-btn dogo-btn--outline';b.style.margin='6px 6px 6px 0';buttons.push(b);b.onclick=async()=>{buttons.forEach(x=>x.disabled=true);msg.textContent='';try{await fn();}catch(e){msg.textContent=e.message||'Operation unavailable';}finally{buttons.forEach(x=>x.disabled=false);}};body.append(b);}
   function field(label,type='text'){const l=node('label',label),input=node('input');input.type=type;input.className='dogo-input';l.append(input);body.append(l);return input;}
   if(direct.includes(c.method)){
    body.append(node('p','Pay directly to '+c.destination+(c.account_reference?' · Account '+c.account_reference:'')),node('p','Check the receiving merchant account. A customer SMS alone is not proof of payment.'));
    if(c.state==='pending'){const input=field('M-Pesa receipt code');input.maxLength=10;button('Record receipt for review',async()=>{c=await rpc(sb,'claim_finance_payment',{p_id:c.id,p_receipt:input.value});render();});}
    if(c.receipt)body.append(node('p','Receipt: '+c.receipt));
    if(['claimed','review'].includes(c.state)&&ctx.isAdmin){const a=field('Actual received KES','number');a.step='0.01';const e=field('Merchant statement / transaction evidence');button('Confirm independently checked payment',async()=>{if(!confirm('I checked the receiving account, receipt and amount using the merchant account, not the customer SMS.'))return;c=await rpc(sb,'review_finance_payment',{p_id:c.id,p_amount:Number(a.value),p_evidence:e.value,p_confirm:true});render();});}
   }
   if(managed.includes(c.method)){
    body.append(node('p','Sandbox only — this will not create a real sale or settle live merchant funds.'));
    if(c.state==='pending'){const email=field('Customer email','email');button('Open sandbox payment',async()=>{await edge(sb,{action:'initiate',id:c.id,email:email.value});await refresh();});}
    if(c.checkout_url&&c.state==='provider_pending'){const link=node('a','Open provider checkout');link.href=safeLink(c.checkout_url,c.method);link.target='_blank';link.rel='noopener noreferrer';body.append(link,node('p','After payment, return here and check status.'));}
    if(['provider_pending','review'].includes(c.state))button('Verify with provider',async()=>{await edge(sb,{action:'verify',id:c.id});await refresh();});
    if(c.state==='dispatching')body.append(node('p','Dispatch outcome uncertain. Do not pay again; contact support.'));
   }
   if(c.state==='verified')button(c.method==='cash'?'Record cash received':'Finalize verified sale',async()=>{c=await rpc(sb,'finalize_finance_checkout',{p_id:c.id});localStorage.removeItem(key);if(onSettled)await onSettled(c);close();});
   if(c.state==='settled'){button('Return to sale',async()=>{localStorage.removeItem(key);if(onSettled)await onSettled(c);close();});}
   if(c.state==='sandbox_verified'){body.append(node('p','Sandbox payment verified. No production sale was created.'));localStorage.removeItem(key);}
   if(c.state==='pending'||(c.method==='cash'&&c.state==='verified'))button('Cancel unpaid checkout',async()=>{if(!confirm('Confirm that no customer funds were received and no payment can still complete.'))return;c=await rpc(sb,'cancel_finance_checkout',{p_id:c.id});localStorage.removeItem(key);close();});
   button('Refresh status',refresh);button('Close (keep checkout)',async()=>close());
  }
  render();dialog.showModal();
 }
 async function mountSettings(sb,ctx,target){
  const panel=node('section');panel.className='dogo-card';panel.append(node('h2','DogoPay Direct & managed payments'),node('p','Receive money into your own Pochi, Till or Paybill. No Daraja credentials needed for direct payment. Paystack/Pesapal require approved sandbox merchant bindings.'));
  target.prepend(panel);
  const rows=await sb.from('finance_payment_destinations').select('*').eq('business_id',ctx.businessId);
  if(rows.error){panel.append(node('p','DogoPay database migration is not available.'));return;}
  for(const m of direct){
   const r=(rows.data||[]).find(x=>x.method===m);
   const wrap=node('div');wrap.style.margin='12px 0';wrap.append(node('strong',names[m]));
   const input=node('input');input.className='dogo-input';input.placeholder=m==='pochi'?'07XXXXXXXX':'Business number';input.value=r?.destination||'';
   const account=node('input');account.className='dogo-input';account.placeholder='Optional fixed Paybill account';account.value=r?.account_reference||'';
   const enabled=node('input');enabled.type='checkbox';enabled.checked=r?.enabled??false;
   const label=node('label',' Enabled');label.prepend(enabled);
   const save=node('button','Save destination');save.className='dogo-btn dogo-btn--primary';const msg=node('p');
   save.onclick=async()=>{save.disabled=true;try{await rpc(sb,'set_finance_destination',{p_method:m,p_destination:input.value,p_account:m==='paybill'?(account.value||null):null,p_enabled:enabled.checked});msg.textContent='Saved. Verify destination before accepting payments.';}catch(e){msg.textContent=e.message;}finally{save.disabled=false;}};
   wrap.append(input);if(m==='paybill')wrap.append(account);wrap.append(label,save,msg);panel.append(wrap);
  }
  const queue=node('div');panel.append(node('h3','Payment reconciliation'),queue);
  async function load(){
   queue.replaceChildren();
   const r=await sb.from('finance_checkouts').select('*').eq('business_id',ctx.businessId).not('state','in','(settled,cancelled,sandbox_verified)').order('created_at',{ascending:false}).limit(100);
   if(r.error){queue.append(node('p',r.error.message));return;}
   if(!r.data?.length)queue.append(node('p','No unresolved checkouts.'));
   for(const c of r.data||[]){const b=node('button',names[c.method]+' · KES '+c.amount+' · '+c.state);b.className='dogo-btn dogo-btn--outline';b.style.margin='4px';b.onclick=()=>open({sb,ctx,existing:c,ticket:c.ticket_id,table:c.table_id,onSettled:load}).catch(e=>alert(e.message));queue.append(b);}
  }
  const refresh=node('button','Refresh reconciliation');refresh.className='dogo-btn dogo-btn--outline';refresh.onclick=load;panel.append(refresh);await load();
 }
 root.DogoPay={methods,open,mountSettings,names};
})(window);
