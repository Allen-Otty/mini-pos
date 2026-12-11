(function(root){
 async function reserve(storage,scope,body,cryptoApi=root.crypto){
   const bytes=await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
   const fingerprint=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
   const slot='dogo_payment_attempt_v2_'+scope;
   const existing=JSON.parse(storage.getItem(slot)||'null');
   if(existing){
     if(existing.fingerprint!==fingerprint) throw Error('An unresolved payment attempt exists. Reconcile it before starting another payment.');
     return existing.key;
   }
   const key=cryptoApi.randomUUID();
   storage.setItem(slot,JSON.stringify({fingerprint,key}));
   return key;
 }
 function clear(storage,scope,key){
   if(key && pending(storage,scope)?.key!==key) return;
   storage.removeItem('dogo_payment_attempt_v2_'+scope);
 }
 function pending(storage,scope){return JSON.parse(storage.getItem('dogo_payment_attempt_v2_'+scope)||'null');}
 root.DogoPaymentAttempt={reserve,clear,pending};
})(globalThis);
