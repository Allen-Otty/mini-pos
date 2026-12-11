import {ledgerRequest} from './ledger-claims.js';
const gateways=['mpesa','kcb','paystack','airtel'];
export async function listTenantSettings(business,request=ledgerRequest){
 if(!business)throw Error('Missing tenant');
 const rows=await request('payment_gateway_settings?'+new URLSearchParams({business_id:'eq.'+business,select:'gateway,enabled'}));
 return gateways.map(gateway=>({gateway,enabled:rows.some(r=>r.gateway===gateway&&r.enabled===true),is_production:true}));
}
export async function saveTenantSettings(business,gateway,body,request=ledgerRequest){
 if(!business||!gateways.includes(gateway)||typeof body?.enabled!=='boolean')throw Error('Invalid gateway settings');
 await request('rpc/set_tenant_gateway_enabled',{method:'POST',body:JSON.stringify({p_business:business,p_gateway:gateway,p_enabled:body.enabled})});
 return {gateway,enabled:body.enabled,is_production:true};
}
