import express from 'express';
import { ledgerRequest, fingerprint } from './ledger-claims.js';
import { pesapalConfig, authenticatePesapal, getPesapalStatus } from './marketplace-pesapal.js';
import {marketPaystackConfig,approvedPaystack,matchingPaystack,submitMarketPaystack,getMarketPaystackStatus,verifiedMarketPaystack,validPaystackRedirect,signedMarketPaystack,paystackReference} from './marketplace-paystack.js';
import { requireBusinessAdmin, requireBuyer } from './auth.js';
import { rateLimit } from './rate-limit.js';
import { isUuid, validToken, tokenHash, sanitizeOrder, shopperView, merchantView, canTransition, minorAmount, verifiedPesapalStatus, validPesapalRedirect } from './marketplace-core.js';

const api=express.Router();
export const marketplaceRouter=api;
const enabled=()=>process.env.DOGO_MARKETPLACE_CHECKOUT_ENABLED==='true';
const payEnabled=()=>process.env.DOGO_MARKETPLACE_PAYSTACK_ENABLED==='true';
const safe=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const respond=(res,status,error)=>res.status(status).json({success:false,error});
const rpc=(name,body)=>ledgerRequest('rpc/'+name,{method:'POST',body:JSON.stringify(body)});
const query=(table,filters)=>ledgerRequest(table+'?'+new URLSearchParams(filters));
const first=async(table,filters)=>(await query(table,{...filters,limit:'1'}))[0];
const patch=(table,filters,body)=>ledgerRequest(table+'?'+new URLSearchParams(filters),{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(body)});
const one=x=>Array.isArray(x)?x[0]:x;
const timestamp=()=>new Date().toISOString();
export const buyerHash=(id,token)=>tokenHash('buyer:'+id+':'+token);
const orderByToken=(id,token)=>validToken(token)?first('marketplace_orders',{token_hash:'eq.'+buyerHash(id,token)}):null;
const orderById=id=>first('marketplace_orders',{id:'eq.'+id});
const attemptFor=id=>first('marketplace_payment_attempts',{order_id:'eq.'+id});
const configFor=business=>pesapalConfig(business);
const paystackFor=business=>marketPaystackConfig(business,process.env.DOGO_MARKETPLACE_PAYSTACK_MODE);
const destinationFor=business=>first('marketplace_payment_destinations',{business_id:'eq.'+business,enabled:'eq.true'});
const activeBusiness=async business=>!!await first('businesses',{id:'eq.'+business,active:'eq.true',select:'id'});
const tokenKey=req=>validToken(req.body?.token)?tokenHash(req.body.token):'invalid';
const ipLimit=(scope,max,windowMs=60000)=>rateLimit({scope:'market-'+scope,max,windowMs});
const tokenLimit=(scope,max,windowMs=60000)=>rateLimit({scope:'market-token-'+scope,max,windowMs,keyFn:tokenKey});
api.use(ipLimit('global',600));
const guard=(req,res,next)=>enabled()?next():res.status(503).json({
 success:false,submitted:false,error:'Online checkout is unavailable. Your basket is saved. Contact the shop to order.'
});
const admin=async(req,res,next)=>{try{if(!await activeBusiness(req.admin.business_id))return respond(res,403,'Business unavailable');next();}catch(e){next(e);}};

// Merchant-only diagnosis, independent of the POS gateway switch. No secrets or provider calls.
api.get('/merchant/readiness',requireBusinessAdmin,admin,ipLimit('readiness',30),safe(async(req,res)=>{
 const business=req.admin.business_id;
 const report=state=>res.set('Cache-Control','no-store').json({success:true,state});
 if(!enabled())return report('catalogue');
 let destination;
 try{
   await query('marketplace_orders',{business_id:'eq.'+business,select:'id,buyer_id,stock_state,branch_id',limit:'1'});
   destination=await destinationFor(business);
   await query('marketplace_payment_attempts',{business_id:'eq.'+business,select:'id,provider',limit:'1'});
 }catch(e){
   if(['PGRST205','PGRST204','42P01','42703'].includes(e.code))return report('schema');
   throw e;
 }
 if(!payEnabled())return report('orders');
 if(!destination)return report('destination');
 try{
   const config=paystackFor(business);
   if(!approvedPaystack(config,destination))return report('mismatch');
   const origin=new URL(process.env.APP_URL);
   if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)return report('configuration');
   return report(config.is_live?'live':'sandbox');
 }catch{return report('configuration');}
}));

api.post('/orders',requireBuyer,guard,ipLimit('order',30),tokenLimit('create',4),safe(async(req,res)=>{
 let x;try{x=sanitizeOrder(req.body);}catch{return res.status(400).json({success:false,submitted:false,error:'Please check your order details.'});}
 try{
  const {token,...request}=x;
  const args={p_slug:x.slug,p_token_hash:buyerHash(req.buyerId,token),p_request_hash:fingerprint(request),p_customer:x.customer,p_phone:x.phone,p_fulfillment:x.fulfillment,p_address:x.address,p_items:x.items};
  let result;
  try {
    result=one(await rpc('market_buyer_order',{...args,p_buyer:req.buyerId}));
  } catch(error) {
    // Before the account migration only. Never retry an ambiguous failure using a different RPC.
    if(error.code!=='PGRST202')throw error;
    result=one(await rpc('marketplace_create_order',args));
    if(!result.buyer_id){
      const [bound]=await patch('marketplace_orders',{id:'eq.'+result.id,buyer_id:'is.null'},{buyer_id:req.buyerId});
      result=bound||await orderByToken(req.buyerId,token);
    }
  }
  if(result?.buyer_id!==req.buyerId)throw Error('Buyer binding failed');
  return res.json({success:true,order:shopperView(result)});
 }catch(e){return respond(res,e.code==='P0001'||e.code==='22P02'?409:503,'Order could not be placed. Check stock and store availability, then recover or retry with the same tracking code.');}
}));

api.get('/orders/mine',requireBuyer,ipLimit('mine',120),safe(async(req,res)=>{
 const page=Math.min(200,Math.max(0,parseInt(req.query.page||'0',10)||0));
 const rows=await query('marketplace_orders',{buyer_id:'eq.'+req.buyerId,order:'created_at.desc,id.desc',limit:'25',offset:String(page*25)});
 return res.json({success:true,orders:rows.map(shopperView),more:rows.length===25});
}));

const issueView=i=>({id:i.id,order_id:i.order_id,kind:i.kind,message:i.message,status:i.status,response:i.response,history:i.history,created_at:i.created_at});
api.post('/reviews',requireBuyer,ipLimit('review',20),safe(async(req,res)=>{
 const {token,order_id,product_id,rating,comment=''}=req.body||{};
 const order=isUuid(order_id)
   ?await first('marketplace_orders',{id:'eq.'+order_id,buyer_id:'eq.'+req.buyerId})
   :await orderByToken(req.buyerId,token);
 if(!isUuid(product_id)||!order||order.buyer_id!==req.buyerId||order.status!=='completed'||!order.items.some(i=>i.product_id===product_id))return res.status(403).json({success:false,error:'Only completed orders can be reviewed'});
 if(!Number.isInteger(rating)||rating<1||rating>5)return res.status(400).json({success:false,error:'Choose 1 to 5 stars'});
 await rpc('marketplace_save_review',{p_order:order.id,p_product:product_id,p_rating:rating,p_comment:String(comment).slice(0,500)});
 res.json({success:true});
}));
api.get('/issues/mine',requireBuyer,ipLimit('issues',120),safe(async(req,res)=>{
 const rows=await query('marketplace_order_issues',{buyer_id:'eq.'+req.buyerId,order:'created_at.desc',limit:'50'});
 return res.json({success:true,issues:rows.map(issueView)});
}));
api.post('/issues',requireBuyer,ipLimit('issue-create',10),safe(async(req,res)=>{
 const {order_id,kind}=req.body||{},message=String(req.body?.message||'').trim();
 if(!isUuid(order_id)||!['complaint','return','refund'].includes(kind)||message.length<10||message.length>1000)return respond(res,400,'Describe the problem in at least 10 characters.');
 const o=await first('marketplace_orders',{id:'eq.'+order_id,buyer_id:'eq.'+req.buyerId});
 if(!o)return respond(res,404,'Order not found.');
 try{
  const row=one(await ledgerRequest('marketplace_order_issues',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({order_id:o.id,business_id:o.business_id,buyer_id:req.buyerId,kind,message})}));
  return res.json({success:true,issue:issueView(row)});
 }catch{return respond(res,409,'Could not submit. This order may already have an open request.');}
}));
api.post('/issues/escalate',requireBuyer,ipLimit('issue-escalate',10),safe(async(req,res)=>{
 if(!isUuid(req.body?.id))return respond(res,400,'Invalid request.');
 const [row]=await patch('marketplace_order_issues',{id:'eq.'+req.body.id,buyer_id:'eq.'+req.buyerId,status:'in.(open,accepted,rejected)'},{status:'escalated'});
 return row?res.json({success:true,issue:issueView(row)}):respond(res,409,'This request cannot be escalated.');
}));
api.get('/merchant/issues',requireBusinessAdmin,admin,ipLimit('merchant-issues',120),safe(async(req,res)=>{
 const rows=await query('marketplace_order_issues',{business_id:'eq.'+req.admin.business_id,order:'created_at.desc',limit:'50'});
 return res.json({success:true,issues:rows.map(issueView)});
}));
api.post('/merchant/issues',requireBusinessAdmin,admin,ipLimit('merchant-issue-update',60),safe(async(req,res)=>{
 const {id,status}=req.body||{},response=String(req.body?.response||'').trim();
 if(!isUuid(id)||!['accepted','rejected','resolved'].includes(status)||response.length<5||response.length>1000)return respond(res,400,'Write a short response to the customer.');
 // Escalated requests belong to the platform; a merchant cannot close them.
 const [row]=await patch('marketplace_order_issues',{id:'eq.'+id,business_id:'eq.'+req.admin.business_id,status:'in.(open,accepted)'},{status,response});
 return row?res.json({success:true,issue:issueView(row)}):respond(res,409,'This request can no longer be changed here.');
}));

async function reviewAttempt(a){
 await patch('marketplace_payment_attempts',{id:'eq.'+a.id,status:'in.(initiating,pending)'},{status:'review',updated_at:timestamp()});
 await patch('marketplace_orders',{id:'eq.'+a.order_id,status:'eq.payment_pending'},{status:'payment_review',updated_at:timestamp()});
}
async function reconcile(a){
 if(!a||!['pending','review','success'].includes(a.status))return;
 if(a.provider==='paystack'){
  const c=paystackFor(a.business_id);if(!matchingPaystack(c,a))return;
  const v=verifiedMarketPaystack(a,await getMarketPaystackStatus(c,paystackReference(a)));
  if(!v)throw Error('Payment verification pending');
  if(!a.checkout_id){const [bound]=await patch('marketplace_payment_attempts',{id:'eq.'+a.id,checkout_id:'is.null',status:'in.(initiating,review)'},{checkout_id:a.id,status:'pending',updated_at:timestamp()});a=bound||await first('marketplace_payment_attempts',{id:'eq.'+a.id,checkout_id:'eq.'+a.id});if(!a)return;}
  if(v.status==='success'&&a.status!=='success'){
    const settled=await rpc('marketplace_settle_payment',{p_attempt:a.id,p_checkout:a.id,p_receipt:v.receipt,p_amount:Number(a.amount)});
    if(settled!==true)throw Error('Payment settlement pending');
  }
  else if(v.status==='failed'||v.status==='reversed')await rpc('marketplace_terminal_payment',{p_attempt:a.id,p_checkout:a.id,p_status:v.status});
  return;
 }
 if(!a.checkout_id)return;
 const config=configFor(a.business_id);
 // Keep the original, verified merchant account binding even after onboarding changes.
 if(config.account_ref!==a.account_ref||config.is_live!==a.is_live||config.notification_id!==a.notification_id)return;
 const token=await authenticatePesapal(config);
 const q=await getPesapalStatus(config,token,a.checkout_id);
 const verified=verifiedPesapalStatus(a,q);
 if(!verified)return;
 if(verified.status==='success'&&a.status!=='success'){
  await rpc('marketplace_settle_payment',{p_attempt:a.id,p_checkout:a.checkout_id,p_receipt:verified.receipt,p_amount:Number(a.amount)});
 }else if(verified.status==='failed'||verified.status==='reversed'){
  await rpc('marketplace_terminal_payment',{p_attempt:a.id,p_checkout:a.checkout_id,p_status:verified.status});
 }
}
api.post('/track',requireBuyer,ipLimit('track',180),tokenLimit('track',6),safe(async(req,res)=>{
 const order=await orderByToken(req.buyerId,req.body?.token);
 if(!order)return respond(res,404,'Order not found.');
 // Status query on demand, bounded by rate limits; no duplicate prompt.
 if(['payment_pending','payment_review'].includes(order.status)){
  const a=await attemptFor(order.id);
  if(a&&(a.checkout_id||a.provider==='paystack')){
   // Compare-and-set a polling lease to avoid simultaneous provider queries.
   const now=Date.now();
   if(now-Date.parse(a.updated_at)>20000){
    const claimed=await patch('marketplace_payment_attempts',{id:'eq.'+a.id,updated_at:'eq.'+a.updated_at,status:'in.(pending,review)'},{updated_at:timestamp()});
    if(claimed.length)try{await reconcile(claimed[0]);}catch{/* provider unavailable: payment remains unresolved */}
   }
  }
 }
 const fresh=await orderById(order.id),a=await attemptFor(order.id);
 const redirect= fresh.status==='payment_pending'&&a?.status==='pending'&&(a.provider==='paystack'?validPaystackRedirect(a.redirect_url):validPesapalRedirect(a.redirect_url,a.is_live))?a.redirect_url:null;
 return res.json({success:true,order:shopperView(fresh),payment_url:redirect});
}));

api.post('/pay',requireBuyer,guard,ipLimit('pay',20),tokenLimit('pay',3),safe(async(req,res)=>{
 if(!payEnabled())return respond(res,503,'Online payment is not enabled yet.');
 const order=await orderByToken(req.buyerId,req.body?.token);
 if(!order)return respond(res,404,'Order not found.');
 if(order.status!=='awaiting_payment')return respond(res,409,'Order is not awaiting payment. Check tracking.');
 if(minorAmount(order.total)===null||minorAmount(order.total)<100)return respond(res,409,'Invalid payable total.');
 let dest,config,origin;
 try{
   origin=new URL(process.env.APP_URL);if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)return respond(res,503,'Payment service unavailable.');
   dest=await destinationFor(order.business_id);config=paystackFor(order.business_id);
   if(!approvedPaystack(config,dest))return respond(res,503,'Merchant Paystack account has not been verified.');
   if(typeof req.buyerEmail!=='string'||!/^\S+@\S+\.\S+$/.test(req.buyerEmail))return respond(res,400,'A verified Dogo ID email is required for Paystack.');
 }catch{return respond(res,503,'Merchant payment service unavailable.');}
 let a;
 try{a=one(await rpc('marketplace_claim_payment',{p_order:order.id,p_token_hash:buyerHash(req.buyerId,req.body.token),p_account_ref:dest.account_ref,p_notification_id:dest.notification_id,p_is_live:dest.is_live}));}
 catch{return respond(res,409,'Payment cannot start. Refresh tracking and verify inventory with the merchant.');}
 try{
  if(a.provider!=='paystack')throw Error('Invalid provider binding');
  const d=await submitMarketPaystack(config,a,req.buyerEmail,new URL('/marketplace-order.html',origin).href);
  const changed=await patch('marketplace_payment_attempts',{id:'eq.'+a.id,status:'eq.initiating'},{status:'pending',checkout_id:a.id,redirect_url:d.redirect_url,updated_at:timestamp()});
  if(!changed.length){const recovered=await first('marketplace_payment_attempts',{id:'eq.'+a.id});if(recovered?.checkout_id!==a.id)throw Error('Payment acknowledgement not saved');}
  return res.json({success:true,order:shopperView(await orderById(order.id)),payment_url:d.redirect_url,message:config.is_live?'Continue to Paystack to pay securely.':'SANDBOX: test payment only.'});
 }catch{
  await reviewAttempt(a).catch(()=>{});
  return res.status(202).json({success:false,error:'Payment initiation is uncertain. Do not create another payment. Check tracking or contact your merchant.'});
 }
}));

// Callback notifications do not establish status; query Pesapal on the original
// account using stored IDs. No browser/notification payload can confirm an order.
async function ipn(req,res){
 const data=req.method==='GET'?req.query:req.body;
 const tracking=data?.OrderTrackingId,reference=data?.OrderMerchantReference;
 if(!isUuid(tracking)||!isUuid(reference))return respond(res,400,'Invalid notification');
 let a=await first('marketplace_payment_attempts',{id:'eq.'+reference});
 if(!a||a.provider==='paystack'||(a.checkout_id&&a.checkout_id!==tracking))return res.status(409).json({orderNotificationType:'IPNCHANGE',orderTrackingId:tracking,orderMerchantReference:reference,status:500});
 try{
  if(!a.checkout_id){
   // Recover a response lost in transit only when the provider independently
   // confirms this attempt/reference and exact amount under the original account.
   const c=configFor(a.business_id);
   if(c.account_ref!==a.account_ref||c.notification_id!==a.notification_id||c.is_live!==a.is_live)throw Error('Account mismatch');
   const v=await getPesapalStatus(c,await authenticatePesapal(c),tracking);
   if(!verifiedPesapalStatus(a,v))throw Error('Payment evidence unavailable');
   const [bound]=await patch('marketplace_payment_attempts',{id:'eq.'+a.id,checkout_id:'is.null',status:'in.(initiating,review)'},{checkout_id:tracking,status:'pending',updated_at:timestamp()});
   a=bound||await first('marketplace_payment_attempts',{id:'eq.'+reference,checkout_id:'eq.'+tracking});
   if(!a)throw Error('Tracking conflict');
  }
  await reconcile(a);
 }
 catch{return res.status(503).json({orderNotificationType:'IPNCHANGE',orderTrackingId:tracking,orderMerchantReference:reference,status:500});}
 return res.json({orderNotificationType:'IPNCHANGE',orderTrackingId:tracking,orderMerchantReference:reference,status:200});
}
export async function marketplacePaystackWebhook(req,res){
 const ref=req.body?.data?.reference,reference=typeof ref==='string'&&ref.startsWith('market-')?ref.slice(7):null;if(!isUuid(reference))return respond(res,400,'Invalid notification');
 const a=await first('marketplace_payment_attempts',{id:'eq.'+reference,provider:'eq.paystack'});if(!a)return respond(res,404,'Unknown reference');
 try{const c=paystackFor(a.business_id);if(!matchingPaystack(c,a)||!signedMarketPaystack(c,req.rawBody,req.headers['x-paystack-signature']))return respond(res,403,'Invalid notification signature');
 if(a.status==='initiating'){await reviewAttempt(a);a.status='review';}
 await reconcile(a);return res.json({success:true});}catch{return respond(res,503,'Verification pending');}
}
api.post('/callbacks/paystack',ipLimit('paystack-callback',300),safe(marketplacePaystackWebhook));
api.post('/callbacks/pesapal',ipLimit('callback',300),safe(ipn));
api.get('/callbacks/pesapal',ipLimit('callback-get',300),safe(ipn));

api.get('/merchant/orders',requireBusinessAdmin,admin,ipLimit('merchant',120),safe(async(req,res)=>{
 const page=Math.min(200,Math.max(0,parseInt(req.query.page||'0',10)||0));
 const rows=await query('marketplace_orders',{business_id:'eq.'+req.admin.business_id,order:'created_at.desc,id.desc',limit:'25',offset:String(page*25)});
 return res.json({success:true,orders:rows.map(merchantView),more:rows.length===25});
}));
api.post('/merchant/confirm',requireBusinessAdmin,admin,ipLimit('merchant-confirm',60),safe(async(req,res)=>{
 const {id,delivery_fee,quotes}=req.body||{};
 if(!isUuid(id)||typeof delivery_fee!=='number'||!Number.isFinite(delivery_fee)||!quotes||Array.isArray(quotes)||typeof quotes!=='object')return respond(res,400,'Invalid quotation.');
 try{
  const row=one(await rpc('marketplace_confirm_order',{p_order:id,p_business:req.admin.business_id,p_delivery_fee:delivery_fee,p_quotes:quotes}));
  return res.json({success:true,order:merchantView(row)});
 }catch{return respond(res,409,'Cannot confirm order. Check availability, quotes and total.');}
}));
api.post('/merchant/advance',requireBusinessAdmin,admin,ipLimit('merchant-advance',60),safe(async(req,res)=>{
 const {id,status}=req.body||{};
 if(!isUuid(id)||typeof status!=='string')return respond(res,400,'Invalid update.');
 const o=await first('marketplace_orders',{id:'eq.'+id,business_id:'eq.'+req.admin.business_id});
 if(!o||!canTransition(o,status))return respond(res,409,'This order cannot move to that status.');
 const [changed]=await patch('marketplace_orders',{id:'eq.'+id,business_id:'eq.'+req.admin.business_id,status:'eq.'+o.status},{status,updated_at:timestamp()});
 if(!changed)return respond(res,409,'Order changed; refresh and retry.');
 res.json({success:true,order:merchantView(changed)});
}));
