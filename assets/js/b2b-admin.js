(function(){
'use strict';
const $=id=>document.getElementById(id), D=window.DogoData, sb=D.sb;
const el=(tag,text)=>{const a=document.createElement(tag);if(text!=null)a.textContent=text;return a;};
const checked=r=>{if(r.error)throw r.error;return r.data;};
const status=s=>{$('adm-status').textContent=s;};
async function load(){
  let q=sb.from('b2b_sellers').select('id,name,kind,phone,town,about,status').order('created_at',{ascending:false}).limit(200);
  const f=$('adm-filter').value;if(f)q=q.eq('status',f);
  const rows=checked(await q),body=$('adm-rows');body.replaceChildren();
  for(const s of rows){
    const tr=el('tr',null),name=el('td',s.name);name.append(el('small',' '+(s.town||'')));if(s.about)name.append(el('div',s.about));
    const act=el('td',null);
    for(const [label,next] of [['Approve','approved'],['Suspend','suspended']]){
      if(s.status===next)continue;
      const b=el('button',label);b.type='button';b.className='dogo-btn dogo-btn--outline dogo-btn--sm';
      b.onclick=async()=>{if(!confirm(label+' '+s.name+'?'))return;const reason=prompt('Verification or suspension reason (minimum 8 characters)');if(!reason||reason.length<8)return;b.disabled=true;try{checked(await sb.rpc('b2b_set_seller_status',{p_seller:s.id,p_status:next,p_reason:reason}));await load();status('Saved.');}catch(e){status('Could not save: '+(e.message||'error'));b.disabled=false;}};
      act.append(b,document.createTextNode(' '));
    }
    tr.append(name,el('td',s.kind==='dogo_shop'?'Dogo shop':'Outside supplier'),el('td',s.phone),el('td',s.status),act);body.append(tr);
  }
  if(!rows.length){const tr=el('tr',null),td=el('td','Nothing in this view.');td.colSpan=5;tr.append(td);body.append(tr);}
}
$('adm-filter').onchange=()=>load().catch(()=>status('Could not load suppliers.'));
(async()=>{
  try{
    const ctx=await D.boot('b2b-admin',{});if(!ctx)return;
    if(!ctx.platform){document.querySelector('main').replaceChildren(el('p','This page is for platform administrators only.'));return;}
    await load();status('');
    $('auth-business').onsubmit=async e=>{e.preventDefault();try{checked(await sb.rpc('b2b_authorize_business',{p_business:$('auth-bid').value,p_email:$('auth-email').value,p_enable:$('auth-enable').checked,p_reason:$('auth-reason').value}));status('Authorization saved.');}catch(err){status(err.message||'Authorization failed.');}};
    $('partner-form').onsubmit=async e=>{e.preventDefault();if(!confirm('Add a partner you have independently verified?'))return;try{checked(await sb.rpc('b2b_add_partner',{p_kind:$('p-kind').value,p_name:$('p-name').value,p_country:$('p-country').value,p_website:$('p-website').value,p_reason:$('p-reason').value}));status('Partner listed.');}catch(err){status(err.message||'Partner registration failed.');}};
    $('gateway-form').onsubmit=async e=>{e.preventDefault();if(!confirm('Verify account ownership and server credentials before enabling payment. Continue?'))return;try{checked(await sb.rpc('b2b_set_payment_destination',{p_seller:$('g-seller').value,p_account:$('g-account').value,p_notification:$('g-notification').value,p_live:$('g-live').checked,p_enabled:$('g-enable').checked,p_reason:$('g-reason').value}));status('Payment destination saved.');}catch(err){status(err.message||'Could not save destination.');}};
    const leads=checked(await sb.from('b2b_opportunities').select('kind,description,status,created_at').order('created_at',{ascending:false}).limit(100));$('partner-leads').replaceChildren(...leads.map(l=>el('p',l.kind+' · '+l.status+' · '+l.description)));
  }catch(e){status('Supplier approvals are not available. Confirm database setup.');}
})();
})();
