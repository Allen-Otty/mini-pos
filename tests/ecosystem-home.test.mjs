import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('index.html'),css=read('assets/css/ecosystem-home.css'),sw=read('service-worker.js');
test('ecosystem landing has the six requested products and real page links',()=>{
 const hero=html.slice(html.indexOf('id="ecosystem-home"'),html.indexOf('class="hx-types"'));
 assert.match(hero,/Run your business\./);assert.match(hero,/Grow beyond/);
 assert.equal((hero.match(/<article class="eco-card/g)||[]).length,6);
 for(const name of ['DogoPOS','Dogo Market','Dogo Wholesale','Dogo Intelligence','Dogo Finance','Dogo Global'])assert.ok(hero.includes(name));
 for(const route of ['marketplace.html','b2b.html','b2b-intelligence.html','b2b-finance.html','b2b-global.html','operations.html']){
  assert.ok(hero.includes('href="'+route+'"'));assert.ok(existsSync(new URL('../'+route,import.meta.url)),route);
 }
 assert.match(hero,/Catalogue pilot/);assert.match(hero,/Release preview/);assert.match(hero,/Inquiry preview/);
});
test('landing retains existing sign-in, signup, download and home view controls',()=>{
 for(const id of ['authScreen','authSection','authPanelLogin','authPanelSignup','loginIdentifier','loginPassword','signupBtn','dlApk','dlExe','getApp','dogoMobileMenu'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(html,/onclick="openAuthModal\('signup'\)"/);
 assert.match(html,/window\.goSolutions = function/);
 assert.match(html,/solutions:'home'/);
 assert.match(html,/Your shop, in your pocket\./);
 assert.match(html,/images\/duka-merchant\.webp/);
});
test('responsive layout is scoped and included in the offline cache',()=>{
 assert.match(html,/href="assets\/css\/ecosystem-home\.css"/);
 assert.match(css,/#authScreen \.eco-grid\{display:grid;grid-template-columns:repeat\(3/);
 assert.match(css,/@media\(max-width:860px\)/);
 assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(sw,/\.\/assets\/css\/ecosystem-home\.css/);
});
