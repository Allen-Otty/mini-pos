import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { mountPublicRoutes } from '../public-routes.js';
test('public route allowlist excludes server and configuration files', async () => {
  const root = await mkdtemp(path.join(tmpdir(),'dogo-routes-'));
  const app = express();
  let server;
  try {
    await mkdir(path.join(root,'config'));
    await writeFile(path.join(root,'config','secret.txt'),'fixture');
    await writeFile(path.join(root,'.env'),'fixture');
    await writeFile(path.join(root,'server.js'),'fixture');
    await writeFile(path.join(root,'dashboard.html'),'dashboard');
    await writeFile(path.join(root,'download.html'),'download');
    mountPublicRoutes(app,root);
    server=app.listen(0,'127.0.0.1'); await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    assert.equal(await (await fetch(base+'/')).text(),'dashboard');
    assert.equal(await (await fetch(base+'/download.html')).text(),'download');
    for (const p of ['/server.js','/.env','/config/secret.txt','/package.json','/api/unknown']) assert.equal((await fetch(base+p)).status,404,p);
  } finally {
    if(server) await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
});
