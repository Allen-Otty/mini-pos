import {ledgerRequest} from './ledger-claims.js';
const required={mpesa:['shortcode','consumer_key','consumer_secret','passkey'],paystack:['secret_key'],kcb:['merchant_code','shared_secret'],airtel:['client_id','client_secret']};
export async function tenantConfig(gateway,business,request=ledgerRequest,env=process.env){
 if(!business||!Object.hasOwn(required,gateway))throw Error('Invalid merchant scope');
 const rows=await request('payment_gateway_settings?'+new URLSearchParams({business_id:'eq.'+business,gateway:'eq.'+gateway,select:'enabled,settings'}));
 const row=rows[0];if(!row?.enabled)throw Error('Merchant gateway disabled');
 const credentials=JSON.parse(env.DOGO_MERCHANT_CREDENTIALS||'{}');
 const secret=Object.hasOwn(credentials,business)&&Object.hasOwn(credentials[business],gateway)?credentials[business][gateway]:null;
 if(!secret||required[gateway].some(k=>typeof secret[k]!=='string'||!secret[k].trim()))throw Error('Merchant credentials unavailable');
 return {...row.settings,...secret,enabled:true,is_production:true,callback_url:'/api/payments/callbacks/'+gateway};
}
