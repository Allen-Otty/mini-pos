/* Stories home for buyers. Built only from what the page has really loaded; empty sections stay hidden. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const chips = $('category-chips'), stores = $('stores'), rail = $('story-rail');
  if (!chips || !stores || !rail) return;
  const initials = () => chips.querySelectorAll('button').forEach(b => { b.textContent = b.textContent.split(' / ').pop(); b.dataset.initial = b.textContent.trim().charAt(0).toUpperCase(); });
  const stories = () => {
    const slides = [...stores.querySelectorAll('.store-card')].slice(0, 6).map(card => {
      const a = el('a', null, 'story-slide');
      a.href = card.querySelector('a').href;
      a.append(el('small', card.querySelector('p')?.textContent || ''), el('strong', card.querySelector('h3')?.textContent || ''), el('span', 'Visit shop'));
      return a;
    });
    rail.replaceChildren(...slides);
    rail.hidden = !slides.length || new URLSearchParams(location.search).has('shop');
  };
  new MutationObserver(initials).observe(chips, { childList: true });
  new MutationObserver(stories).observe(stores, { childList: true });
  initials(); stories();
  // Tapping a product's picture or name opens its details.
  document.addEventListener('click', e => {
    const hit = e.target.closest('.product-card .product-visual, .product-card h3');
    if (hit) hit.closest('.product-card').querySelector('.product-actions button').click();
  });
  $('mobile-wishlist-toggle').onclick = () => $('saved-toggle').click();
})();
