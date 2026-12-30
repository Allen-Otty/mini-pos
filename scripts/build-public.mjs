import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'dist');
const pages = ['my-dogo','index','dashboard','sell','catalog','customers','expenses','inventory','purchases','reports','settings','tables','team','equity','loans','fixedassets','payment-complete','bills','download','invoice','invoices','kitchen','orders','website-page','marketplace','marketplace-admin','marketplace-order','marketplace-orders','store','operations','b2b','b2b-orders','b2b-sell','b2b-admin','b2b-intelligence','b2b-finance','b2b-global'];
const files = [...pages.map(p=>p+'.html'),'manifest.json','metadata.json','service-worker.js','robots.txt','sitemap.xml','_headers','admin/index.html','admin/cms.js','admin/ux-experiments.js','admin/revenue.html','admin/revenue.js','pos-system-kenya/index.html','inventory-management-kenya/index.html','restaurant-pos-kenya/index.html','pos-system-kenya/locations/index.html'];
const allowed = /\.(css|js|png|webp|jpg|jpeg|svg|ico|woff2?)$/i;
function copy(rel) {
  const src=path.join(root,rel);
  if (!fs.lstatSync(src).isFile()) throw new Error('Not a regular file: '+rel);
  const dest=path.join(out,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(src,dest);
}
function walk(rel) {
  for (const e of fs.readdirSync(path.join(root,rel),{withFileTypes:true})) {
    if(e.name.startsWith('.')) continue;
    const p=path.join(rel,e.name);
    if(e.isDirectory()) walk(p);
    else if(e.isFile() && allowed.test(e.name)) copy(p);
  }
}
fs.rmSync(out,{recursive:true,force:true});
for(const f of files) copy(f);
for(const d of ['assets','icons','images']) walk(d);
for(const f of ['server.js','worker.js','scan-invoice.js',...fs.readdirSync(path.join(root,'payments')).filter(f=>f.endsWith('.js')).map(f=>'payments/'+f)]) {
  const r=spawnSync(process.execPath,['--check',path.join(root,f)],{stdio:'inherit'});
  if(r.status!==0) throw new Error('Syntax check failed: '+f);
}
console.log('Validated public build created in dist');
