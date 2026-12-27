/* Dogo Market layout choice, anonymous UX events and stable A/B assignment.
   Every call is best-effort: analytics must never block shopping. */
(function () {
  'use strict';
  const LAYOUTS = ['grid', 'cards', 'list'];
  const BY_CATEGORY = [
    ['list', /restaurant|menu|meal|food court|wholesale|bulk/i],
    ['cards', /fashion|cloth|shoe|boutique|electronic|phone|computer|furniture|hotel|accommodation/i],
    ['grid', /grocer|cereal|beverage|drink|household|cleaning/i]
  ];
  const categoryLayout = names => {
    const votes = {};
    for (const name of names) { const hit = BY_CATEGORY.find(([, re]) => re.test(name)); if (hit) votes[hit[0]] = (votes[hit[0]] || 0) + 1; }
    const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    return best && best[1] * 2 > names.length ? best[0] : null;
  };
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const assign = (visitor, x) => hash(visitor + ':' + x.id) % 100 < x.share ? 'treatment' : 'control';

  const read = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let visitor = null;
  const ensureVisitor = () => {
    visitor = read('dogo_ux_visitor');
    if (!visitor) { try { visitor = crypto.randomUUID(); write('dogo_ux_visitor', visitor); } catch (e) { visitor = null; } }
  };

  const endpoint = 'https://uzwomzkzqrpiumtnniik.supabase.co/rest/v1/rpc/';
  const key = 'sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D';
  const call = (name, body) => fetch(endpoint + name, { method: 'POST', keepalive: true, headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.ok ? r.json() : null).catch(() => null);

  let experiment = null, queue = [], timer = null, current = 'grid';
  // Do Not Track and Global Privacy Control switch collection off entirely.
  const browserOptOut = navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  let consent = !browserOptOut && read('dogo_ux_consent') === 'yes';
  let generation = 0;
  if (consent) ensureVisitor();
  const loadConfig = () => { const version = ++generation; return (consent ? call('dogo_ux_config', {}) : Promise.resolve(null)).then(x => {
    if (version === generation) experiment = consent && x && LAYOUTS.includes(x.control) && LAYOUTS.includes(x.treatment) ? x : null;
  }); };
  const flush = () => { timer = null; if (!consent || !queue.length || !visitor) return; const batch = queue.splice(0, 20); call('dogo_ux_track', { p_visitor: visitor, p_events: batch }); if (queue.length) timer = setTimeout(flush, 500); };

  const ux = {
    LAYOUTS, categoryLayout, assign,
    saved: () => { const v = read('dogo_market_layout'); return LAYOUTS.includes(v) ? v : null; },
    save: v => write('dogo_market_layout', LAYOUTS.includes(v) ? v : ''),
    /* Priority: the shopper's choice, then a running experiment, then the category default. */
    layout(categories) {
      const saved = ux.saved();
      if (saved) return (current = saved);
      if (experiment && visitor) return (current = experiment[assign(visitor, experiment)]);
      return (current = categoryLayout(categories) || 'grid');
    },
    track(event, extra) {
      if (!consent || !visitor) return;
      let id; try { id = crypto.randomUUID(); } catch (e) { return; }
      const e = Object.assign({ id, event, layout: current }, extra);
      if (experiment && !ux.saved()) { e.experiment = experiment.id; e.variant = assign(visitor, experiment); }
      queue.push(e);
      if (!timer) timer = setTimeout(flush, event === 'order_placed' ? 0 : 1500);
    },
    flush,
    hasConsent: () => consent,
    setConsent(enabled) {
      consent = !browserOptOut && enabled === true;
      write('dogo_ux_consent', consent ? 'yes' : 'no');
      if (consent) ensureVisitor();
      else { queue = []; experiment = null; visitor = null; try { localStorage.removeItem('dogo_ux_visitor'); } catch (e) {} }
      return (ux.ready = loadConfig());
    },
    ready: loadConfig()
  };
  addEventListener('pagehide', flush);
  try {
    let lcp = 0;
    new PerformanceObserver(list => { for (const p of list.getEntries()) lcp = Math.round(p.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true });
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && lcp) { ux.track('lcp', { value: Math.min(lcp, 3600000) }); lcp = 0; flush(); } });
  } catch (e) {}
  window.marketUx = ux;
  if (typeof document !== 'undefined') {
    const checkbox = document.getElementById('market-analytics-consent');
    if (checkbox) {
      checkbox.checked = consent;
      checkbox.disabled = browserOptOut;
      checkbox.addEventListener('change', () => { ux.setConsent(checkbox.checked); });
    }
  }
})();
