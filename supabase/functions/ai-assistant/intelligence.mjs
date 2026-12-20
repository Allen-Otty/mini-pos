export async function primaryOwner(svc,id) {
  if(!id)return false;
  const {data,error}=await svc.from("platform_admins").select("is_primary_owner").eq("user_id",id).maybeSingle();
  if(error)throw Error("Owner verification unavailable");
  return data?.is_primary_owner===true;
}
export async function intelligenceBrief(svc,now=new Date()){
  const count=async(table,filter)=>{
    try{let q=svc.from(table).select("id",{count:"exact",head:true});
    if(filter)q=q.eq(...filter);
    const {count,error}=await q;
    return error||!Number.isSafeInteger(count)?null:count;}catch{return null;}
  };
  const fields=["total_businesses","active_businesses","suspended_businesses","total_sales_count","total_sales_value"];
  const [stats,listings,market,wholesale,partners,opportunities,reviews,deliveries]=await Promise.all([
    svc.from("platform_stats").select(fields.join(",")).single(),count("marketplace_listings"),count("marketplace_orders"),count("b2b_orders"),count("b2b_partners"),count("b2b_opportunities"),count("subscription_payments",["needs_review",true]),count("delivery_orders")
  ]);
  const metrics=Object.fromEntries(fields.map(k=>[k,stats.error||stats.data?.[k]==null||!Number.isFinite(Number(stats.data[k]))?null:Number(stats.data[k])]));
  const modules=[["Point of sale","Recorded sales",metrics.total_sales_count],["Dogo Market","Listings",listings],["Marketplace checkout","Orders",market],["Dogo B2B","Orders",wholesale],["Partner network","Partners",partners],["Global & finance pipeline","Opportunities",opportunities],["Dogo Delivery","Deliveries",deliveries]].map(([name,metric,value])=>({name,metric,value}));
  const actions=[];
  if(reviews>0)actions.push({title:"Payment reviews",detail:reviews+" subscription payment record(s) require review."});
  if(metrics.suspended_businesses>0)actions.push({title:"Suspended businesses",detail:metrics.suspended_businesses+" business(es) suspended. Investigate reasons before acting."});
  for(const m of modules.filter(x=>x.value===null))actions.push({title:m.name,detail:"Data source unavailable; verify deployment before using operationally."});
  return {as_of:now.toISOString(),metrics,modules,subscription_reviews:reviews,actions};
}
export function localIntelligenceReply(b,q){
  const fmt=v=>v==null?"Unavailable":Number(v).toLocaleString("en-KE");
  const h="Rule-based briefing (AI provider not connected). Data as of "+b.as_of+".\n";
  if(/deliver|logistic|rider|freight|shipment/i.test(q))return h+b.modules.filter(x=>/Delivery|checkout/.test(x.name)).map(x=>x.name+": "+fmt(x.value)).join("\n")+"\nLive tracking and rider availability are not connected.";
  if(/market|b2b|supplier|global|partner|finance|loan|trade/i.test(q))return h+b.modules.slice(1).map(x=>x.name+": "+fmt(x.value)).join("\n")+"\nPayment reviews: "+fmt(b.subscription_reviews)+". Loan approval remains with the lender.";
  if(/sales|revenue|growth|business|brief|overview|health|review|security/i.test(q))return h+"Registered businesses: "+fmt(b.metrics.total_businesses)+"\nActive businesses: "+fmt(b.metrics.active_businesses)+"\nRecorded sales: "+fmt(b.metrics.total_sales_count)+"\nPlatform GMV (not revenue): KES "+fmt(b.metrics.total_sales_value)+"\n"+b.actions.map(a=>a.title+": "+a.detail).join("\n")+"\nNot a security audit or forecast.";
  return h+"I can summarize business, sales, marketplace, B2B, partner and delivery data. Connect an AI provider for open-ended reasoning.";
}
