import express from 'express';
import path from 'node:path';

// Only known public entry points; never resolve arbitrary paths against the repo root.
const pages = ['index','download','dashboard','sell','bills','tables','kitchen','orders','catalog','customers','equity','expenses','fixedassets','inventory','invoices','invoice','loans','purchases','reports','settings','team','payment-complete','website-page'];
export function mountPublicRoutes(app, root) {
  for (const dir of ['assets', 'icons', 'images']) {
    app.use('/' + dir, express.static(path.join(root, dir), { index: false, dotfiles: 'deny', redirect: false }));
  }
  const send = file => (req, res, next) => res.sendFile(file, { root, dotfiles: 'deny' }, err => { if (err) next(err); });
  for (const page of pages) app.get('/' + page + '.html', send(page + '.html'));
  for (const file of ['manifest.json','service-worker.js','favicon.ico']) app.get('/' + file, send(file));
  app.get(['/', '/dashboard'], send('dashboard.html'));
  app.get('/legacy', send('index.html'));
  app.get(['/admin','/admin/','/admin/index.html'], send('admin/index.html'));
}
