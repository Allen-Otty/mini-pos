import {caller,service,json,cors,providerConfig,providerPost} from "../_shared/subscription-runtime.ts";
import {checkoutInput,providerAccepted} from "../_shared/subscription-provider.mjs";
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const c=await caller(req);if(!c)return json({error:"Unauthorized"},401);
  let input;try{input=checkoutInput(await req.json());}catch{return json({error:"Invalid selection or phone"},400);}
  const cfg=providerConfig(),db=service();
  const {data:q,error}=await db.rpc("reserve_subscription_checkout",{p_user:c.user.id,p_plan:input.plan,p_billing:input.billing,p_phone:input.phone,p_env:cfg.mode});
  if(error||!q?.payment_id)return json({error:"Could not reserve checkout"},409);
  if(q.reused)return q.same_selection?json({payment_id:q.payment_id,amount:q.amount,status:q.status,reused:true}):json({error:"Another checkout is unresolved; contact support"},409);
  try{
   const raw=await providerPost(cfg,"/mpesa/stkpush/v1/processrequest",{TransactionType:"CustomerPayBillOnline",Amount:q.amount,PartyA:input.phone,PartyB:cfg.shortcode,PhoneNumber:input.phone,CallBackURL:cfg.callback,AccountReference:q.account_reference,TransactionDesc:"DogoPOS subscription"});
   const a=providerAccepted(raw);
   const saved=await db.rpc("record_subscription_dispatch",{p_payment:q.payment_id,p_checkout:a.checkout,p_merchant:a.merchant,p_uncertain:false});
   if(saved.error)throw Error("Dispatch persistence unconfirmed");
   return json({payment_id:q.payment_id,amount:q.amount,status:"pending"});
  }catch{
   await db.rpc("record_subscription_dispatch",{p_payment:q.payment_id,p_checkout:null,p_merchant:null,p_uncertain:true});
   return json({payment_id:q.payment_id,amount:q.amount,status:"pending",message:"Dispatch unconfirmed; do not pay again."});
  }
 }catch{return json({error:"Subscription payment service unavailable"},503);}
});
