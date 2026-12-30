import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
test('authorization and application failures are not reported as offline connectivity failures',()=>{
 const window={supabase:{createClient:()=>({})},addEventListener(){}};
 const env={window,location:{protocol:'https:',hostname:'example.test'},document:{addEventListener(){}},navigator:{onLine:true},localStorage:{getItem:()=>null,setItem(){}},setTimeout(){},setInterval(){}};
 vm.runInNewContext(fs.readFileSync('assets/js/dogo-data.js','utf8'),env);
 const network=window.DogoData.Offline.isNetworkErr;
 for(const error of [new Error('Not authorized'),new Error('Missing payment configuration'),{code:'42501',message:'permission denied'},{code:'PGRST202',message:'RPC missing'}])assert.equal(network(error),false);
 for(const error of [{status:0,message:'network timeout'},{name:'TimeoutError',message:'timed out'},new TypeError('Failed to fetch')])assert.equal(network(error),true);
});
test('every shipped application loads the personal theme before layout styles',()=>{
 const names=fs.readdirSync('.').filter(x=>x.endsWith('.html'));
 names.push('admin/index.html','admin/revenue.html');
 for(const name of names){const html=fs.readFileSync(name,'utf8');const start=html.indexOf('dogo-theme.js');assert.ok(start>=0&&start<html.indexOf('</head>'),name);const css=html.search(/<style\b|<link[^>]*rel="stylesheet"/);assert.ok(css<0||start<css,name+' may flash before theme');}
});
