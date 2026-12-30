import { CSP } from './security-headers.js';
import { proxyApi } from './api-proxy.js';
import { proxyDownload } from './download-proxy.js';
const ORIGIN = "https://dogopos.co.ke";

const SEO = {
  "/": {
    title: "DogoPOS | POS, Stock & Sales Software for Kenyan Businesses",
    description: "Run your shop, supermarket, wholesale or restaurant with DogoPOS. Manage sales, stock, expenses, staff and reports from your phone or computer. Built for Kenyan businesses.",
    image: ORIGIN + "/icons/icon-512.png",
    type: "WebSite"
  },
  // Dedicated landing pages carry their own page-specific metadata and schema.
};

const PRIVATE_PATHS = [
  "/dashboard.html", "/sell.html", "/catalog.html", "/customers.html",
  "/expenses.html", "/inventory.html", "/purchases.html", "/reports.html",
  "/settings.html", "/tables.html", "/team.html", "/equity.html",
  "/loans.html", "/fixedassets.html", "/payment-complete.html", "/my-dogo.html", "/marketplace-admin.html", "/marketplace-order.html", "/marketplace-orders.html",
  "/b2b.html", "/b2b-orders.html", "/b2b-sell.html", "/b2b-admin.html", "/b2b-intelligence.html", "/b2b-finance.html", "/b2b-global.html"
];

function addSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", CSP);
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function metadataMarkup(path, meta) {
  const canonical = ORIGIN + (path === "/" ? "/" : path);
  const softwareSchema = path === "/" ? {
    "@context": "https://schema.org",
    "@type": "Organization",
    "name": "DogoPOS",
    "url": ORIGIN,
    "logo": ORIGIN + "/icons/icon-512.png",
    "description": meta.description,
    "telephone": "+254114288034", "email": "hottventures5@gmail.com", "areaServed": {"@type":"Country","name":"Kenya"}
  } : {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "name": "DogoPOS",
    "applicationCategory": "BusinessApplication",
    "operatingSystem": "Web, Android",
    "url": canonical,
    "description": meta.description,
    "offers": { "@type": "Offer", "priceCurrency": "KES", "availability": "https://schema.org/InStock" }
  };
  const json = JSON.stringify(softwareSchema).replace(/</g, "\\u003c");
  return [
    '<meta name="description" content="' + meta.description.replace(/"/g, "&quot;") + '">',
    '<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1">',
    '<link rel="canonical" href="' + canonical + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="DogoPOS">',
    '<meta property="og:title" content="' + meta.title.replace(/"/g, "&quot;") + '">',
    '<meta property="og:description" content="' + meta.description.replace(/"/g, "&quot;") + '">',
    '<meta property="og:url" content="' + canonical + '">',
    '<meta property="og:image" content="' + meta.image + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + meta.title.replace(/"/g, "&quot;") + '">',
    '<meta name="twitter:description" content="' + meta.description.replace(/"/g, "&quot;") + '">',
    '<script type="application/ld+json">' + json + '</script>'
  ].join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Keep one public URL so Google does not split ranking signals.
    if (url.hostname.toLowerCase() === "www.dogopos.co.ke") {
      url.hostname = "dogopos.co.ke";
      return Response.redirect(url.toString(), ['GET','HEAD'].includes(request.method) ? 301 : 308);
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return addSecurityHeaders(await proxyApi(request, env));
    if (url.pathname.startsWith('/downloads/')) return addSecurityHeaders(await proxyDownload(request));
    // Merchant subdomains serve the one shared storefront. Accounts, checkout and every
    // other page stay on the main origin so sessions are never split across subdomains.
    const tenant = url.hostname.toLowerCase().match(/^([a-z0-9-]+)\.dogopos\.co\.ke$/);
    let assetRequest = request;
    if (tenant) {
      if (url.pathname === '/') assetRequest = new Request(new URL('/store', url), request);
      else if (!/^\/(assets|icons|images)\//.test(url.pathname)) return Response.redirect(ORIGIN + url.pathname + url.search, 302);
    } else if (/^\/s\/[^/]+\/?$/.test(url.pathname)) assetRequest = new Request(new URL('/store', url), request);
    let response = await env.ASSETS.fetch(assetRequest);
    const path = url.pathname.endsWith("/") ? url.pathname : url.pathname + "/";
    if (PRIVATE_PATHS.some((item) => url.pathname === item || url.pathname === item.replace(/\.html$/, "") || url.pathname.startsWith(item + "/"))) {
      const headers = new Headers(response.headers);
      headers.set("X-Robots-Tag", "noindex, nofollow");
      response = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    response = addSecurityHeaders(response);
    const meta = url.pathname === "/" ? SEO["/"] : null;
    const contentType = response.headers.get("content-type") || "";
    if (!meta || !contentType.includes("text/html") || request.method === "HEAD") return response;

    const markup = metadataMarkup(url.pathname.endsWith("/") ? url.pathname : url.pathname + "/", meta);
    return new HTMLRewriter()
      .on('meta[name="description"],link[rel="canonical"],meta[property^="og:"],meta[name^="twitter:"],script[data-dogo-seo]', { element(element) { element.remove(); } })
      .on("title", { element(element) { element.setInnerContent(meta.title); } })
      .on("head", { element(element) { element.append(markup, { html: true }); } })
      .on(".dogo-hero", {
        element(element) {
          element.after(
            '<nav aria-label="DogoPOS product guides" style="max-width:960px;margin:0 auto 34px;padding:0 20px;display:flex;flex-wrap:wrap;justify-content:center;gap:10px">' +
            '<a href="/pos-system-kenya/" style="padding:9px 14px;border:1px solid #dbe4dc;border-radius:999px;color:#14532d;text-decoration:none;font-weight:700">POS system in Kenya</a>' +
            '<a href="/inventory-management-kenya/" style="padding:9px 14px;border:1px solid #dbe4dc;border-radius:999px;color:#14532d;text-decoration:none;font-weight:700">Inventory management</a>' +
            '<a href="/restaurant-pos-kenya/" style="padding:9px 14px;border:1px solid #dbe4dc;border-radius:999px;color:#14532d;text-decoration:none;font-weight:700">Restaurant POS</a>' +
            '</nav>',
            { html: true }
          );
        }
      })
      .transform(response);
  }
};
