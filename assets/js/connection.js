/* Trusted deployment configuration; no browser-local API URL overrides. */
(function(root){
 'use strict';
 const defaults={supabase_url:'https://uzwomzkzqrpiumtnniik.supabase.co',publishable_key:'sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D',api_url:'https://dogo-pos-api.onrender.com'};
 const cfg=root.DOGO_CONFIG||{};
 const custom=Object.prototype.hasOwnProperty.call(cfg,'supabase_url');
 const u=new URL(custom?cfg.supabase_url:defaults.supabase_url);
 if(u.protocol!=='https:'||!(/^[a-z0-9]+\.supabase\.co$/.test(u.hostname))||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Invalid Supabase origin');
 const key=custom?cfg.publishable_key:defaults.publishable_key;
 if(typeof key!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))throw Error('Public Supabase key required');
 const projectRef=u.hostname.split('.')[0], local=['localhost','127.0.0.1'].includes(root.location.hostname)&&!root.Capacitor;
 const supplied=Object.prototype.hasOwnProperty.call(cfg,'api_url')?cfg.api_url:custom?null:defaults.api_url;
 let apiBase=null;
 if(local&&!custom&&supplied!==null)apiBase='';
 else if(supplied!=null&&supplied!==''){
  const a=new URL(supplied);
  if((a.protocol!=='https:'&&!(local&&a.protocol==='http:'&&['localhost','127.0.0.1'].includes(a.hostname)))||a.username||a.password||a.pathname!=='/'||a.search||a.hash)throw Error('Invalid payment API origin');
  apiBase=a.origin===root.location.origin?'':a.origin;
 }
 let verifiedAt=0;
 async function apiFetch(url,options={}){
  if(apiBase===null)throw Error('Payment API not configured');
  const base=apiBase||root.location.origin;
  const target=new URL(url,base);
  if(target.origin!==base||!/^\/api\/(?:payments\/|scan-invoice$)/.test(target.pathname))throw Error('Untrusted API destination');
  if(Date.now()-verifiedAt>60000){
   const r=await root.fetch(base+'/api/connection',{redirect:'error',cache:'no-store',credentials:'omit'});
   if(!r.ok)throw Error('Payment API connection unavailable');
   const data=await r.json();
   if(data.project_ref!==projectRef||data.contract!==1)throw Error('Payment API and Supabase project mismatch');
   verifiedAt=Date.now();
  }
  return root.fetch(target.href,{...options,redirect:'error',credentials:'omit',cache:'no-store'});
 }
 root.DogoConnection=Object.freeze({supabaseUrl:u.origin,publishableKey:key,projectRef,apiBase,apiFetch,
  cacheKey:name=>projectRef==='uzwomzkzqrpiumtnniik'?name:projectRef+':'+name});
})(window);
