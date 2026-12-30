// Shared, authenticated operations register. No payment or sale mutations.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { casePayload, eventPayload, isUUID, accessScope, validStatus } from "./operations.mjs";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try {
  const auth=req.headers.get("Authorization")||"";
  if(!auth.startsWith("Bearer "))return json({error:"Sign in required"},401);
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!anon||!service)return json({error:"Operations service unavailable"},503);
  const caller=createClient(url,anon,{global:{headers:{Authorization:auth}}});
  const {data:userData,error:userError}=await caller.auth.getUser();
  if(userError||!userData.user)return json({error:"Invalid session"},401);
  const uid=userData.user.id;
  const svc=createClient(url,service);
  const body=await req.json();
  const [platform,profile]=await Promise.all([
    svc.from("platform_admins").select("user_id,is_primary_owner").eq("user_id",uid).maybeSingle(),
    svc.from("profiles").select("business_id,role,active").eq("id",uid).maybeSingle()
  ]);
  if(platform.error||profile.error)return json({error:"Access verification unavailable"},503);
  const scope=accessScope(body.scope,platform.data,profile.data);
  if(!scope)return json({error:"An authorized platform or business administrator is required"},403);
  const bid=scope.businessId;
  if(bid){
   const {data:biz,error}=await svc.from("businesses").select("id,active").eq("id",bid).maybeSingle();
   if(error||!biz?.active)return json({error:"Business access unavailable"},403);
  }
  if(body.action==="snapshot"){
    const days=Number(body.days??30);
    if(![7,30,90].includes(days))return json({error:"Choose 7, 30 or 90 days"},400);
    const {data,error}=await svc.rpc("dogo_ops_snapshot",{p_business:bid,p_days:days});
    if(error)return json({error:"Operations data unavailable"},503);
    let b=svc.from("businesses").select("id,name").order("name").order("id").limit(200);
    if(bid)b=b.eq("id",bid);
    const biz=await b;
    if(biz.error)return json({error:"Business list unavailable"},503);
    return json({snapshot:data,businesses:biz.data,scope:scope.mode});
  }
  if(body.action==="list"){
    const page=Number(body.page??0);
    if(!Number.isSafeInteger(page)||page<0||page>10000)return json({error:"Invalid page"},400);
    let q=svc.from("dogo_ops_cases").select("id,business_id,kind,source,category,subject,reference,carrier,tracking_code,priority,status,events,created_at,updated_at",{count:"exact"}).order("updated_at",{ascending:false}).order("id").range(page*25,page*25+24);
    if(bid)q=q.eq("business_id",bid);
    if(["parcel","complaint"].includes(body.kind))q=q.eq("kind",body.kind);
    if(["market","pos"].includes(body.source))q=q.eq("source",body.source);
    if(typeof body.search==="string"&&body.search.trim()){
      const term=body.search.trim().slice(0,100);
      // literal search, no PostgREST logical expressions or wildcard injection
      q=q.ilike(body.search_by==="tracking"?"tracking_code":"reference","%"+term.replace(/[\\%_]/g,ch=>"\\"+ch)+"%");
    }
    const {data,error,count}=await q;
    if(error)return json({error:"Case register unavailable"},503);
    // Never disclose internal user identifiers to other merchants.
    const rows=data.map(row=>({...row,events:row.events.map((e)=>({at:e.at,status:e.status,note:e.note}))}));
    return json({cases:rows,count});
  }
  if(body.action==="create"){
    const payload=casePayload(body.case);
    if(!payload)return json({error:"Check required fields and lengths"},400);
    const target=bid||body.business_id;
    if(!isUUID(target))return json({error:"Select a business"},400);
    if(bid&&body.business_id&&body.business_id!==bid)return json({error:"Wrong business scope"},403);
    const b=await svc.from("businesses").select("id").eq("id",target).maybeSingle();
    if(b.error||!b.data)return json({error:"Business unavailable"},400);
    const event={status:payload.status,at:new Date().toISOString(),note:payload.note,actor:uid};
    const {note,...fields}=payload;
    const {data,error}=await svc.from("dogo_ops_cases").insert({...fields,business_id:target,created_by:uid,events:[event]}).select("id").single();
    if(error)return json({error:"Could not create case"},503);
    return json({id:data.id},201);
  }
  if(body.action==="update"){
    const event=eventPayload(body);
    if(!event)return json({error:"Invalid status update"},400);
    let q=svc.from("dogo_ops_cases").select("kind").eq("id",event.id);
    if(bid)q=q.eq("business_id",bid);
    const {data,error}=await q.maybeSingle();
    if(error||!data)return json({error:"Case unavailable"},404);
    if(!validStatus(data.kind,event.status))return json({error:"Invalid status for this case"},400);
    const result=await svc.rpc("dogo_ops_change",{p_id:event.id,p_business:bid,p_actor:uid,p_expected:event.expected,p_status:event.status,p_note:event.note});
    if(result.error)return json({error:"Case changed or update unavailable. Refresh before retrying."},409);
    return json({ok:true});
  }
  return json({error:"Unknown action"},400);
 } catch {return json({error:"Operations service unavailable"},500);}
});
