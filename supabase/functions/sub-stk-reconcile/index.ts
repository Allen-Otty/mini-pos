import {caller,service,json,cors,providerConfig,providerPost} from "../_shared/subscription-runtime.ts";
import {queryHint} from "../_shared/subscription-provider.mjs";
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const c=await caller(req);if(!c)return json({error:"Unauthorized"},401);
  const admin=await c.client.rpc("is_platform_admin");if(admin.error||admin.data!==true)return json({error:"Forbidden"},403);
  const {payment_id}=await req.json();if(typeof payment_id!=="string"||!/^[0-9a-f-]{36}$/i.test(payment_id))return json({error:"Invalid payment ID"},400);
  const cfg=providerConfig(),db=service();
  const {data:r,error}=await db.from("subscription_payments").select("id,env,checkout_request_id,query_checked_at").eq("id",payment_id).maybeSingle();
  if(error||!r?.checkout_request_id||r.env!==cfg.mode)return json({error:"Checkout unavailable in configured environment"},409);
  if(r.query_checked_at&&Date.now()-Date.parse(r.query_checked_at)<30000)return json({error:"Query recently checked"},429);
  const raw=await providerPost(cfg,"/mpesa/stkpushquery/v1/query",{CheckoutRequestID:r.checkout_request_id});
  const code=queryHint(raw,r.checkout_request_id);
  const saved=await db.rpc("record_subscription_query_hint",{p_payment:r.id,p_checkout:r.checkout_request_id,p_code:code});
  if(saved.error)return json({error:"Could not persist query"},503);
  return json({result_code:code,message:"Status recorded; statement verification required."});
 }catch{return json({error:"Provider query unavailable"},503);}
});
