(function(){
'use strict';
const $=id=>document.getElementById(id),D=window.DogoData,sb=D.sb;
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
const kind=document.body.dataset.kind;let ctx;
const status=s=>{$('partner-status').textContent=s;};
async function load(){
 const selected=$('request-kind').value;
 const type=selected==='finance'?'finance':selected==='sourcing'?'manufacturer':'freight';
 const {data,error}=await sb.from('b2b_partners').select('id,name,country,kind,website,verified').eq('kind',type).eq('verified',true).order('name').limit(100);
 if(error)throw error;
 $('partner-list').replaceChildren();$('partner-choice').replaceChildren(el('option','No preference / internal review'));
 $('partner-choice').firstChild.value='';
 for(const p of data){const c=el('article',null);c.className='dogo-card';c.append(el('strong',p.name),el('p',p.country));if(p.website){try{const u=new URL(p.website);if(u.protocol==='https:'&&!u.username&&!u.password){const a=el('a','Partner website');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';c.append(a);}}catch{}}
 $('partner-list').append(c);const option=el('option',p.name);option.value=p.id;$('partner-choice').append(option);}
 if(!data.length)$('partner-list').append(el('p','No verified partners are listed in this category yet. You can submit an internal request.'));
 const res=await sb.from('b2b_opportunities').select('kind,description,status,created_at').eq('business_id',ctx.businessId).in('kind',kind==='finance'?['finance']:['sourcing','freight']).order('created_at',{ascending:false}).limit(25);
 if(res.error)throw res.error;$('request-list').replaceChildren(...res.data.map(x=>el('p',x.kind+' · '+x.status.replace('_',' ')+' · '+x.description)));
}
$('request-kind').onchange=()=>load().catch(()=>status('Partner directory unavailable.'));
$('request-form').onsubmit=async e=>{
 e.preventDefault();if(!$('consent').checked)return;
 $('request-submit').disabled=true;
 try{const {error}=await sb.rpc('b2b_submit_opportunity',{p_business:ctx.businessId,p_kind:$('request-kind').value,p_partner:$('partner-choice').value||null,p_description:$('request-description').value.trim(),p_amount:$('request-amount').value?Number($('request-amount').value):null,p_consent:true});
 if(error)throw error;e.target.reset();await load();status('Internal request submitted. No external partner has received your details.');
 }catch(err){status(err.message||'Unable to submit request.');}finally{$('request-submit').disabled=false;}
};
(async()=>{try{ctx=await D.boot('b2b',{adminOnly:true});if(!ctx)return;if(ctx.offline){status('Connect to the internet.');return;}await load();status('');$('request-form').hidden=false;}catch{status('Verified business authorization or partner module setup is required.');}})();
})();
