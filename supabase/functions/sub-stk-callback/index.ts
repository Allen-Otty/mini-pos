import {service,json} from "../_shared/subscription-runtime.ts";
import {callbackHint} from "../_shared/subscription-provider.mjs";
// Public provider callback: hints only, never payment activation.
Deno.serve(async(req)=>{
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const raw=await req.text();if(raw.length>32768)return json({error:"Payload too large"},413);
  const h=callbackHint(JSON.parse(raw));
  const {data,error}=await service().rpc("record_subscription_callback_hint",{p_checkout:h.checkout,p_merchant:h.merchant,p_code:h.code});
  if(error||data!==true)return json({error:"Checkout unavailable; retry"},503);
  return json({ResultCode:0,ResultDesc:"Accepted"});
 }catch{return json({error:"Invalid callback"},400);}
});
