export const SECRET_FIELDS = ['daraja_consumer_key','daraja_consumer_secret','daraja_passkey','paystack_secret_key','telegram_bot_token'];
const PUBLIC_FIELDS = ['id','mpesa_mode','mpesa_till','mpesa_paybill','mpesa_account_name','mpesa_phone','daraja_env','bank_name','bank_account_name','bank_account_number','paystack_public_key','alert_whatsapp','alert_telegram','price_core','price_control','price_core_group','price_control_group','telegram_bot_username','ga_measurement_id','broadcast_active','broadcast_type','broadcast_title','broadcast_message','updated_at','require_email_verification'];
const BOOLEAN_FIELDS = new Set(['broadcast_active','require_email_verification']);
const READ_ONLY = new Set(['id','updated_at']);

function checked(result){if(result.error)throw Error('Platform settings service is unavailable');return result.data;}
async function rawSettings(admin){return checked(await admin.from('platform_settings').select('*').eq('id',true).maybeSingle())||{};}
export function settingsResponse(row){
 return {settings:Object.fromEntries(PUBLIC_FIELDS.filter(k=>Object.hasOwn(row,k)).map(k=>[k,row[k]])),credential_status:Object.fromEntries(SECRET_FIELDS.map(k=>[k,typeof row[k]==='string'&&row[k].length>0]))};
}
export async function readPlatformSettings(admin){return settingsResponse(await rawSettings(admin));}
export async function savePlatformSettings(admin,input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid settings');
 const patch={};
 for(const [key,value] of Object.entries(input)){
  if(READ_ONLY.has(key))continue;
  if(!PUBLIC_FIELDS.includes(key)&&!SECRET_FIELDS.includes(key))throw Error('Unsupported settings field');
  if(SECRET_FIELDS.includes(key)){
   if(value==null||value==='')continue; // Blank password fields preserve stored credentials.
   if(typeof value!=='string'||value.length>2048)throw Error('Invalid credential');
   if(key==='paystack_secret_key'&&!value.startsWith('sk_test_'))throw Error('Use Paystack test credentials only');
  }else if(BOOLEAN_FIELDS.has(key)){
   if(typeof value!=='boolean')throw Error('Invalid settings value');
  }else if(key.startsWith('price_')){
   if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('Invalid settings value');
  }else if(value!==null&&(typeof value!=='string'||value.length>4000))throw Error('Invalid settings value');
  patch[key]=value;
 }
 const row=checked(await admin.from('platform_settings').upsert({id:true,...patch},{onConflict:'id'}).select('*').single());
 return settingsResponse(row||{});
}
export async function linkedAdminChat(admin,userId){
 const links=checked(await admin.from('admin_bot_links').select('chat_id,tg_username,created_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(1))||[];
 const link=links[0];return {chat:link?{id:String(link.chat_id),username:link.tg_username||'',title:link.tg_username||'Linked admin'}:null};
}
export async function telegramRequest(admin,userId,payload,fetcher=fetch){
 const method=payload?.method;
 if(method==='sendMessage')return {ok:false,description:'Outbound Telegram notifications are paused pending explicit data-sharing approval'};
 if(!['getMe','getUpdates'].includes(method))throw Error('Unsupported bot operation');
 const cfg=await rawSettings(admin);
 const token=typeof payload.token==='string'&&payload.token.trim()?payload.token.trim():cfg.telegram_bot_token;
 if(typeof token!=='string'||!/^\d{5,20}:[A-Za-z0-9_-]{20,160}$/.test(token))throw Error('Configure the bot token on the server first');
 let params={},chatIds;
 if(method==='getUpdates'){
  const links=checked(await admin.from('admin_bot_links').select('chat_id').eq('user_id',userId))||[];
  chatIds=new Set(links.map(l=>String(l.chat_id)));
  if(!chatIds.size)return {ok:false,description:'Link your admin chat with a one-time code first.'};
  const offset=payload.params?.offset??0;
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid bot update offset');
  params={offset,limit:10,timeout:2};
 }
 try{
  const r=await fetcher('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(6000),redirect:'error'});
  const data=await r.json();
  if(!r.ok||!data.ok)return {ok:false,description:'Bot request failed. Check the server configuration.',conflict:data.error_code===409};
  if(method==='getUpdates')return {ok:true,result:(data.result||[]).filter(u=>chatIds.has(String((u.message||u.channel_post)?.chat?.id)))};
  if(method==='getMe')return {ok:true,result:{id:data.result?.id,username:data.result?.username,first_name:data.result?.first_name}};
 }catch{return {ok:false,description:'Bot service is temporarily unavailable'};}
}
