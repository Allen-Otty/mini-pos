/* Non-authoritative device database; no tokens, payment receipts or balances.
 * Scope includes backend project, tenant, cashier. Server validates all sales.
 * Existing offline queue remains unchanged; storage failures cannot clear it.
 */
(function(root){
 const MAX_AGE_MS=12*60*60*1000, DB='dogopos-catalog-v1', STORE='snapshots';
 const fields=['id','business_id','code','name','category','price','vat_rate','stock','reorder_level','unit','photo_url','barcode','price_breaks','archived','track_serials','track_lots','generic_name','item_type'];
 const scope=(project,business,user)=>JSON.stringify([project,business,user]);
 function clean(rows,business){if(!Array.isArray(rows)||rows.some(p=>p.business_id!==business||typeof p.id!=='string'))throw Error('Invalid tenant catalogue');return rows.map(p=>Object.fromEntries(fields.filter(k=>k in p).map(k=>[k,p[k]])));}
 function db(){
  return new Promise((resolve,reject)=>{
   if(!root.indexedDB)return reject(Error('IndexedDB unavailable'));
   const r=root.indexedDB.open(DB,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE);};
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Local database blocked'));
  });
 }
 async function op(key,write,value){
  const d=await db();try{return await new Promise((resolve,reject)=>{
   const tx=d.transaction(STORE,write?'readwrite':'readonly');let result;
   const r=write?tx.objectStore(STORE).put(value,key):tx.objectStore(STORE).get(key);
   r.onsuccess=()=>{result=r.result;};tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('Catalogue transaction aborted'));tx.onerror=()=>reject(tx.error||Error('Catalogue transaction failed'));
  });}finally{d.close();}
 }
 function valid(record,key,business,now=Date.now()){
  if(!record||record.key!==key||!Number.isFinite(record.at)||record.at>now||now-record.at>MAX_AGE_MS)return null;
  try{return clean(record.rows,business);}catch{return null;}
 }
 function create(ctx){
  const business=ctx.businessId,user=ctx.profile.id,key=scope(root.DogoConnection.projectRef,business,user);
  const fallback='dogo_catalog_snapshot:'+key;
  const allowed=()=>ctx.hasFeature('offlineStorage');
  return {
   async read(){
    if(!allowed())return null;
    let r=null;try{r=await op(key,false);}catch{}
    let legacy=null;try{legacy=JSON.parse(root.localStorage.getItem(fallback)||'null');}catch{}
    // Newer fallback may be the last successful write after an IDB failure.
    if(legacy&&(!r||legacy.at>r.at))r=legacy;
    return valid(r,key,business);
   },
   async write(rows){
    if(!allowed())return false;
    const record={key,at:Date.now(),rows:clean(rows,business)};
    try{await op(key,true,record);try{root.localStorage.removeItem(fallback);}catch{}return true;}
    catch{try{root.localStorage.setItem(fallback,JSON.stringify(record));return true;}catch{return false;}}
   }
  };
 }
 async function fetchCatalog(sb,business){
  const rows=[],size=500;
  // Deterministic ID order, explicit tenant scope, never silently truncate at PostgREST's row cap.
  let cursor=null;
  for(let page=0;page<2000;page++){
   let query=sb.from('products').select(fields.join(',')).eq('business_id',business).order('id').limit(size);
   if(cursor!==null)query=query.gt('id',cursor);
   const r=await query;
   if(r.error)return {error:r.error,data:null};
   const batch=r.data||[];
   if(batch.length&&batch[batch.length-1].id===cursor)return {error:{message:'Catalogue pagination did not advance'},data:null};
   rows.push(...batch);
   if(batch.length<size)return {data:clean(rows,business).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))||a.id.localeCompare(b.id))};
   cursor=batch[batch.length-1].id;
  }
  return {error:{message:'Catalogue exceeds supported device size; contact support'},data:null};
 }
 root.DogoCatalogCache=Object.freeze({create,fetchCatalog,scope,valid,MAX_AGE_MS});
})(window);
