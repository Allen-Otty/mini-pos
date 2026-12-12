const release = 'https://github.com/Allen-Otty/mini-pos/releases/download/latest/';
const assets = new Map([
  ['/downloads/Dogo-POS.apk', { name: 'Dogo-POS.apk', type: 'application/vnd.android.package-archive' }],
  ['/downloads/Dogo-POS-Setup.exe', { name: 'Dogo-POS-Setup.exe', type: 'application/octet-stream' }]
]);
const allowedHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const redirects = new Set([301, 302, 303, 307, 308]);

export async function proxyDownload(request, send = fetch) {
  const asset = assets.get(new URL(request.url).pathname);
  if (!asset) return new Response('Download not found', { status: 404 });
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }

  const offline = () => new Response('The installer is temporarily unavailable. Return to the download page and try again.', {
    status: 503, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' }
  });
  const headers = new Headers({ 'Accept-Encoding': 'identity' });
  for (const name of ['range', 'if-range']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  let url = new URL(asset.name, release);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const response = await send(url, { method: request.method, headers, redirect: 'manual' });
      if (redirects.has(response.status)) {
        const location = response.headers.get('Location');
        await response.body?.cancel();
        if (!location) return offline();
        url = new URL(location, url);
        if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowedHosts.has(url.hostname)) return offline();
        continue;
      }

      const result = new Headers({ 'Cache-Control': 'no-store' });
      if (response.status === 416) {
        const range = response.headers.get('Content-Range');
        if (range) result.set('Content-Range', range);
        await response.body?.cancel();
        return new Response(null, { status: 416, headers: result });
      }
      const upstreamType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      if (![200, 206].includes(response.status) ||
          !['application/octet-stream', 'binary/octet-stream', 'application/x-msdownload', asset.type].includes(upstreamType)) {
        await response.body?.cancel();
        return offline();
      }
      for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
        const value = response.headers.get(name);
        if (value) result.set(name, value);
      }
      result.set('Content-Type', asset.type);
      result.set('Content-Disposition', 'attachment; filename="' + asset.name + '"');
      return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers: result });
    }
  } catch (_) {
    return offline();
  }
  return offline();
}
