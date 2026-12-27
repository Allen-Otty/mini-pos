import express from 'express';
import {ledgerRequest} from './ledger-claims.js';
import {requireSession} from './auth.js';
import {rateLimit} from './rate-limit.js';
import {pesapalConfig,authenticatePesapal,getPesapalStatus} from './marketplace-pesapal.js';
import {isUuid,normalizePhone,validPesapalRedirect,minorAmount,verifiedPesapalStatus} from './marketplace-core.js';
import {marketPaystackConfig,approvedPaystack,matchingPaystack,submitMarketPaystack,getMarketPaystackStatus,verifiedMarketPaystack,validPaystackRedirect,signedMarketPaystack,paystackReference} from './marketplace-paystack.js';
export const b2bRouter=express.Router();
const enabled=()=>process.env.DOGO_B2B_PAYSTACK_ENABLED==='true';
const safe=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const rpc=(name,data)=>ledgerRequest('rpc/'+name,{method:'POST',body:JSON.stringify(data)});
const query=async(table,where)=>(await ledgerRequest(table+'?'+new URLSearchParams({...where,limit:'1'})))[0];
const one=x=>Array.isArray(x)?x[0]:x;
const config=seller=>pesapalConfig(seller,{DOGO_MARKETPLACE_PESAPAL_MERCHANTS:process.env.DOGO_B2B_PESAPAL_SELLERS,DOGO_MARKETPLACE_PESAPAL_MODE:process.env.DOGO_B2B_PESAPAL_MODE});
const same=(c,a)=>c.account_ref===a.account_ref&&c.notification_id===a.notification_id&&c.is_live===a.is_live;
const guard=(req,res,next)=>enabled()?next():res.status(503).json({error:'Wholesale online payment is not enabled.'});
b2bRouter.use(rateLimit({scope:'b2b-payments',max:120,windowMs:60000}));
const paystackFor=async seller=>{const row=await query('b2b_sellers',{id:'eq.'+seller});if(!row)throw Error('Supplier unavailable');return marketPaystackConfig(row.business_id||seller,process.env.DOGO_MARKETPLACE_PAYSTACK_MODE);};
const callbackFor=a=>{const origin=new URL(process.env.APP_URL);if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('Invalid callback origin');const callback=new URL('/b2b-orders.html',origin);callback.searchParams.set('order',a.order_id||a.id);return callback.href;};
async function reconcile(a,tracking){
 if(a.provider==='paystack'){
  const c=await paystackFor(a.seller_id);if(!matchingPaystack(c,a))throw Error('Original merchant configuration unavailable');
  const v=verifiedMarketPaystack(a,await getMarketPaystackStatus(c,paystackReference(a,"b2b")),"b2b");if(!v)return false;
  if(!a.checkout_id)await rpc('b2b_attach_gateway',{p_attempt:a.id,p_checkout:a.id,p_redirect:null});
  await rpc('b2b_settle_gateway',{p_attempt:a.id,p_checkout:a.id,p_state:v.status,p_amount:Number(a.amount),p_receipt:v.receipt||null});return true;
 }
 const c=config(a.seller_id);if(!same(c,a))throw Error('Original merchant configuration unavailable');
 if(a.checkout_id&&a.checkout_id!==tracking)throw Error('Tracking mismatch');
 const verified=verifiedPesapalStatus(a,await getPesapalStatus(c,await authenticatePesapal(c),tracking));
 if(!verified)return false;
 if(!a.checkout_id)await rpc('b2b_attach_gateway',{p_attempt:a.id,p_checkout:tracking,p_redirect:null});
 await rpc('b2b_settle_gateway',{p_attempt:a.id,p_checkout:tracking,p_state:verified.status,p_amount:Number(a.amount),p_receipt:verified.receipt||null});return true;
}
b2bRouter.post('/pay',guard,requireSession,rateLimit({scope:'b2b-pay',max:6,windowMs:60000}),safe(async(req,res)=>{
 const id=req.body?.order_id,phone=normalizePhone(req.body?.phone);
 if(!isUuid(id)||!phone)return res.status(400).json({error:'Order and valid Kenyan payment contact required'});
 // The service-only claim independently rechecks the caller identity, active grant, business and payable balance.
 const order=await query('b2b_orders',{id:'eq.'+id,buyer_business_id:'eq.'+req.admin.business_id});
 if(!order)return res.status(404).json({error:'Order unavailable'});
 const dest=await query('b2b_payment_destinations',{seller_id:'eq.'+order.seller_id,enabled:'eq.true'});
 let c;
 try{c=await paystackFor(order.seller_id);if(!approvedPaystack(c,dest)||!/^\S+@\S+\.\S+$/.test(req.admin.email||""))throw Error();callbackFor(order);}catch{return res.status(503).json({error:'Verified supplier payment account unavailable'});}
 let a;
 try{a=one(await rpc('b2b_claim_gateway',{p_order:id,p_user:req.admin.id,p_business:req.admin.business_id,p_account:dest.account_ref,p_notification:dest.notification_id,p_live:dest.is_live}));}
 catch{return res.status(409).json({error:'Payment cannot start. Check permission, status, reported payments and outstanding attempts.'});}
 try{if(a.provider!=='paystack'||minorAmount(a.amount)===null)throw Error('Invalid balance');const d=await submitMarketPaystack(c,a,req.admin.email,callbackFor(a),fetch,'b2b');await rpc('b2b_attach_gateway',{p_attempt:a.id,p_checkout:a.id,p_redirect:d.redirect_url});res.json({success:true,payment_url:d.redirect_url,sandbox:!c.is_live});}
 catch{await rpc('b2b_review_gateway',{p_attempt:a.id}).catch(()=>{});res.status(202).json({error:'Payment initiation uncertain. Do not pay again; request status review.'});}
}));
b2bRouter.post('/status',requireSession,rateLimit({scope:'b2b-status',max:10,windowMs:60000}),safe(async(req,res)=>{
 if(!isUuid(req.body?.order_id))return res.status(400).json({error:'Invalid order'});
 // Caller-scoped RPC enforces the B2B authorization; no service role read until it returns an allowed attempt id.
 const r=await fetch(new URL('/rest/v1/rpc/b2b_payment_status',process.env.SUPABASE_URL),{method:'POST',headers:{apikey:process.env.SUPABASE_ANON_KEY,authorization:req.headers.authorization,'content-type':'application/json'},body:JSON.stringify({p_order:req.body.order_id}),signal:AbortSignal.timeout(5000),redirect:'error'});
 if(!r.ok)return res.status(403).json({error:'Status unavailable'});const row=one(await r.json());if(!row)return res.json({status:'none'});
 const a=await query('b2b_payment_attempts',{id:'eq.'+row.id});
 if(a&&(a.checkout_id||a.provider==='paystack')&&['pending','review','success'].includes(a.status))await reconcile(a,a.checkout_id).catch(()=>{});
 const fresh=await query('b2b_payment_attempts',{id:'eq.'+row.id});res.json({status:fresh.status,sandbox:!fresh.is_live,payment_url:fresh.status==='pending'&&(fresh.provider==='paystack'?validPaystackRedirect(fresh.redirect_url):validPesapalRedirect(fresh.redirect_url,fresh.is_live))?fresh.redirect_url:null});
}));
const ipn=safe(async(req,res)=>{
 const data=req.method==='GET'?req.query:req.body,tracking=data?.OrderTrackingId,reference=data?.OrderMerchantReference;
 if(!isUuid(tracking)||!isUuid(reference))return res.status(400).json({error:'Invalid notification'});
 const a=await query('b2b_payment_attempts',{id:'eq.'+reference});if(!a||a.provider==='paystack')return res.status(404).json({error:'Unknown reference'});
 try{const verified=await reconcile(a,tracking);return res.status(verified?200:409).json({orderNotificationType:'IPNCHANGE',orderTrackingId:tracking,orderMerchantReference:reference,status:verified?200:500});}
 catch{return res.status(409).json({error:'Provider verification pending'});}
});
b2bRouter.get('/ipn',ipn);b2bRouter.post('/ipn',ipn);

export async function b2bPaystackWebhook(req,res){
 const ref=req.body?.data?.reference,id=typeof ref==='string'&&ref.startsWith('b2b-')?ref.slice(4):null;
 if(!isUuid(id))return res.status(400).json({error:'Invalid notification'});
 const a=await query('b2b_payment_attempts',{id:'eq.'+id,provider:'eq.paystack'});if(!a)return res.status(404).json({error:'Unknown reference'});
 try{const c=await paystackFor(a.seller_id);if(!matchingPaystack(c,a)||!signedMarketPaystack(c,req.rawBody,req.headers['x-paystack-signature']))return res.status(403).json({error:'Invalid signature'});
 if(a.status==='initiating')await rpc('b2b_review_gateway',{p_attempt:a.id});
 await reconcile(a,a.checkout_id);return res.json({success:true});}catch{return res.status(503).json({error:'Verification pending'});}
}
