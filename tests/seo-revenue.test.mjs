import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(p,'utf8');
test('Kenya locations guide is crawlable, linked and contains verified public contact without invented offices',()=>{
 const html=read('pos-system-kenya/locations/index.html');
 for(const name of ['Luanda','Western Kenya','Nairobi','Kisumu','Mombasa','Nakuru','Eldoret','Garissa','Mandera'])assert.ok(html.includes(name),name);
 assert.match(html,/physical Dogo office/);
 assert.match(html,/tel:\+254114288034/);assert.match(html,/tel:\+254101833843/);assert.match(html,/hottventures5@gmail.com/);
 assert.match(read('sitemap.xml'),/https:\/\/dogopos.co.ke\/pos-system-kenya\/locations\//);
 assert.match(read('index.html'),/href="\/pos-system-kenya\/locations\/"/);
 for(const json of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)){
  const data=JSON.parse(json[1]);assert.equal(data.aggregateRating,undefined);assert.equal(data.address,undefined);
 }
});
test('storefront assets resolve from both dedicated paths and subdomains',()=>{
 const html=read('store.html');
 for(const file of ['assets/js/dogo-theme.js','assets/js/dogo-ui.js','assets/css/dogo-ui.css'])assert.ok(html.includes('="/'+file+'"'),file);
});
