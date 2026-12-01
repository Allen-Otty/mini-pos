import test from 'node:test';
import assert from 'node:assert/strict';

// Fixtures only: no live Supabase or payment-provider calls.
process.env.SUPABASE_URL = 'https://fixture.invalid';
process.env.SUPABASE_ANON_KEY = 'fixture';
const { requireSession, requireBusinessAdmin, requirePlatformAdmin } = await import('../payments/auth.js');
const user = {id:'u1',email:'fixture@example.invalid'};
const profile = {id:'u1',role:'teller',business_id:'b1',active:true};
async function check(middleware, {token='fixture', p=profile, b={id:'b1',active:true}, platform=false, invalid=false}={}) {
  const original = globalThis.fetch;
  const calls=[];
  globalThis.fetch=async (url, options)=>{
    calls.push(url);
    assert.equal(options.headers.Authorization,'Bearer fixture');
    if(url.endsWith('/auth/v1/user')) return Response.json(user,{status:invalid?401:200});
    if(url.includes('/rpc/is_platform_admin')) return Response.json(platform);
    if(url.includes('/profiles?')) return Response.json(p?[p]:[]);
    if(url.includes('/businesses?')) return Response.json(b?[b]:[]);
    throw new Error('Unexpected network request');
  };
  let status=200, next=false;
  const req={headers:token?{authorization:'Bearer '+token}:{}};
  const res={status(n){status=n;return this;},json(){return this;}};
  try { await middleware(req,res,()=>{next=true;}); return {status,next,calls,admin:req.admin}; }
  finally { globalThis.fetch=original; }
}
test('active teller is authorized, but not as a business or platform admin', async()=>{
  assert.equal((await check(requireSession)).next,true);
  assert.equal((await check(requireBusinessAdmin)).status,403);
  assert.equal((await check(requirePlatformAdmin)).status,403);
});
test('inactive, wrong-tenant and missing profiles fail closed', async()=>{
  assert.equal((await check(requireSession,{p:{...profile,active:false}})).status,403);
  assert.equal((await check(requireSession,{b:{id:'b1',active:false}})).status,403);
  assert.equal((await check(requireSession,{b:{id:'b2',active:true}})).status,403);
  assert.equal((await check(requireSession,{p:null})).status,403);
});
test('missing and invalid sessions fail before privilege checks', async()=>{
  assert.equal((await check(requireSession,{token:''})).status,401);
  const result=await check(requireSession,{invalid:true});
  assert.equal(result.status,401);
  assert.equal(result.calls.length,1);
});
test('verified platform admin without tenant profile can manage platform settings', async()=>{
  const result=await check(requirePlatformAdmin,{p:null,platform:true});
  assert.equal(result.next,true);
  assert.equal(result.admin.role,'platform_admin');
  assert.equal(result.calls.length,2);
});
