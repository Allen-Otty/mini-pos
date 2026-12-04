import {caller,service,json,cors} from "../_shared/subscription-runtime.ts";
import {reference,paystackDispatch,pesapalDispatch,paystackVerification,pesapalVerification} from "../_shared/managed-payment.mjs";
const pesabase="https://cybqa.pesapal.com/pesapalv3";
// Server-only per-tenant sandbox credential mapping. No platform-wide merchant
// credential fallback, no production activation and no client-provided routing.
type Binding={id:string;secret?:string;key?:string;ipn?:string;callback:string};
function binding(business:string,method:string):Binding|null{
 if(Deno.env.get("DOGO_FINANCE_SANDBOX_ENABLED")!=="true")return null;
 const map=JSON.parse(Deno.env.get("DOGO_FINANCE_SANDBOX_BINDINGS")||"{}");
 const b=map[business]?.[method] as Binding|undefined;
 if(!b?.id||!b.callback)return null;
 const u=new URL(b.callback);
 if(u.protocol!=="https:"||u.username||u.password||u.hash)return null;
 if(method==="paystack"&&!b.secret?.startsWith("sk_test_"))return null;
 if(method==="pesapal"&&(!b.key||!b.secret||!b.ipn))return null;
 return b;
}
async function request(url:string,token?:string,payload?:Record<string,unknown>){
 const r=await fetch(url,{method:payload?"POST":"GET",redirect:"error",headers:{Accept:"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(payload?{"Content-Type":"application/json"}:{})},body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Provider unavailable");
 return r.json();
}
async function pesaToken(b:Binding){
 const r=await request(pesabase+"/api/Auth/RequestToken",undefined,{consumer_key:b.key,consumer_secret:b.secret});
 if(typeof r.token!=="string"||!r.token)throw Error("Pesapal auth unavailable");return r.token;
}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const c=await caller(req);if(!c)return json({error:"Unauthorized"},401);
  const body=await req.json();
  const ent=await c.client.rpc("current_entitlements");
  if(ent.error||ent.data?.allowed!==true||ent.data?.flags?.mpesaStk!==true||ent.data?.user_id!==c.user.id)return json({error:"Digital checkout unavailable"},403);
  const biz=ent.data.business_id;
  if(body.action==="capabilities")return json({sandbox:true,methods:["paystack","pesapal"].filter(m=>!!binding(biz,m))});
  if(typeof body.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id))return json({error:"Invalid checkout"},400);
  const {data:row,error}=await c.client.from("finance_checkouts").select("*").eq("id",body.id).eq("business_id",biz).maybeSingle();
  if(error||!row||!["paystack","pesapal"].includes(row.method))return json({error:"Checkout not found"},404);
  const b=binding(biz,row.method);if(!b)return json({error:"Approved sandbox merchant account is not configured"},409);
  const db=service();
  if(body.action==="initiate"){
   if(row.initiated_by!==c.user.id)return json({error:"Original cashier required"},403);
   if(row.state==="provider_pending"&&row.provider_binding===b.id)return json({checkout_url:row.checkout_url,state:row.state});
   if(row.state!=="pending")return json({error:"Checkout already started; verify rather than initiate again"},409);
   const email=typeof body.email==="string"?body.email.trim():"";
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return json({error:"Valid customer email required"},400);
   const reserve=await db.rpc("reserve_finance_provider",{p_id:row.id,p_user:c.user.id,p_binding:b.id,p_env:"sandbox"});
   if(reserve.error)return json({error:"Checkout reservation unavailable"},409);
   // Any failure after reservation leaves dispatching: do not auto-retry a charge.
   let d;
   if(row.method==="paystack"){
    const raw=await request("https://api.paystack.co/transaction/initialize",b.secret,{email,amount:Math.round(Number(row.amount)*100),currency:"KES",reference:reference(row.id),callback_url:b.callback});
    d=paystackDispatch(raw,row.id);
   }else{
    const token=await pesaToken(b);
    const raw=await request(pesabase+"/api/Transactions/SubmitOrderRequest",token,{id:reference(row.id),currency:"KES",amount:Number(row.amount),description:"DogoPOS sandbox sale",callback_url:b.callback,notification_id:b.ipn,billing_address:{email_address:email,country_code:"KE"}});
    d=pesapalDispatch(raw,row.id);
   }
   const saved=await db.rpc("record_finance_provider_dispatch",{p_id:row.id,p_binding:b.id,p_tracking:d.tracking,p_url:d.url});
   if(saved.error)return json({error:"Dispatch outcome unconfirmed; reconcile before retry"},503);
   return json({checkout_url:d.url,state:"provider_pending",sandbox:true});
  }
  if(body.action==="verify"){
   if(row.provider_binding!==b.id||row.provider_environment!=="sandbox"||!row.provider_tracking)return json({error:"Provider binding or tracking unavailable"},409);
   if(row.state==="sandbox_verified")return json({state:row.state,sandbox:true});
   if(!["provider_pending","review"].includes(row.state))return json({error:"Checkout not verifiable"},409);
   let evidence;
   if(row.method==="paystack")evidence=paystackVerification(await request("https://api.paystack.co/transaction/verify/"+encodeURIComponent(row.provider_tracking),b.secret),row);
   else evidence=pesapalVerification(await request(pesabase+"/api/Transactions/GetTransactionStatus?orderTrackingId="+encodeURIComponent(row.provider_tracking),await pesaToken(b)),row);
   if(!evidence)return json({state:row.state,sandbox:true});
   const saved=await db.rpc("record_finance_provider_verification",{p_id:row.id,p_binding:b.id,p_tracking:row.provider_tracking,p_receipt:evidence.receipt,p_amount:evidence.amount,p_currency:evidence.currency});
   if(saved.error)return json({error:"Verification requires review"},409);
   return json({state:saved.data.state,sandbox:true});
  }
  return json({error:"Unknown action"},400);
 }catch{return json({error:"Payment operation unavailable; recover the existing checkout before retrying"},503);}
});
