import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.SUPABASE_ANON_KEY='isolated-test';
const {marketplaceRouter,buyerHash}=await import('../payments/marketplace-router.js');
const {requireBuyer}=await import('../payments/auth.js');

test('anonymous order, tracking and payment rejected before service access',async t=>{
 const server=express().use(marketplaceRouter).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>server.close());
 for(const route of ['orders','track','pay']){
   const response=await fetch('http://127.0.0.1:'+server.address().port+'/'+route,{method:'POST'});
   assert.equal(response.status,401);
 }
});
test('buyer identity comes from Auth and scopes tracking codes',async t=>{
 const req={headers:{authorization:'Bearer test'},body:{buyerId:'other'}};
 let status;
 const res={status(n){status=n;return this},json(){}};
 let user={id:'buyer',is_anonymous:true,email_confirmed_at:'2026-01-01'};
 t.mock.method(globalThis,'fetch',async()=>Response.json(user));
 const run=()=>requireBuyer(req,res,()=>{status=200});
 await run();assert.equal(status,403);
 user.is_anonymous=false;
 await run();assert.equal(status,200);assert.equal(req.buyerId,'buyer');
 assert.notEqual(buyerHash(req.buyerId,'a'.repeat(64)),buyerHash('other','a'.repeat(64)));
});

import vm from 'node:vm';
import fs from 'node:fs';
const page=fs.readFileSync(new URL('../assets/js/my-dogo.js',import.meta.url),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function render(search,sb) {
 const make=()=>({children:[],append(child){this.children.push(child)}});
 const elements=new Map();
 const get=id=>{
   if(!elements.has(id)) elements.set(id,make());
   return elements.get(id);
 };
 const document={getElementById:get,createElement:make,querySelectorAll:()=>[]};
 const location={search,origin:'https://example.test',pathname:'/my-dogo.html',replace(url){this.target=url}};
 vm.runInNewContext(page,{window:{supabase:{createClient:()=>sb}},document,location,URLSearchParams});
 await flush();
 return {get,location};
}
test('buyer registration passes only credentials and retains the selected path',async()=>{
 let request;
 const {get}=await render('?path=buyer',{auth:{
   getSession:async()=>({data:{session:null}}),
   signUp:async input=>{request=input;return {data:{session:null}}}
 }});
 assert.equal(get('roleBuyer').checked,true);
 assert.equal(get('roleSeller').checked,false);
 assert.equal(get('partnerLinks').children.length,5);
 get('email').value='test@example.test';
 get('password').value='isolated-test-password';
 await get('login').onsubmit({preventDefault(){}});
 assert.equal(request.options.emailRedirectTo,'https://example.test/my-dogo.html?path=buyer');
 assert.deepEqual(Object.keys(request).sort(),['email','options','password']);
 assert.match(get('message').textContent,/confirmation/);
});
test('partner interest uses the signed-in identity without a role or approval field',async()=>{
 let insert;
 const auth={getSession:async()=>({data:{session:{}}}),getUser:async()=>({data:{user:{id:'buyer',email_confirmed_at:'date'}}}),onAuthStateChange(){}};
 const {get,location}=await render('?path=delivery',{auth,from(table){
  if(table==='dogo_application_drafts') return {select:()=>({eq:async()=>({data:[]})})};
  assert.equal(table,'dogo_applications');
  return {select:()=>({eq:async()=>({data:[]})}),insert:async row=>{insert=row;return {}}};
 }});
 get('organization').value='Test courier';
 get('region').value='Nairobi';
 await get('application').onsubmit({preventDefault(){},target:{querySelector:()=>({})}});
 assert.deepEqual(Object.keys(insert).sort(),['organization','pathway','region']);
 assert.equal(insert.pathway,'delivery');
 assert.equal(location.target,'my-dogo.html?account=1');
});

test('a buyer creates a tenant without supplying an ID, role, email or plan',async()=>{
 const auth={getSession:async()=>({data:{session:{}}}),getUser:async()=>({data:{user:{id:'buyer',email:'buyer@example.test',email_confirmed_at:'date'}}}),onAuthStateChange(){}};
 let membership=null,request;
 const sb={auth,from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:membership})})})}),
 rpc:async(name,args)=>{request={name,args};return {data:'new-tenant'}}};
 const {get,location}=await render('?path=business',sb);
 for(const [id,value] of Object.entries({businessName:'Shop',businessType:'Retail',ownerName:'Buyer',ownerPhone:'0712345678'})) get(id).value=value;
 await get('startBusiness').onsubmit({preventDefault(){}});
 assert.equal(request.name,'dogo_start_business');
 assert.deepEqual(Object.keys(request.args).sort(),['p_contact','p_name','p_phone','p_type']);
 assert.equal(location.target,'dashboard.html');
 membership={active:false};
 const blocked=await render('?path=business',sb);
 assert.equal(blocked.get('startBusiness').onsubmit,undefined);
 assert.match(blocked.get('message').textContent,/inactive/);
 membership.active=true;
 assert.equal((await render('?path=business',sb)).location.target,'dashboard.html');
});

test('partner drafts resume for their owner and save without submitting',async()=>{
 let saved;
 const auth={getSession:async()=>({data:{session:{}}}),getUser:async()=>({data:{user:{id:'buyer',email_confirmed_at:'date'}}}),onAuthStateChange(){}};
 const {get,location}=await render('?path=finance',{auth,from(table){
   const draft=table==='dogo_application_drafts';
   return {select:()=>({eq:async(_,uid)=>{
     assert.equal(uid,'buyer');
     return {data:draft?[{pathway:'finance',region:'Nairobi',organization:''}]:[]};
   }}),upsert:async row=>{assert.ok(draft);saved=row;return {}}};
 }});
 assert.equal(get('region').value,'Nairobi');
 get('region').value='Kisumu';
 await get('saveDraft').onclick();
 assert.equal(saved.region,'Kisumu');
 assert.equal(saved.pathway,'finance');
 assert.equal(location.target,'my-dogo.html?account=1');
});


test('signup has only buyer and seller; seller confirmation opens business setup',async()=>{
 let request;
 const {get}=await render('?join=1',{auth:{getSession:async()=>({data:{session:null}}),signUp:async input=>{request=input;return {data:{session:null}}}}});
 get('roleSeller').checked=true;get('roleBuyer').checked=false;
 get('email').value='seller@example.test';get('password').value='isolated-test-password';
 await get('login').onsubmit({preventDefault(){}});
 assert.equal(request.options.emailRedirectTo,'https://example.test/my-dogo.html?path=business');
 const html=fs.readFileSync(new URL('../my-dogo.html',import.meta.url),'utf8');
 assert.equal((html.match(/name="signupRole"/g)||[]).length,2);
 assert.doesNotMatch(html,/Add a workspace|See all seven options|id="choices"/);
});
test('signed-in buyers land on marketplace and sellers land on POS without chooser',async()=>{
 const auth={getSession:async()=>({data:{session:{}}}),getUser:async()=>({data:{user:{id:'user',email_confirmed_at:'date'}}}),onAuthStateChange(){}};
 for(const [membership,want] of [[null,'marketplace.html'],[{active:true},'dashboard.html'],[{active:false},'marketplace.html']]){
  const sb={auth,from:table=>{assert.equal(table,'profiles');return {select:()=>({eq:()=>({maybeSingle:async()=>({data:membership})})})}}};
  for(const query of ['', '?join=1'])assert.equal((await render(query,sb)).location.target,want);
 }
 // Existing merchant can shop with the same Dogo ID; no tenant lookup on buyer return path.
 const sb={auth,from:()=>{throw Error('Unexpected membership lookup');}};
 assert.equal((await render('?path=buyer',sb)).location.target,'marketplace.html');
 assert.equal((await render('?next=orders',sb)).location.target,'marketplace-order.html');
});
