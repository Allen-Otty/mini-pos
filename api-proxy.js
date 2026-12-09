// Fixed upstream; never accept a destination from the caller.
export async function proxyApi(request, env, send = fetch) {
  const url = new URL(request.url);
  if (!/^\/api\/(?:payments(?:\/|$)|scan-invoice$)/.test(url.pathname)) return new Response('Not found',{status:404});
  if (!['GET','HEAD','POST'].includes(request.method)) return new Response('Method not allowed',{status:405});
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return new Response('Forbidden',{status:403});
  if (!env.API_PROXY_SECRET || env.API_PROXY_SECRET.length < 32) return Response.json({error:'API unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
  const target = new URL('https://dogo-pos-api.onrender.com');
  target.pathname = url.pathname;
  target.search = url.search;
  const headers = new Headers({'x-dogo-proxy-secret':env.API_PROXY_SECRET});
  for (const name of ['authorization','content-type','accept','x-paystack-signature','x-kcb-signature','x-buni-signature','x-signature','x-timestamp','x-airtel-signature']) {
    const value=request.headers.get(name); if(value) headers.set(name,value);
  }
  try {
    const upstream=await send(target.toString(),{method:request.method,headers,body:['GET','HEAD'].includes(request.method)?undefined:request.body,redirect:'manual',signal:AbortSignal.timeout(30000)});
    if(upstream.status>=300 && upstream.status<400) throw new Error('Unexpected redirect');
    const responseHeaders=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    for(const name of ['content-type','retry-after']) {const v=upstream.headers.get(name);if(v)responseHeaders.set(name,v);}
    return new Response(upstream.body,{status:upstream.status,headers:responseHeaders});
  } catch {return Response.json({error:'API temporarily unavailable'},{status:502,headers:{'Cache-Control':'no-store'}});}
}
