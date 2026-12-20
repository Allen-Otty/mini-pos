(function(){
"use strict";
const D=window.DogoData,sb=D.sb,$=id=>document.getElementById(id),scope=new URLSearchParams(location.search).get("scope")==="platform"?"platform":"merchant";
const statusNames={parcel:["registered","collected","in_transit","out_for_delivery","delivered","exception","returned"],complaint:["open","investigating","awaiting_response","resolved","closed"]};
const human=v=>String(v??"").replaceAll("_"," ").replace(/^./,x=>x.toUpperCase());
const fmt=v=>v==null?"Unavailable":Number(v).toLocaleString("en-KE",{maximumFractionDigits:2});
const date=v=>new Date(v).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"});
const el=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e;};
let businesses=new Map(),snapshot=null,page=0,listEpoch=0,snapshotEpoch=0,total=0;
const params=()=>({scope});
async function api(action,p={}){
 const {data:{session}}=await sb.auth.getSession();
 if(!session||!session.access_token)throw Error("Sign in online to access operations.");
 const {data,error}=await sb.functions.invoke("dogo-operations",{body:{...params(),action,...p},headers:{Authorization:"Bearer "+session.access_token}});
 if(error){let message;try{message=(await error.context.json()).error;}catch{}throw Error(message||"Operations service unavailable.");}
 if(!data||data.error)throw Error(data?.error||"Operations service unavailable.");
 return data;
}
function message(id,s){$(id).textContent=s;}
function metric(label,value,detail){
 const c=el("div",null,"ops-kpi");c.append(el("span",label),el("strong",value),el("span",detail));return c;
}
function bars(parent,rows){
 parent.replaceChildren();if(!rows.length){parent.append(el("p","No records in this group.","ops-empty"));return;}
 const max=Math.max(1,...rows.map(r=>r.count??0));
 for(const r of rows){const row=el("div",null,"ops-bar-row"),label=el("div",null,"ops-bar-label");
 label.append(el("span",r.label),el("strong",fmt(r.count)));const track=el("div",null,"ops-track"),fill=el("div",null,"ops-fill");fill.style.width=(r.count==null?0:r.count/max*100)+"%";track.append(fill);row.append(label,track);parent.append(row);}
}
function chart(){
 if(!snapshot)return;const rows=snapshot.daily||[],key=$("ops-chart-metric").value,max=Math.max(1,...rows.map(r=>Number(r[key])||0)),min=Math.min(0,...rows.map(r=>Number(r[key])||0)),span=max-min;
 const holder=$("ops-chart"),body=$("ops-daily");holder.replaceChildren();body.replaceChildren();
 for(const r of rows){const col=el("div",null,"ops-chart-col"),v=Number(r[key])||0,bar=el("div",null,"ops-vbar");bar.style.height=(v>=0?v/span*135:Math.abs(v)/span*135)+"px";bar.style.minHeight=v===0?"0":"2px";if(v<0)bar.style.background="#ba5544";col.title=r.date+" • "+fmt(v)+(key==="gmv"?" KES":" sales");col.append(el("span",fmt(v)),bar,el("span",r.date.slice(5).replace("-","/")));holder.append(col);
 const tr=el("tr");tr.append(el("td",r.date),el("td",fmt(r.sales)),el("td",fmt(r.gmv)));body.append(tr);}
}
function render(s){
 snapshot=s;const count=(kind,states)=>s.queue.filter(x=>x.kind===kind&&states.includes(x.status)).reduce((n,x)=>n+Number(x.count),0);
 const k=$("ops-kpis");k.replaceChildren(metric("Gross POS sales","KES "+fmt(s.pos.gmv),"Selected period"),metric("POS transactions",fmt(s.pos.sales),"Selected period"),metric("Online orders",fmt(s.online_orders?.count),s.online_orders?"Selected period":"Checkout source not deployed"),metric("Active parcels",fmt(count("parcel",["registered","collected","in_transit","out_for_delivery","exception"])),"Open manual records"),metric("Open complaints",fmt(count("complaint",["open","investigating","awaiting_response"])),"All unresolved cases"),metric("Configured listings",fmt(s.market.configured_listings),"Not necessarily public"));
 bars($("ops-market"),[{label:"Configured listings",count:s.market.configured_listings},{label:"Published store records",count:s.market.published_stores},{label:"Approved store records",count:s.market.approved_stores},{label:"Approved listing reviews",count:s.market.approved_listing_reviews}]);
 const orders=$("ops-orders");if(!s.online_orders){orders.replaceChildren(el("p","Online order statistics unavailable. Checkout data source has not been deployed.","ops-empty"));}else bars(orders,s.online_orders.by_status.map(x=>({label:human(x.status),count:x.count})));
 for(const kind of ["parcel","complaint"]){const rows=statusNames[kind].map(state=>({label:human(state),count:s.queue.find(x=>x.kind===kind&&x.status===state)?.count??0}));bars($("ops-"+kind),rows);}
 chart();
}
async function refresh(){
 const epoch=++snapshotEpoch;message("ops-status","Refreshing verified data…");
 try{
 const data=await api("snapshot",{days:Number($("ops-days").value)});if(epoch!==snapshotEpoch)return;
 businesses=new Map(data.businesses.map(b=>[b.id,b.name]));
 const b=$("ops-business");b.replaceChildren(...data.businesses.map(x=>{const o=el("option",x.name);o.value=x.id;return o;}));$("ops-business-label").hidden=scope==="merchant";
 render(data.snapshot);$("ops-content").hidden=false;
 message("ops-scope",scope==="platform"?"All DogoPOS businesses · platform administration":(data.businesses[0]?.name||"Your business")+" · store administration");
 message("ops-status","Verified "+date(data.snapshot.as_of)+" EAT · "+data.snapshot.from+" to "+data.snapshot.through);
 await loadCases();
 }catch(e){if(epoch===snapshotEpoch){snapshot=null;$("ops-content").hidden=true;message("ops-status",e.message);}}
}
function renderCase(row){
 const entry=el("details",null,"ops-entry"),summary=el("summary"),name=el("span",row.subject),pill=el("span",human(row.status),"ops-pill");summary.append(name,pill);entry.append(summary);
 entry.append(el("p",[businesses.get(row.business_id)||row.business_id,human(row.kind),human(row.source),row.category,"Priority: "+human(row.priority),row.reference?"Ref: "+row.reference:""].filter(Boolean).join(" · "),"ops-meta"));
 if(row.kind==="parcel")entry.append(el("p",[row.carrier?"Courier: "+row.carrier:"",row.tracking_code?"Tracking: "+row.tracking_code:"","Manual updates only"].filter(Boolean).join(" · "),"ops-meta"));
 const timeline=el("div",null,"ops-timeline");for(const evt of row.events){timeline.append(el("strong",human(evt.status)+" · "+date(evt.at)),el("p",evt.note||"Status recorded"));}entry.append(timeline);
 const form=el("form",null,"ops-update"),label=el("label","Update status"),select=el("select");for(const s of statusNames[row.kind]){const o=el("option",human(s));o.value=s;o.selected=s===row.status;select.append(o);}label.append(select);
 const nl=el("label","Update notes"),note=el("textarea");note.rows=2;note.maxLength=1000;nl.append(note);const button=el("button","Save update","dogo-btn dogo-btn--primary");button.type="submit";const feedback=el("p");feedback.setAttribute("role","status");form.append(label,nl,button,feedback);
 form.addEventListener("submit",async e=>{e.preventDefault();button.disabled=true;try{await api("update",{id:row.id,expected:row.updated_at,status:select.value,note:note.value});feedback.textContent="Update saved";await refresh();}catch(e){feedback.textContent=e.message;button.disabled=false;}});
 entry.append(form);return entry;
}
async function loadCases(){
 const epoch=++listEpoch;message("ops-case-status","Loading case register…");$("ops-cases").replaceChildren();
 try{const d=await api("list",{page,kind:$("ops-filter-kind").value,source:$("ops-filter-source").value,search:$("ops-search").value,search_by:$("ops-search-by").value});if(epoch!==listEpoch)return;total=d.count;const container=$("ops-cases");container.replaceChildren(...d.cases.map(renderCase));if(!d.cases.length)container.append(el("p","No matching cases. Create one when an operational issue needs tracking.","ops-empty"));message("ops-case-status",fmt(total)+" matching records");message("ops-page","Page "+(page+1));$("ops-prev").disabled=page===0;$("ops-next").disabled=(page+1)*25>=total;}
 catch(e){if(epoch===listEpoch){message("ops-case-status",e.message);$("ops-prev").disabled=$("ops-next").disabled=true;}}
}
function toggleParcel(){$("ops-parcel-fields").hidden=$("ops-kind").value!=="parcel";}
$("ops-kind").addEventListener("change",toggleParcel);
$("ops-new").addEventListener("click",()=>{$("ops-create").hidden=false;$("ops-kind").focus();});
$("ops-cancel").addEventListener("click",()=>{$("ops-create").hidden=true;});
$("ops-create").addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,button=form.querySelector("button[type=submit]");button.disabled=true;
 try{const fields={kind:$("ops-kind").value,source:$("ops-source").value,category:$("ops-category").value,priority:$("ops-priority").value,subject:$("ops-subject").value,reference:$("ops-reference").value,carrier:$("ops-carrier").value,tracking_code:$("ops-tracking").value,note:$("ops-note").value};
 await api("create",{business_id:$("ops-business").value,case:fields});form.reset();toggleParcel();$("ops-create").hidden=true;page=0;await refresh();message("ops-case-status","Case created successfully. "+fmt(total)+" matching records.");}
 catch(e){message("ops-case-status",e.message);}finally{button.disabled=false;}
});
$("ops-refresh").addEventListener("click",refresh);$("ops-days").addEventListener("change",refresh);$("ops-chart-metric").addEventListener("change",chart);
for(const id of ["ops-filter-kind","ops-filter-source","ops-search-by"]){$(id).addEventListener("change",()=>{page=0;loadCases();});}
$("ops-search-btn").addEventListener("click",()=>{page=0;loadCases();});$("ops-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();page=0;loadCases();}});
$("ops-prev").addEventListener("click",()=>{if(page>0){page--;loadCases();}});$("ops-next").addEventListener("click",()=>{if((page+1)*25<total){page++;loadCases();}});
document.querySelectorAll("[data-filter]").forEach(b=>b.addEventListener("click",()=>{$("ops-filter-kind").value=b.dataset.filter;page=0;loadCases();$("ops-register").scrollIntoView({behavior:"smooth",block:"start"});}));
sb.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT"){snapshotEpoch++;listEpoch++;snapshot=null;businesses.clear();$("ops-content").hidden=true;$("ops-cases").replaceChildren();message("ops-status","Signed out. Please sign in again.");}});
(async()=>{
 if(scope==="platform"){$("ops-platform").hidden=false;document.querySelector(".ops-page").style.marginLeft="auto";}
 else{const ctx=await D.requireSession();if(!ctx)return;DogoShell.render({active:"operations",businessName:ctx.business?.name||"DogoPOS",onLogout:D.logout,businessType:ctx.business?.business_type,isAdmin:ctx.profile?.role==="admin",roleLabel:"Store administrator",platform:ctx.platform,onSwitch:D.platformSwitch});}
 await refresh();
})();
})();
