import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {SECRET_FIELDS,readPlatformSettings,savePlatformSettings,linkedAdminChat,telegramRequest} from '../supabase/functions/platform-admin/settings.mjs';

const owner='00000000-0000-0000-0000-000000000201';
const token='123456:fixture_only_token_0000000000';
function fixture(primary=true){
 let row={id:true,mpesa_till:'12345',telegram_bot_token:token,paystack_secret_key:'sk_test_fixture_only',daraja_consumer_key:'fixture-key',daraja_consumer_secret:'fixture-secret',daraja_passkey:'fixture-passkey',future_secret:'fixture-future'};
 const writes=[],filters=[];
 const admin={auth:{getUser:async()=>({data:{user:{id:owner}},error:null})},from(table){let payload;const q={select(){return q},eq(k,v){filters.push([table,k,v]);return q},maybeSingle(){return q},single(){return q},order(){return q},limit(){return q},upsert(p){payload=p;return q},then(resolve,reject){
  if(payload){writes.push(payload);row={...row,...payload};}
  const data=table==='platform_admins'?{user_id:owner,is_primary_owner:primary}:table==='admin_bot_links'?[{chat_id:123,tg_username:'fixture'}]:row;
  return Promise.resolve({data,error:null}).then(resolve,reject);
 }};return q;}};
 return {admin,writes,filters};
}
test('platform settings read returns public fields and stored-state flags without credential values',async()=>{
 const {admin}=fixture();const r=await readPlatformSettings(admin);
 assert.equal(r.settings.mpesa_till,'12345');
 for(const key of SECRET_FIELDS){assert.equal(Object.hasOwn(r.settings,key),false);assert.equal(r.credential_status[key],true);}
 assert.equal(Object.hasOwn(r.settings,'future_secret'),false);assert.doesNotMatch(JSON.stringify(r),/fixture-(?:key|secret|passkey|future)|sk_test_fixture|fixture_only_token/);
});
test('ordinary settings saves preserve server credentials and reject live keys or unexpected fields',async()=>{
 const {admin,writes}=fixture();const r=await savePlatformSettings(admin,{id:true,mpesa_till:'67890',telegram_bot_token:'',paystack_secret_key:''});
 assert.equal(r.settings.mpesa_till,'67890');assert.equal(r.credential_status.telegram_bot_token,true);
 assert.equal(Object.hasOwn(writes[0],'telegram_bot_token'),false);assert.equal(Object.hasOwn(writes[0],'paystack_secret_key'),false);
 const before=writes.length;
 for(const body of [{paystack_secret_key:'sk_live_fixture_rejected'},{is_primary_owner:true},{broadcast_active:'yes'},[]])await assert.rejects(savePlatformSettings(admin,body));
 assert.equal(writes.length,before);
});
test('Telegram stays server-side and updates are limited to this owner’s verified chat links',async()=>{
 const {admin,filters}=fixture();let sent;
 const r=await telegramRequest(admin,owner,{method:'getUpdates',params:{offset:5}},async(url,options)=>{
  assert.ok(url.includes(token));sent=JSON.parse(options.body);return {ok:true,json:async()=>({ok:true,result:[{update_id:1,message:{chat:{id:123},text:'/stats'}},{update_id:2,message:{chat:{id:999},text:'/stats'}}]})};
 });
 assert.equal(sent.offset,5);assert.equal(r.result.length,1);assert.equal(r.result[0].message.chat.id,123);
 assert.ok(filters.some(([t,k,v])=>t==='admin_bot_links'&&k==='user_id'&&v===owner));
 assert.equal((await linkedAdminChat(admin,owner)).chat.id,'123');assert.equal(JSON.stringify(r).includes(token),false);
});
test('bot proxy rejects unsupported operations and hides provider or network credential details',async()=>{
 const {admin}=fixture();let calls=0;
 await assert.rejects(telegramRequest(admin,owner,{method:'deleteWebhook'},async()=>{calls++;}));assert.equal(calls,0);
 const r=await telegramRequest(admin,owner,{method:'getMe'},async()=>{throw Error(token);});
 assert.equal(r.ok,false);assert.equal(JSON.stringify(r).includes(token),false);
 const conflict=await telegramRequest(admin,owner,{method:'getUpdates'},async()=>({ok:false,json:async()=>({ok:false,error_code:409,description:token})}));
 assert.equal(conflict.conflict,true);assert.equal(JSON.stringify(conflict).includes(token),false);
});
test('outbound Telegram messages are blocked before settings access or any provider request',async()=>{
 let calls=0;
 const admin={from(){throw Error('Unexpected credential lookup');}};
 const r=await telegramRequest(admin,owner,{method:'sendMessage',params:{chat_id:'123',text:'Merchant payment summary'}},async()=>{calls++;});
 assert.equal(r.ok,false);assert.match(r.description,/paused/);assert.equal(calls,0);
});
test('settings and bot actions enforce the primary-owner check before accessing the service client',async()=>{
 const source=stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/platform-admin/index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,''));
 for(const primary of [false,true]){
  const {admin}=fixture(primary);let handler,reads=0;
  vm.runInNewContext(source,{Deno:{env:{get:()=> 'fixture'},serve:h=>handler=h},createClient:()=>admin,Response,readPlatformSettings:async()=>{reads++;return {settings:{mpesa_till:'12345'}}},savePlatformSettings,linkedAdminChat,telegramRequest});
  const r=await handler(new Request('https://example.test',{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify({action:'platform_settings_read'})}));
  assert.equal(r.status,primary?200:403);assert.equal(reads,primary?1:0);
 }
});
test('owner console removes the old browser cache and changes local settings only after a confirmed save',async()=>{
 const html=fs.readFileSync(new URL('../admin/index.html',import.meta.url),'utf8');
 const defaults=html.slice(html.indexOf('const DEFAULT_PLATFORM_SETTINGS ='),html.indexOf('// Credentials stay on the server.'));
 const code=html.slice(html.indexOf('const PLATFORM_SECRET_FIELDS ='),html.indexOf('\nfunction showToast('));
 const notices=[],removed=[],window={};let fail=false;
  const sandbox={window,localStorage:{removeItem:k=>removed.push(k),setItem:()=>{throw Error('Browser credential cache write');}},showToast:s=>notices.push(s),loadPayoutFields(){},callPlatformFn:async(action)=>fail?{error:'failed'}:{settings:{mpesa_till:action==='platform_settings_read'?'12345':'67890',telegram_bot_token:'server-secret-must-not-enter-cache',future_secret:'unknown-secret-must-not-enter-cache'},credential_status:{telegram_bot_token:true}}};
 vm.runInNewContext(defaults+code+'\nwindow.settings={load:loadPlatformSettingsFromDB,save:saveStoredPlatformSettings,get:getStoredPlatformSettings};',sandbox);
 assert.deepEqual(removed,['dogo_platform_settings']);await window.settings.load();
 assert.equal(window.settings.get().telegram_bot_token,'');fail=true;
 assert.equal(await window.settings.save({mpesa_till:'unsaved'}),false);assert.equal(window.settings.get().mpesa_till,'12345');
 fail=false;assert.equal(await window.settings.save({mpesa_till:'67890',telegram_bot_token:'user-supplied-replacement'}),true);
 assert.equal(window.settings.get().mpesa_till,'67890');assert.equal(window.settings.get().telegram_bot_token,'');
  assert.equal(Object.hasOwn(window.settings.get(),'future_secret'),false);
 assert.equal(html.includes('api.telegram.org/bot'),false);
});
test('shared shell removes the obsolete credential cache while keeping appearance and cart data',()=>{
 const storage=new Map([['dogo_platform_settings','obsolete-private-cache'],['dogo_appearance_v1','blue'],['dogo_marketplace_cart_v1:test','saved-cart']]);
 const document={readyState:'loading',addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(new URL('../assets/js/dogo-ui.js',import.meta.url),'utf8'),{localStorage:{removeItem:k=>storage.delete(k)},MutationObserver:class{observe(){}},document,window:{addEventListener(){}},history:{},location:{pathname:'/marketplace.html',search:''},URLSearchParams});
 assert.equal(storage.has('dogo_platform_settings'),false);assert.equal(storage.get('dogo_appearance_v1'),'blue');assert.equal(storage.get('dogo_marketplace_cart_v1:test'),'saved-cart');
});
test('legacy POS collection endpoint performs no provider calls and directs new payments to Paystack',async()=>{
 let handler;
 const source=stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/mpesa-stk-push/index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,''));
 vm.runInNewContext(source,{Deno:{serve:h=>handler=h},Response,fetch:()=>{throw Error('Unexpected provider call');}});
 const options=await handler(new Request('https://example.test',{method:'OPTIONS'}));assert.equal(options.status,204);
 const r=await handler(new Request('https://example.test',{method:'POST',body:JSON.stringify({amount:100})}));
 assert.equal(r.status,410);assert.equal((await r.json()).code,'PAYSTACK_REQUIRED');
});
