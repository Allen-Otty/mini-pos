import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// Historical callbacks and reconciliation remain available. New POS collections use Paystack.
Deno.serve((req: Request) => {
  const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return new Response(JSON.stringify({error:"Method not allowed"}),{status:405,headers});
  return new Response(JSON.stringify({success:false,code:"PAYSTACK_REQUIRED",error:"Use Paystack checkout in DogoPOS for digital payments."}),{status:410,headers});
});
