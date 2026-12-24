/* Register helpers that never touch checkout: price check, recent sales and the phone cart bar. */
(function () {
  'use strict';
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const matches = (products, query) => {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    return products.filter(p => String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q)).slice(0, 8);
  };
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
  window.DogoPosExtras = { matches, priceCheck, recentSales, cartBar };
})();
