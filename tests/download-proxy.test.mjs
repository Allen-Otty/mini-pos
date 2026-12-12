import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyDownload } from '../download-proxy.js';

const apk = 'https://dogopos.co.ke/downloads/Dogo-POS.apk';

test('installer streams under the DogoPOS URL and preserves download resumption', async () => {
  const calls = [];
  const response = await proxyDownload(new Request(apk, {
    headers: { Range: 'bytes=2-', 'If-Range': '"apk"', Cookie: 'session=private', Authorization: 'Bearer local' }
  }), async (url, options) => {
    calls.push(url.hostname);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.get('range'), 'bytes=2-');
    assert.equal(options.headers.get('if-range'), '"apk"');
    assert.equal(options.headers.has('cookie') || options.headers.has('authorization'), false);
    if (calls.length === 1) {
      assert.equal(url.pathname, '/Allen-Otty/mini-pos/releases/download/latest/Dogo-POS.apk');
      return Response.redirect('https://release-assets.githubusercontent.com/fixture', 302);
    }
    return new Response('apk', { status: 206, headers: {
      'Content-Type': 'application/octet-stream', 'Content-Range': 'bytes 2-4/5', 'Content-Length': '3'
    } });
  });
  assert.deepEqual(calls, ['github.com', 'release-assets.githubusercontent.com']);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('Location'), null);
  assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="Dogo-POS.apk"');
  assert.equal(response.headers.get('Content-Type'), 'application/vnd.android.package-archive');
  assert.equal(response.headers.get('Content-Range'), 'bytes 2-4/5');
  assert.equal(await response.text(), 'apk');
});

test('only the two installers and download methods are accepted', async () => {
  const blocked = () => assert.fail('unexpected upstream request');
  assert.equal((await proxyDownload(new Request(apk + '.zip'), blocked)).status, 404);
  assert.equal((await proxyDownload(new Request(apk, { method: 'POST' }), blocked)).status, 405);
  const head = await proxyDownload(new Request(apk.replace('Dogo-POS.apk', 'Dogo-POS-Setup.exe'), { method: 'HEAD' }),
    async (url, options) => {
      assert.equal(options.method, 'HEAD');
      assert.match(url.pathname, /Dogo-POS-Setup\.exe$/);
      return new Response(null, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '100' } });
    });
  assert.equal(head.headers.get('Content-Length'), '100');
  assert.equal(head.body, null);
});

test('untrusted redirects and HTML provider errors never become installer files', async () => {
  let calls = 0;
  const response = await proxyDownload(new Request(apk), async () => {
    calls++;
    return Response.redirect('https://untrusted.example.test/Dogo-POS.apk', 302);
  });
  assert.equal(calls, 1);
  assert.equal(response.status, 503);
  assert.equal(response.headers.has('content-disposition'), false);
  assert.equal((await proxyDownload(new Request(apk), async () =>
    new Response('<h1>Missing</h1>', { headers: { 'Content-Type': 'text/html' } }))).status, 503);
});

test('an unsatisfiable range is reported without serving an installer body', async () => {
  const response = await proxyDownload(new Request(apk, { headers: { Range: 'bytes=6-' } }),
    async () => new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */5' } }));
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('Content-Range'), 'bytes */5');
  assert.equal(response.body, null);
});
