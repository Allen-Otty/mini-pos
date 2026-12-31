/* Shared register quantity, scan, price check and navigation helpers. */
(function () {
  'use strict';
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const matches = (products, query) => {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    return products.filter(p => String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q)).slice(0, 8);
  };
  const measured = p => !p.track_serials && !p.portion_size && ['kg', 'g', 'litre', 'ml', 'metre'].includes(String(p.unit || '').toLowerCase());
  // A pack size in the name ("Biscuits 109g") suggests a packet, which is normally sold by the piece.
  const packSizeInName = p => /(^|[^\w.])\d+(?:[.,]\d+)?\s?(?:kgs?|g|gms?|grams?|ml|l|ltrs?|litres?|liters?)(?![a-z0-9])/i.test(String(p.name || ''));
  const looksPackaged = p => !p.archived && ['kg', 'g', 'litre', 'ml'].includes(String(p.unit || '').toLowerCase()) && packSizeInName(p);
  const quantity = (p, value) => {
    const raw = String(value).trim();
    if (!/^\d+(?:\.\d{1,3})?$/.test(raw)) return null;
    const q = Number(raw);
    return q > 0 && q <= 20000 && Number.isFinite(Number(p.stock)) && q <= Number(p.stock) &&
      (measured(p) || Number.isInteger(q)) ? q : null;
  };
  const byCode = (products, code) => {
    const q = String(code || '').trim().toLowerCase();
    if (!q) return undefined;
    const codes = p => [p.code, p.barcode].filter(Boolean).map(x => String(x).toLowerCase());
    return products.find(p => codes(p).includes(q)) ||
      (/^\d{12}$/.test(q) ? products.find(p => codes(p).includes('0' + q)) : undefined);
  };
  const moneyRound = x => Math.round((x + Number.EPSILON) * 100) / 100;
  function registerTotal(p, qty, mode, discount, bundleTotal) {
    const base = mode === 'wholesale' && p.wholesale_price != null
      ? moneyRound(qty * Number(p.wholesale_price)) : bundleTotal(qty, p.price, p.price_breaks);
    return moneyRound(base * (100 - discount) / 100);
  }
  function splitTender(total, cash) {
    if (!Number.isFinite(cash) || cash <= 0 || cash >= total || moneyRound(cash) !== cash) return null;
    return [{method:'cash',amount:cash},{method:'card',amount:moneyRound(total-cash)}];
  }
  function pickQuantity(p, current) {
    return new Promise(resolve => {
      const body = dialog('Quantity: ' + p.name);
      const d = body.parentElement, input = el('input', null, 'dogo-input');
      const error = el('p'), save = el('button', 'Confirm quantity', 'dogo-btn dogo-btn--primary');
      error.setAttribute('role', 'alert');
      input.type = 'number'; input.min = '0.001'; input.max = String(Math.min(20000, Number(p.stock)));
      input.step = '0.001'; input.inputMode = 'decimal'; input.value = current ? String(current) : '';
      input.setAttribute('aria-label', 'Quantity in ' + p.unit);
      let result = null;
      save.type = 'button';
      save.onclick = () => {
        result = quantity(p, input.value);
        if (result === null) { error.textContent = 'Enter a positive quantity up to ' + input.max + ' ' + p.unit + ' (3 decimal places).'; return; }
        d.close();
      };
      input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } };
      d.addEventListener('close', () => resolve(result), { once: true });
      body.append(el('p', 'Available: ' + p.stock + ' ' + p.unit), input, error, save);
      input.focus(); input.select();
    });
  }
  function dialog(title) {
    const d = el('dialog', null, 'dogo-card pos-dialog'), close = el('button', 'Close', 'dogo-btn dogo-btn--outline'), body = el('div');
    close.type = 'button'; close.onclick = () => d.close(); d.addEventListener('close', () => d.remove());
    d.setAttribute('aria-label', title); d.append(el('h2', title), body, close); document.body.append(d); d.showModal();
    return body;
  }
  function priceCheck(products, money) {
    const body = dialog('Price check'), input = el('input', null, 'dogo-input'), out = el('div');
    input.placeholder = 'Name or barcode'; input.setAttribute('aria-label', 'Product name or barcode');
    input.oninput = () => {
      const found = matches(products(), input.value);
      out.replaceChildren(...(found.length ? found.map(p => el('p', p.name + ' — ' + money(p.price) + (p.unit ? ' / ' + p.unit : '') + ' · ' + Number(p.stock) + ' in stock')) : [el('p', input.value.trim() ? 'No matching product.' : '')]));
    };
    body.append(input, out); input.focus();
  }
  async function recentSales(sb, businessId, money) {
    const body = dialog('Recent sales'); body.append(el('p', 'Loading…'));
    const { data, error } = await sb.from('sales').select('receipt_no,total,payment_method,created_at').eq('business_id', businessId).order('created_at', { ascending: false }).limit(15);
    if (error) return body.replaceChildren(el('p', 'Recent sales need a connection. Offline sales are saved on this device and sync later.'));
    body.replaceChildren(...(data.length ? data.map(s => el('p', s.receipt_no + ' · ' + money(s.total) + ' · ' + s.payment_method + ' · ' + new Date(s.created_at).toLocaleString('en-KE'))) : [el('p', 'No sales yet.')]));
  }
  function cartBar(cartEl, totalEl, countEl) {
    const bar = el('button', null, 'pos-cartbar'); bar.type = 'button';
    bar.onclick = () => cartEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const update = () => { bar.textContent = 'View order · ' + countEl.textContent + ' · ' + totalEl.textContent; bar.hidden = /^0 items/.test(countEl.textContent); };
    new MutationObserver(update).observe(countEl, { childList: true, characterData: true, subtree: true });
    new MutationObserver(update).observe(totalEl, { childList: true, characterData: true, subtree: true });
    // Hide while the order itself is on screen so it never covers the payment button.
    new IntersectionObserver(([x]) => bar.classList.toggle('is-away', x.isIntersecting)).observe(cartEl);
    update(); document.body.append(bar);
  }
  window.DogoPosExtras = { matches, looksPackaged, measured, quantity, byCode, registerTotal, splitTender, pickQuantity, priceCheck, recentSales, cartBar };
})();
