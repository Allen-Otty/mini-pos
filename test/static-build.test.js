import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
test('static build includes CMS, SEO pages and shared connection, excludes backend',()=>{
 execFileSync(process.execPath,['scripts/prepare-web.cjs'],{cwd:root});
 const out=path.join(root,'dist-web');
 for(const p of ['index.html','admin/index.html','website-page.html','pos-system-kenya/index.html','assets/js/connection.js','service-worker.js','robots.txt'])assert.ok(fs.existsSync(path.join(out,p)),p);
 for(const p of ['server.js','scan-invoice.js','public-routes.js','worker.js','supabase','payments','test','native','scripts','.env.example','package.json','.git'])assert.ok(!fs.existsSync(path.join(out,p)),p);
});
