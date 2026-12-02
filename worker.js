const ORIGIN = "https://dogopos.co.ke";

const SEO = {
  "/": {
    title: "DogoPOS | POS, Stock & Sales Software for Kenyan Businesses",
    description: "Run your shop, supermarket, wholesale or restaurant with DogoPOS. Manage sales, stock, expenses, staff and reports from your phone or computer. Built for Kenyan businesses.",
    image: ORIGIN + "/icons/icon-512.png",
    type: "WebSite"
  },
  "/pos-system-kenya/": {
    title: "POS System Kenya | DogoPOS Sales & Business Management",
    description: "Explore DogoPOS, a point of sale system for Kenyan shops and SMEs. Record sales, manage stock, track staff and understand business performance on web and Android.",
    image: ORIGIN + "/icons/icon-512.png",
    type: "SoftwareApplication"
  },
  "/inventory-management-kenya/": {
    title: "Inventory Management Software Kenya | DogoPOS",
    description: "Track stock, product prices, restocking and low-stock levels with DogoPOS inventory management software for Kenyan retailers, wholesalers and growing businesses.",
    image: ORIGIN + "/icons/icon-512.png",
    type: "SoftwareApplication"
  },
  "/restaurant-pos-kenya/": {
    title: "Restaurant POS System Kenya | DogoPOS",
    description: "Manage restaurant orders, sales, kitchen workflows and business reports with DogoPOS. A practical POS platform for restaurants and hospitality businesses in Kenya.",
    image: ORIGIN + "/icons/icon-512.png",
    type: "SoftwareApplication"
  }
};

const PRIVATE_PATHS = [
  "/dashboard.html", "/sell.html", "/catalog.html", "/customers.html",
  "/expenses.html", "/inventory.html", "/purchases.html", "/reports.html",
  "/settings.html", "/tables.html", "/team.html", "/equity.html",
  "/loans.html", "/fixedassets.html", "/payment-complete.html"
];

function addSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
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
    "description": meta.description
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
      return Response.redirect(url.toString(), 301);
    }

    let response = await env.ASSETS.fetch(request);
    const path = url.pathname.endsWith("/") ? url.pathname : url.pathname + "/";
    if (PRIVATE_PATHS.some((item) => url.pathname === item || url.pathname.startsWith(item + "/"))) {
      const headers = new Headers(response.headers);
      headers.set("X-Robots-Tag", "noindex, nofollow");
      response = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    response = addSecurityHeaders(response);
    const meta = SEO[url.pathname] || SEO[path];
    const contentType = response.headers.get("content-type") || "";
    if (!meta || !contentType.includes("text/html") || request.method === "HEAD") return response;

    const markup = metadataMarkup(url.pathname.endsWith("/") ? url.pathname : url.pathname + "/", meta);
    return new HTMLRewriter()
      .on("title", { element(element) { element.setInnerContent(meta.title); } })
      .on("head", { element(element) { element.append(markup, { html: true }); } })
      .transform(response);
  }
};
