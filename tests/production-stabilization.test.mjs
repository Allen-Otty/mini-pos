import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { proxyDownload } from '../download-proxy.js';
import { validateProduction } from '../production-config.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('async function handleSignup()');
const end = html.indexOf('\n// Shared by handleLogin()', start);
assert.ok(start >= 0 && end > start, 'Signup handler is available for isolated tests');

function harness(overrides = {}) {
  const fields = Object.fromEntries(Object.entries({
    suBizName:'Fixture shop', suBizType:'retail', suFullName:'Test Owner',
    suPassword:'Fixture123!', suPasswordConfirm:'Fixture123!',
    suEmail:'fixture@example.invalid', suContactPhone:'254700000000', loginIdentifier:''
  }).map(([k,value])=>[k,{value}]));
  const btn = fields.signupBtn = {disabled:false,textContent:'Create Business Account'};
  const messages = [], calls = [], tabs = [];
  const context = vm.createContext({
    document:{getElementById:key=>fields[key]}, clearAuthMessages(){},
    showAuthMsg:(...args)=>messages.push(args), showAuthTab:tab=>tabs.push(tab),
    showToast(){}, isStrongPassword:()=>true, PASSWORD_HINT:'weak',
    callEdgeFunction:async (...args)=>{calls.push(args);return {success:true}},
    performLogin:async()=>({success:true}), afterLogin:async()=>{},
    setTimeout:fn=>fn(), ...overrides
  });
  vm.runInContext(html.slice(start,end),context);
  return {run:()=>context.handleSignup(),btn,messages,calls,tabs,fields};
}
test('onboarding collects contact and does not require OTP',async()=>{
  const h=harness();await h.run();
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0][0],'create-business');
  assert.equal(h.calls[0][1].phone,'254700000000');
  assert.equal(h.btn.disabled,false);
});
test('signup recovers after a thrown account creation request',async()=>{
  const h=harness({callEdgeFunction:async()=>{throw Error('network')}});
  await h.run();assert.equal(h.btn.disabled,false);
  assert.equal(h.messages.at(-1)[0],'signupError');
});
test('successful account creation with failed login directs customer to sign in',async()=>{
  const h=harness({performLogin:async()=>{throw Error('network')}});
  await h.run();assert.equal(h.btn.disabled,false);
  assert.equal(h.tabs.at(-1),'login');assert.equal(h.messages.at(-1)[0],'loginInfo');
});
test('missing signup response does not assume an account exists',async()=>{
  const h=harness({callEdgeFunction:async()=>null});
  await h.run();assert.equal(h.btn.disabled,false);
  assert.equal(h.messages.at(-1)[0],'signupError');
});
test('duplicate submission is blocked while signup is pending',async()=>{
  let release;let count=0;
  const h=harness({callEdgeFunction:()=>{count++;return new Promise(resolve=>{release=resolve})}});
  const first=h.run();await h.run();assert.equal(count,1);
  release({success:true});await first;assert.equal(h.btn.disabled,false);
});
test('production startup fails closed when secrets are absent',()=>{
  assert.throws(()=>validateProduction({NODE_ENV:'production'}),/UPSTASH_REDIS_REST_URL.*API_PROXY_SECRET/);
});
for(const [name,type] of [['Dogo-POS.apk','application/vnd.android.package-archive'],['Dogo-POS-Setup.exe','application/octet-stream']]){
  test(name+' download handles HEAD and safe redirects without a real network',async()=>{
    const calls=[];
    const res=await proxyDownload(new Request('https://dogopos.co.ke/downloads/'+name,{method:'HEAD'}),async(url,opts)=>{
      calls.push({url:String(url),method:opts.method});
      return calls.length===1?new Response(null,{status:302,headers:{Location:'https://release-assets.githubusercontent.com/mock'}}):new Response(null,{status:200,headers:{'Content-Type':'application/octet-stream','Content-Length':'100'}});
    });
    assert.equal(res.status,200);assert.equal(res.headers.get('Content-Type'),type);
    assert.equal(res.headers.get('Content-Disposition'),'attachment; filename="'+name+'"');
    assert.equal(calls.length,2);assert.ok(calls.every(x=>x.method==='HEAD'));
  });
}
test('download refuses redirects to non-release hosts',async()=>{
  const res=await proxyDownload(new Request('https://dogopos.co.ke/downloads/Dogo-POS.apk'),async()=>new Response(null,{status:302,headers:{Location:'https://example.invalid/file'}}));
  assert.equal(res.status,503);
});
