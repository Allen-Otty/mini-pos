// Build only the public site, never the repository root or server-side files.
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const out=path.join(root,'dist-web');
const pages=['index','download','dashboard','sell','bills','tables','kitchen','orders','catalog','customers','equity','expenses','fixedassets','inventory','invoices','invoice','loans','purchases','reports','settings','team','payment-complete','website-page'];
const publicFiles=[...pages.map(p=>p+'.html'),'admin/index.html','manifest.json','service-worker.js','favicon.ico','robots.txt','sitemap.xml','_headers'];
const publicDirs=['assets','icons','images','pos-system-kenya','inventory-management-kenya','restaurant-pos-kenya'];
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
function copyFile(rel,optional=false){
 const src=path.join(root,rel);if(!fs.existsSync(src)){if(optional)return;throw Error('Missing public entry: '+rel);}
 if(!fs.lstatSync(src).isFile())throw Error('Not a regular file: '+rel);
 const dest=path.join(out,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);
}
function copyDir(rel){
 const src=path.join(root,rel);if(!fs.existsSync(src))return;
 for(const e of fs.readdirSync(src,{withFileTypes:true})){
  if(e.name.startsWith('.')||e.name==='node_modules')continue;
  const child=path.join(rel,e.name);
  if(e.isDirectory())copyDir(child);
  else if(e.isFile()&&/\.(?:html|css|js|mjs|json|webmanifest|png|jpe?g|webp|svg|ico|gif|avif|woff2?|ttf|otf|mp4|webm|wasm|gz|txt)$/i.test(e.name))copyFile(child);
 }
}
for(const p of publicFiles)copyFile(p,['favicon.ico','robots.txt','sitemap.xml','_headers'].includes(p));
for(const d of publicDirs)copyDir(d);
console.log('Public web build ready: dist-web');
