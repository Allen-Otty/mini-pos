import test from 'node:test';import assert from 'node:assert/strict';import {listTenantSettings,saveTenantSettings} from '../payments/tenant-settings.js';
test('settings are scoped and browser secrets ignored',async()=>{const rows=await listTenantSettings('a',async path=>{assert.match(path,/business_id=eq.a/);return [{gateway:'mpesa',enabled:true,secret:'private'}]});assert.equal(rows[0].enabled,true);assert.equal(rows[1].enabled,false);assert.ok(!JSON.stringify(rows).includes('private'));await saveTenantSettings('a','mpesa',{enabled:false,secret_key:'evil'},async(p,o)=>{assert.equal(p,'rpc/set_tenant_gateway_enabled');assert.deepEqual(JSON.parse(o.body),{p_business:'a',p_gateway:'mpesa',p_enabled:false});});});

test('only configured live Paystack can be reported ready; legacy providers cannot be enabled',async()=>{
 const request=async path=>path.startsWith('payment_gateway_settings?')?[{gateway:'paystack',enabled:true},{gateway:'kcb',enabled:true},{gateway:'airtel',enabled:true}]:[];
 const env={DOGO_MERCHANT_CREDENTIALS:JSON.stringify({a:{paystack:{secret_key:'sk_live_example'}}})};
 const rows=await listTenantSettings('a',request,env);
 assert.equal(rows.find(x=>x.gateway==='paystack').ready,true);
 assert.equal(rows.find(x=>x.gateway==='mpesa').ready,false);
 assert.equal(rows.find(x=>x.gateway==='kcb').ready,false);
 assert.equal(rows.find(x=>x.gateway==='airtel').ready,false);
 assert.ok(!JSON.stringify(rows).includes('sk_live_example'));
 assert.equal((await listTenantSettings('b',request,env)).find(x=>x.gateway==='paystack').ready,false);
 await assert.rejects(saveTenantSettings('a','kcb',{enabled:true},request,env),/not ready/);
 await assert.rejects(saveTenantSettings('b','paystack',{enabled:true},request,env),/not ready/);
});
