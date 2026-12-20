(function(){
'use strict';
const D=window.DogoData,$=id=>document.getElementById(id),status=s=>{$('intel-status').textContent=s;};
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
let ctx;
async function load(){
 const {data,error}=await D.sb.rpc('b2b_stock_insights',{p_business:ctx.businessId});
 if(error)throw error;
 $('intel-total').textContent=String(data.length);
 $('intel-rows').replaceChildren();
 for(const i of data){const tr=el('tr',null);tr.append(el('td',i.name),el('td',String(i.stock??0)),el('td',String(i.reorder_level)),el('td',String(i.suggested_reorder)),el('td',i.supplier_name?i.supplier_name+' · '+D.kes(i.estimated_unit_price)+' per linked unit (delivery excluded)':'No verified mapped supplier'));$('intel-rows').append(tr);}
 status(data.length?'Calculated from current stock and reorder thresholds; estimates are not purchase approvals.':'No below-threshold items returned.');
}
$('intel-refresh').onclick=()=>load().catch(()=>status('Insights unavailable.'));
(async()=>{try{ctx=await D.boot('b2b',{adminOnly:true});if(!ctx)return;if(ctx.offline){status('Connect to the internet.');return;}await load();}catch{status('Verified business authorization or module setup is required.');}})();
})();
