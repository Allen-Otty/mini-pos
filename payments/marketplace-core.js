import crypto from 'node:crypto';
export const isUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
export const validToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const tokenHash=v=>crypto.createHash('sha256').update(v).digest('hex');
export function normalizePhone(v){const match=typeof v==='string'&&v.trim().match(/^(?:\+?254|0)?([17][0-9]{8})$/);return match?'254'+match[1]:null;}
export function sanitizeOrder(body){
 const slug=body?.slug, token=body?.token, customer=typeof body?.customer==='string'?body.customer.trim():'', phone=normalizePhone(body?.phone), fulfillment=body?.fulfillment, address=typeof body?.address==='string'?body.address.trim():'', items=body?.items;
 if(typeof slug!=='string'||!/^[a-z0-9][a-z0-9-]{2,62}$/.test(slug)||!validToken(token)||!customer||customer.length>100||!phone||!['pickup','delivery'].includes(fulfillment)||address.length>400||(fulfillment==='delivery'&&address.length<3)||!Array.isArray(items)||items.length<1||items.length>25)throw Error('Invalid order');
 const ids=new Set();
 const normalized=items.map(i=>{if(!isUuid(i?.product_id)||!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>99||ids.has(i.product_id.toLowerCase()))throw Error('Invalid item');ids.add(i.product_id.toLowerCase());return {product_id:i.product_id.toLowerCase(),quantity:i.quantity};}).sort((a,b)=>a.product_id.localeCompare(b.product_id));
 return {slug,token,customer,phone,fulfillment,address:fulfillment==='delivery'?address:'',items:normalized};
}
export function shopperView(o){return {id:o.id,store_name:o.store_name,status:o.status,items:o.items,subtotal:o.subtotal,delivery_fee:o.delivery_fee,voucher_discount:o.voucher_discount||0,total:o.total,fulfillment:o.fulfillment,receipt:o.receipt,created_at:o.created_at,updated_at:o.updated_at,events:o.events||[]};}
export function merchantView(o){return {...shopperView(o),stock_state:o.stock_state,customer_name:o.customer_name,phone:o.phone,address:o.address};}
const transitions={received:['declined'],awaiting_payment:['declined'],paid:['preparing'],preparing:['ready_for_pickup','out_for_delivery'],ready_for_pickup:['completed'],out_for_delivery:['completed']};
export function canTransition(o,next){return (transitions[o.status]||[]).includes(next)&&!(next==='ready_for_pickup'&&o.fulfillment!=='pickup')&&!(next==='out_for_delivery'&&o.fulfillment!=='delivery');}
export function minorAmount(value){
 const text=String(value);if(!/^\d+(?:\.\d{1,2})?$/.test(text))return null;
 const [whole,frac='']=text.split('.');const n=Number(whole)*100+Number(frac.padEnd(2,'0'));return Number.isSafeInteger(n)?n:null;
}
export function verifiedPesapalStatus(attempt,response){
 if(!response || String(response.status)!=='200' || response.merchant_reference!==attempt.id || response.currency!=='KES' || minorAmount(response.amount)!==minorAmount(attempt.amount) || minorAmount(attempt.amount)===null)return null;
 const code=String(response.status_code), desc=String(response.payment_status_description).toUpperCase();
 if(code==='1'&&desc==='COMPLETED'&&typeof response.confirmation_code==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(response.confirmation_code))return {status:'success',receipt:response.confirmation_code};
 if(code==='2'&&desc==='FAILED')return {status:'failed'};
 if(code==='3'&&desc==='REVERSED')return {status:'reversed'};
 return null;
}
export function validPesapalRedirect(url,isLive){try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&u.port===''&&u.hostname===(isLive?'pay.pesapal.com':'cybqa.pesapal.com');}catch{return false;}}
