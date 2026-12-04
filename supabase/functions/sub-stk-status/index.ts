import {caller,service,json,cors} from "../_shared/subscription-runtime.ts";
import {safeStatus} from "../_shared/subscription-provider.mjs";
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const c=await caller(req);if(!c)return json({error:"Unauthorized"},401);
  const {payment_id}=await req.json();if(typeof payment_id!=="string"||!/^[0-9a-f-]{36}$/i.test(payment_id))return json({error:"Invalid payment ID"},400);
  const db=service();
  const {data:p}=await db.from("profiles").select("business_id,active,role").eq("id",c.user.id).maybeSingle();
  if(!p?.active||p.role!=="admin")return json({error:"Not found"},404);
  const {data:b}=await db.from("businesses").select("owner_id,active").eq("id",p.business_id).maybeSingle();
  if(!b?.active||b.owner_id!==c.user.id)return json({error:"Not found"},404);
  const {data:r,error}=await db.from("subscription_payments").select("id,status,plan,amount_expected,amount_paid,mpesa_receipt,needs_review").eq("id",payment_id).eq("business_id",p.business_id).maybeSingle();
  if(error||!r)return json({error:"Not found"},404);return json(safeStatus(r));
 }catch{return json({error:"Status unavailable"},503);}
});
