import {ledgerRequest} from './ledger-claims.js';
import {tenantConfig} from './tenant-config.js';
const gateways=['mpesa','kcb','paystack','airtel'];
const supported=new Set(['paystack']);
export function paystackLiveCredential(business,env=process.env){
  try {
    const tenants=JSON.parse(env.DOGO_MERCHANT_CREDENTIALS||'{}');
    return Object.hasOwn(tenants,business)&&typeof tenants[business]?.paystack?.secret_key==='string'&&
      /^sk_live_[A-Za-z0-9]+$/.test(tenants[business].paystack.secret_key)&&
      !Object.entries(tenants).some(([id,v])=>id!==business&&v?.paystack?.secret_key===tenants[business].paystack.secret_key);
  } catch {return false;}
}
export async function listTenantSettings(business,request=ledgerRequest,env=process.env){
 if(!business)throw Error('Missing tenant');
 const rows=await request('payment_gateway_settings?'+new URLSearchParams({business_id:'eq.'+business,select:'gateway,enabled'}));
 const mpesa=await tenantConfig('mpesa',business,request,env).catch(()=>null);
 return gateways.map(gateway=>{
   const enabled=rows.some(r=>r.gateway===gateway&&r.enabled===true)||(gateway==='mpesa'&&!!mpesa);
   const configured=gateway==='mpesa'?!!mpesa:gateway==='paystack'?paystackLiveCredential(business,env):false;
   const is_production=gateway==='mpesa'?!!mpesa?.is_production&&mpesa.shortcode!=='174379':gateway==='paystack'&&configured;
   return {gateway,enabled,configured,is_production,supported:supported.has(gateway),ready:supported.has(gateway)&&enabled&&configured&&is_production};
 });
}
export async function saveTenantSettings(business,gateway,body,request=ledgerRequest,env=process.env){
 if(!business||!gateways.includes(gateway)||typeof body?.enabled!=='boolean')throw Error('Invalid gateway settings');
 if(body.enabled&&(!supported.has(gateway)||(gateway==='paystack'&&!paystackLiveCredential(business,env))))throw Error('Gateway is not ready for live payments');
 await request('rpc/set_tenant_gateway_enabled',{method:'POST',body:JSON.stringify({p_business:business,p_gateway:gateway,p_enabled:body.enabled})});
 return {gateway,enabled:body.enabled,is_production:true};
}
