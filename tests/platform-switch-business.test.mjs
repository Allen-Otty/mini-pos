import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

const owner='00000000-0000-0000-0000-000000000201',business='00000000-0000-0000-0000-000000000101';
const source=stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/platform-switch-business/index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,''));
function harness({platform={user_id:owner,is_primary_owner:true},session=true,active=true,failure=false}={}){
 let handler;const writes=[],reads=[];
 const from=table=>{let op='read',payload,single=false;const filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},order(){return q},maybeSingle(){single=true;return q},upsert(p){op='upsert';payload=p;return q},delete(){op='delete';return q},then(resolve,reject){
  if(op!=='read'){writes.push({table,op,payload,filters});return Promise.resolve({data:null,error:null}).then(resolve,reject);}
  reads.push({table,filters});
  if(failure&&table==='businesses')return Promise.reject(Error('fixture-sensitive-error')).then(resolve,reject);
  const row={id:business,name:'Fixture',business_type:'Retail Shop',active};
  return Promise.resolve({data:table==='platform_admins'?platform:table==='businesses'?(single?row:[row]):null,error:null}).then(resolve,reject);
 }};return q;};
 const client={from,auth:{getUser:async()=>({data:{user:session?{id:owner}:null},error:session?null:Error('invalid')})}};
 vm.runInNewContext(source,{Deno:{env:{get:()=> 'fixture'},serve:h=>handler=h},createClient:()=>client,Response,Date});
 const call=(body,options={})=>handler(new Request('https://example.test/functions/v1/platform-switch-business',{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify(body),...options}));
 return {call,writes,reads};
}
test('workspace switching denies unauthenticated users and delegated or unmarked platform admins',async()=>{
 for(const options of [{session:false},{platform:null},{platform:{user_id:owner,is_primary_owner:false}},{platform:{user_id:owner}}]){
  const h=harness(options),r=await h.call({action:'switch',business_id:business});
  assert.equal(r.status,options.session===false?401:403);assert.deepEqual(h.writes,[]);
 }
});
test('primary owner lists active businesses and switches only their own workspace context',async()=>{
 const h=harness();const list=await h.call({action:'list'});assert.equal(list.status,200);
 assert.ok(h.reads.some(r=>r.table==='businesses'&&r.filters.some(([k,v])=>k==='active'&&v===true)));
 const switched=await h.call({action:'switch',business_id:business,user_id:'spoofed'});assert.equal(switched.status,200);
 assert.equal(h.writes[0].payload.user_id,owner);assert.equal(h.writes[0].payload.business_id,business);
 assert.equal(switched.headers.get('cache-control'),'no-store');
 const cleared=await h.call({action:'clear',user_id:'spoofed'});assert.equal(cleared.status,200);
 assert.deepEqual(h.writes.at(-1).filters,[['user_id',owner]]);
});
test('invalid or inactive target workspaces and malformed requests never change context',async()=>{
 const h=harness();assert.equal((await h.call({action:'switch',business_id:'invalid'})).status,400);
 assert.equal((await h.call({}, {body:'invalid JSON'})).status,400);
 assert.equal((await h.call([],{})).status,400);
 assert.equal((await h.call({}, {method:'GET',body:undefined})).status,405);
 assert.deepEqual(h.writes,[]);
 const inactive=harness({active:false});assert.equal((await inactive.call({action:'switch',business_id:business})).status,409);assert.deepEqual(inactive.writes,[]);
});
test('workspace service failures do not claim an empty successful list or expose internal errors',async()=>{
 const h=harness({failure:true}),r=await h.call({action:'list'});assert.equal(r.status,500);
 assert.doesNotMatch(await r.text(),/fixture-sensitive-error/);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(h.writes,[]);
});
