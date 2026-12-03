import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = path => fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const guard=read('assets/js/subscription-guard.js');
const sql=read('supabase/migrations/202612030001_subscription_entitlements.sql');
function sandbox({online=true,cache={}}={}) {
 const window={}; const localStorage={getItem:k=>cache[k]??null,setItem:(k,v)=>{cache[k]=v;}};
 vm.runInNewContext(guard,{window,localStorage,navigator:{onLine:online},Date,Number});
 return window.DogoSubGuard;
}
test('paid subscription expires at exact server expiry',()=>{
 const g=sandbox(); const now=Date.parse('2026-12-03T00:00:00Z');
 assert.equal(g.derive({plan:'Core',allowed:true,renews_at:new Date(now).toISOString()},now).allowed,false);
 assert.equal(g.derive({plan:'Core',allowed:true,renews_at:new Date(now+1000).toISOString()},now).allowed,true);
});
test('free does not expire from absent renewal',()=>{
 assert.equal(sandbox().derive({plan:'Free',allowed:true},Date.now()).allowed,true);
});
test('online RPC error never grants cached entitlement',async()=>{
 const cache={'dogo_sub_state_v1:b:u':JSON.stringify({state:{allowed:true,flags:{offlineStorage:true},now:new Date().toISOString()},savedAt:Date.now()})};
 assert.equal(await sandbox({cache}).fetchState({rpc:async()=>({error:{message:'unavailable'}})},'b:u'),null);
});
test('offline cache must be fresh and explicitly permitted',async()=>{
 const sb={rpc:async()=>{throw Error('offline')}};
 const make=(allowed,age)=>({'dogo_sub_state_v1:b:u':JSON.stringify({state:{plan:'Free',allowed:true,flags:{offlineStorage:allowed},now:new Date().toISOString()},savedAt:Date.now()-age})});
 assert.equal((await sandbox({online:false,cache:make(true,1000)}).fetchState(sb,'b:u')).state.allowed,true);
 assert.equal(await sandbox({online:false,cache:make(false,1000)}).fetchState(sb,'b:u'),null);
 assert.equal(await sandbox({online:false,cache:make(true,13*3600000)}).fetchState(sb,'b:u'),null);
 assert.equal(await sandbox({online:false,cache:make(true,1000)}).fetchState(sb,'other:u'),null);
});
test('database and API wiring contracts (not a DB integration test)',()=>{
 assert.match(sql,/for update/i);
 assert.match(sql,/d\.flags.*b\.feature_overrides/);
 assert.match(sql,/subscription_renews_at<=now\(\)/);
 assert.match(sql,/revoke all on function public\.resolve_business_entitlements/);
 assert.match(sql,/aaa_guard_subscription_claim before insert or update/);
 assert.match(sql,/Verified full payment and receipt required/);
 assert.match(read('payments/index.js'),/requireSession, requireEntitlement\('mpesaStk'\)/);
 assert.match(read('server.js'),/requireEntitlement\('scanInvoice'\)/);
 assert.match(read('assets/js/dogo-data.js'),/await window\.DogoSubGuard\.check/);
 assert.match(read('sell.html'),/shiftsAllowed && !currentShift/);
});

test('catalog quote, trial and legacy startup protections are wired',()=>{
 assert.match(sql,/Subscription quote is immutable/);
 assert.match(sql,/Trial unavailable/);
 assert.match(read('index.html'),/await window\.DogoSubGuard\.check/);
 assert.match(read('index.html'),/verifiedLegacyEntitlements/);
 assert.match(read('assets/js/dogo-data.js'),/verifiedEntitlements = ent/);
});
