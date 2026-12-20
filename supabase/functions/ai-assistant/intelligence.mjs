// Owner-only analytics. No row contents or personal information leave the database.
export async function primaryOwner(svc,id) {
  if(!id)return false;
  const {data,error}=await svc.from("platform_admins").select("is_primary_owner").eq("user_id",id).maybeSingle();
  if(error)throw Error("Owner verification unavailable");
  return data?.is_primary_owner===true;
}
const DAY=86400000;
const validCount=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const numeric=v=>v==null||v===""||!Number.isFinite(Number(v))?null:Number(v);
export async function intelligenceBrief(svc,now=new Date()){
  const count=async(table,filters=[])=>{
    try{
      // Some tables have composite keys and no id column. HEAD returns counts only.
      let q=svc.from(table).select("*",{count:"exact",head:true});
      for(const [op,column,value] of filters)q=q[op](column,value);
      const {count,error}=await q;
      return error?null:validCount(count);
    }catch{return null;}
  };
  const fields=["total_businesses","active_businesses","suspended_businesses","total_sales_count","total_sales_value"];
  const asOf=now.toISOString(), week=new Date(now.getTime()-7*DAY).toISOString(), previous=new Date(now.getTime()-14*DAY).toISOString();
  const window=(start,end)=>[["gte","created_at",start],["lt","created_at",end]];
  const statsQuery=async()=>{try{return await svc.from("platform_stats").select(fields.join(",")).single();}catch{return {error:true};}};
  const [stats,listings,market,wholesale,partners,opportunities,reviews,deliveries,stores,reviewedListings,salesRecent,salesPrevious,signupsRecent,signupsPrevious,activeParcels,openComplaints]=await Promise.all([
    statsQuery(),count("marketplace_listings"),count("marketplace_orders"),count("b2b_orders"),count("b2b_partners"),count("b2b_opportunities"),
    count("subscription_payments",[["eq","needs_review",true]]),count("delivery_orders"),
    count("marketplace_stores",[["eq","published",true]]),
    count("marketplace_listing_reviews",[["eq","approved",true]]),
    count("sales",window(week,asOf)),count("sales",window(previous,week)),
    count("businesses",window(week,asOf)),count("businesses",window(previous,week)),
    count("dogo_ops_cases",[["eq","kind","parcel"],["in","status",["registered","collected","in_transit","out_for_delivery","exception"]]]),
    count("dogo_ops_cases",[["eq","kind","complaint"],["in","status",["open","investigating","awaiting_response"]]])
  ]);
  const metrics=Object.fromEntries(fields.map(k=>[k,stats.error?null:numeric(stats.data?.[k])]));
  const comparison=(current,prior)=>({current,prior,change:current===null||prior===null?null:current-prior,change_pct:current===null||prior===null||prior===0?null:Math.round((current-prior)/prior*1000)/10});
  const trends={period_days:7,current_start:week,previous_start:previous,current_end:asOf,sales:comparison(salesRecent,salesPrevious),signups:comparison(signupsRecent,signupsPrevious)};
  const modules=[
    ["Point of sale","Recorded sales",metrics.total_sales_count,"platform_stats"],
    ["Dogo Market","Configured listings (not necessarily public)",listings,"marketplace_listings"],
    ["Marketplace stores","Published store records",stores,"marketplace_stores"],
    ["Marketplace moderation","Approved review records (not live listing count)",reviewedListings,"marketplace_listing_reviews"],
    ["Marketplace checkout","Orders",market,"marketplace_orders"],
    ["Dogo B2B","Orders",wholesale,"b2b_orders"],
    ["Partner network","Partners",partners,"b2b_partners"],
    ["Global & finance pipeline","Opportunities",opportunities,"b2b_opportunities"],
    ["Dogo Delivery","Deliveries",deliveries,"delivery_orders"],
    ["Subscriptions","Payments requiring review",reviews,"subscription_payments"],
    ["Parcel operations","Active manually tracked parcels",activeParcels,"dogo_ops_cases"],
    ["Complaints & support","Open complaints",openComplaints,"dogo_ops_cases"],
    ["Sales activity","Recorded sales in last 7 days",salesRecent,"sales"],
    ["Business registration","New businesses in last 7 days",signupsRecent,"businesses"]
  ].map(([name,metric,value,source])=>({name,metric,value,source,status:value===null?"unavailable":"available"}));
  const actions=[];
  if(openComplaints>0)actions.push({title:"Unresolved complaints",detail:openComplaints+" open case(s) require attention in Operations Centre."});
  if(activeParcels>0)actions.push({title:"Active parcels",detail:activeParcels+" manually tracked parcel(s) are not in a terminal state."});
  if(reviews>0)actions.push({title:"Payment reviews",detail:reviews+" subscription payment record(s) require review."});
  if(metrics.suspended_businesses>0)actions.push({title:"Suspended businesses",detail:metrics.suspended_businesses+" business(es) suspended. Investigate reasons before acting."});
  if(salesRecent!==null&&salesPrevious!==null&&salesPrevious>0&&salesRecent<salesPrevious)actions.push({title:"Sales activity decreased",detail:salesRecent+" recorded sales in the last 7 days versus "+salesPrevious+" in the previous 7 days. Check activity before drawing conclusions."});
  if(signupsRecent===0)actions.push({title:"No new business registrations in 7 days",detail:"Review onboarding activity; this count alone does not establish churn."});
  if(listings===0&&stores===0)actions.push({title:"Marketplace catalogue empty",detail:"No configured listings or published store records. Review seller onboarding."});
  for(const m of modules.filter(x=>x.value===null))actions.push({title:m.name,detail:"Data source unavailable; verify deployment before using operationally."});
  return {as_of:asOf,metrics,modules,subscription_reviews:reviews,trends,actions};
}
export function localIntelligenceReply(b,q){
  const fmt=v=>v==null?"Unavailable":Number(v).toLocaleString("en-KE");
  const h="Rule-based briefing (AI provider not connected or disabled). Data as of "+b.as_of+".\n";
  const rows=modules=>modules.map(x=>x.name+" — "+x.metric+": "+fmt(x.value)).join("\n");
  const trend=(label,t)=>label+" (last 7 days / previous 7 days): "+fmt(t.current)+" / "+fmt(t.prior)+(t.change_pct===null?"":" ("+(t.change_pct>0?"+":"")+t.change_pct+"%)");
  if(/deliver|logistic|rider|freight|shipment|parcel|tracking/i.test(q))return h+rows(b.modules.filter(x=>/Delivery|checkout|Parcel/.test(x.name)))+"\nLive tracking and rider availability are not connected.";
  if(/complaint|support case|ticket/i.test(q))return h+rows(b.modules.filter(x=>/Complaints/.test(x.name)))+"\nReview individual cases in Operations Centre.";
  if(/market|b2b|supplier|global|partner|finance|loan|trade/i.test(q))return h+rows(b.modules.filter(x=>/Market|B2B|Partner|Global|Subscriptions/.test(x.name)))+"\nLoan approval remains with the lender.";
  if(/sales|revenue|growth|business|brief|overview|health|review|security|trend|signup/i.test(q))return h+"Registered businesses: "+fmt(b.metrics.total_businesses)+"\nActive businesses: "+fmt(b.metrics.active_businesses)+"\nRecorded sales: "+fmt(b.metrics.total_sales_count)+"\nPlatform GMV (not revenue): KES "+fmt(b.metrics.total_sales_value)+"\n"+trend("Sales",b.trends.sales)+"\n"+trend("New businesses",b.trends.signups)+"\n"+b.actions.map(a=>a.title+": "+a.detail).join("\n")+"\nNot a security audit or forecast.";
  return h+"I can summarize business, sales, marketplace, B2B, partner and delivery data. Connect an AI provider for open-ended reasoning.";
}
