/* Owner-only Market UX report and layout experiments. The database enforces ownership. */
(function () {
  'use strict';
  const host = () => document.getElementById('uxExperiments');
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '—';
  const money = v => 'KES ' + Number(v || 0).toLocaleString('en-KE', { maximumFractionDigits: 0 });
  // 95% Wilson interval: honest uncertainty on small samples.
  function wilson(k, n) {
    if (!n) return '—';
    const z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return (100 * Math.max(0, c - m)).toFixed(1) + '–' + (100 * Math.min(1, c + m)).toFixed(1) + '%';
  }
  const COLUMNS = [
    ['Experiment', g => g.experiment || 'none'], ['Arm', g => g.variant || '—'], ['Layout', g => g.layout], ['Visitors', g => g.visitors],
    ['Conversion', g => pct(g.converted, g.visitors)], ['95% range', g => wilson(g.converted, g.visitors)],
    ['Paid revenue / visitor', g => g.visitors ? money(g.revenue / g.visitors) : '—'], ['Avg paid order', g => g.paid_orders ? money(g.revenue / g.paid_orders) : '—'],
    ['Click rate', g => pct(g.clicks, g.impressions)], ['Search success', g => pct(g.searches_found, g.searches)],
    ['Cart abandonment', g => pct(g.abandoned, g.carted)], ['Checkout (median s)', g => g.checkout_ms ? Math.round(g.checkout_ms / 1000) : '—'],
    ['LCP p75 (s)', g => g.lcp_ms ? (g.lcp_ms / 1000).toFixed(2) : '—']
  ];
  async function save(values, status) {
    const { error } = await window.sb.rpc('dogo_ux_save', { p_id: values.id, p_control: values.control, p_treatment: values.treatment, p_share: values.share, p_status: status, p_days: values.days, p_min_sample: values.min });
    if (error) return alert(error.message);
    load();
  }
  function form() {
    const f = el('form'); f.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:12px 0';
    const field = (label, name, value, options) => {
      const l = el('label', label), i = el(options ? 'select' : 'input');
      i.name = name; if (options) options.forEach(o => i.append(el('option', o))); i.value = value; i.required = true; l.append(i); f.append(l);
    };
    field('Name (a-z, 0-9, -)', 'id', ''); field('Control', 'control', 'grid', ['grid', 'cards', 'list']); field('Treatment', 'treatment', 'cards', ['grid', 'cards', 'list']);
    field('Treatment %', 'share', '50'); field('Days', 'days', '14'); field('Minimum visitors per arm', 'min', '200');
    const b = el('button', 'Start experiment', 'btn-primary'); b.type = 'submit'; f.append(b);
    f.onsubmit = e => {
      e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      v.share = Number(v.share); v.days = Number(v.days); v.min = Number(v.min);
      if (confirm('Start showing the "' + v.treatment + '" layout to ' + v.share + '% of shoppers?')) save(v, 'running');
    };
    return f;
  }
  async function load() {
    const root = host(); if (!root || !window.sb) return;
    root.replaceChildren(el('h3', 'Market UX and layout experiments', 'card-title'), el('p', 'Loading…', 'card-sub'));
    const { data, error } = await window.sb.rpc('dogo_ux_report', { p_days: 30 });
    const note = root.lastChild;
    if (error) { note.textContent = 'Unavailable: ' + error.message + ' (apply supabase/dogo-experiments.sql first).'; return; }
    note.textContent = 'Last 30 days of real shopper events. Revenue counts paid or fulfilled orders only. Changes are never applied to the store automatically.';
    for (const x of data.experiments) {
      const row = el('p', x.id + ': ' + x.control + ' vs ' + x.treatment + ' (' + x.treatment_share + '% treatment) — ' + x.status + '. ');
      const arms = data.groups.filter(g => g.experiment === x.id);
      const n = arm => arms.filter(g => g.variant === arm).reduce((a, g) => a + g.visitors, 0);
      row.append(el('span', n('control') < x.min_sample || n('treatment') < x.min_sample ? 'Not enough data to compare yet (' + n('control') + ' / ' + n('treatment') + ' of ' + x.min_sample + '). ' : 'Minimum sample reached; compare the 95% ranges before deciding. '));
      const values = { id: x.id, control: x.control, treatment: x.treatment, share: x.treatment_share, days: 14, min: x.min_sample };
      const actions = x.status === 'running' ? [['Pause', 'paused'], ['Stop and roll back', 'stopped']] : x.status === 'paused' ? [['Resume', 'running'], ['Stop', 'stopped']] : [];
      for (const [label, status] of actions) { const b = el('button', label, 'btn-secondary'); b.type = 'button'; b.onclick = () => save(values, status); row.append(b); }
      root.append(row);
    }
    if (data.groups.length) {
      const wrap = el('div'); wrap.style.overflowX = 'auto';
      const table = el('table'), head = el('tr'); COLUMNS.forEach(([h]) => head.append(el('th', h))); table.append(head);
      data.groups.forEach(g => { const tr = el('tr'); COLUMNS.forEach(([, f]) => tr.append(el('td', String(f(g))))); table.append(tr); });
      wrap.append(table); root.append(wrap);
    } else root.append(el('p', 'No shopper events recorded yet.'));
    const m = data.merchants || {};
    root.append(el('p', 'Merchants: ' + (m.published || 0) + ' listed, ' + (m.with_orders || 0) + ' received an order in this period, ' + (m.retained || 0) + ' also had earlier orders.'), form());
  }
  window.dogoUxAdmin = { load, clear: () => host()?.replaceChildren() };
})();
