import { createClient } from "jsr:@supabase/supabase-js@2.120.0";
export const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
export const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
export function env(n:string){const v=Deno.env.get(n);if(!v)throw Error("Server configuration unavailable");return v;}
export function service(){return createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});}
export async function caller(req:Request){
 const auth=req.headers.get("Authorization");if(!auth?.startsWith("Bearer "))return null;
 const client=createClient(env("SUPABASE_URL"),env("SUPABASE_ANON_KEY"),{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await client.auth.getUser();return error||!data.user?null:{client,user:data.user};
}
export function providerConfig(){
 if(Deno.env.get("SUBSCRIPTION_STK_ENABLED")!=="true")throw Error("Payment initiation disabled");
 const mode=Deno.env.get("SUBSCRIPTION_MPESA_ENV")||"sandbox";
 if(mode!=="sandbox")throw Error("Production provider activation disabled in staging candidate");
 const shortcode=env("SUBSCRIPTION_MPESA_SHORTCODE");
 if(!/^\d{5,8}$/.test(shortcode))throw Error("Invalid shortcode");
 const callback=new URL(env("SUBSCRIPTION_CALLBACK_URL"));
 if(callback.protocol!=="https:"||callback.username||callback.password)throw Error("Invalid callback");
 return {mode,base:"https://sandbox.safaricom.co.ke",shortcode,callback:callback.href,key:env("SUBSCRIPTION_MPESA_CONSUMER_KEY"),secret:env("SUBSCRIPTION_MPESA_CONSUMER_SECRET"),passkey:env("SUBSCRIPTION_MPESA_PASSKEY")};
}
export async function providerPost(c:ReturnType<typeof providerConfig>,path:string,payload:Record<string,unknown>){
 const oauth=await fetch(c.base+"/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+btoa(c.key+":"+c.secret)},signal:AbortSignal.timeout(10000)});
 if(!oauth.ok)throw Error("Provider authorization unavailable");
 const token=(await oauth.json()).access_token;if(typeof token!=="string"||!token)throw Error("Provider authorization unavailable");
 const timestamp=new Date(Date.now()+3*3600000).toISOString().replace(/\D/g,"").slice(0,14);
 const r=await fetch(c.base+path,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({...payload,BusinessShortCode:c.shortcode,Password:btoa(c.shortcode+c.passkey+timestamp),Timestamp:timestamp}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Provider outcome unconfirmed");return r.json();
}
