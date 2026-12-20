import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = p => fs.readFileSync(new URL('../'+p, import.meta.url),'utf8');

test('shopper pages share the DogoPOS skin, brand icon and component classes without the authenticated shell', () => {
  for (const name of ['marketplace.html','marketplace-order.html']) {
    const html=read(name);
    assert.match(html, /href="assets\/css\/theme\.css"[\s\S]*href="assets\/css\/marketplace\.css"/);
    assert.match(html, /<body class="dogo-market-shell dogo-clay">/);
    assert.match(html, /src="icons\/icon-192\.png"/);
    assert.match(html, /class="dogo-header market-header"/);
    assert.match(html, /class="dogo-btn dogo-btn--primary/);
    assert.match(html, /class="dogo-input"/);
    assert.doesNotMatch(html, /dogo-data\.js|app-shell\.js|dogoHeaderRoot/);
  }
  const theme=read('assets/css/theme.css');
  assert.match(theme, /@import url\("\.\/brand\.css"\)/);
  assert.match(theme, /body\.dogo-shell-v3, body\.dogo-market-shell \{[\s\S]*--clay-surface: var\(--dogo-brand-surface\)/);
  assert.match(theme, /body\.dogo-shell-v3, body\.dogo-market-shell \{ --dogo-lime-hi: var\(--dogo-brand-lime-hover\)/);
  const css=read('assets/css/marketplace.css');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|font-family\s*:/, 'Marketplace layout must not introduce a separate brand palette or font');
});

test('merchant marketplace stays inside the existing authenticated POS shell', () => {
  for (const name of ['marketplace-admin.html','marketplace-orders.html']) {
    const html=read(name);
    assert.match(html, /href="assets\/css\/theme\.css"/);
    assert.match(html, /id="dogoHeaderRoot"/);
    assert.match(html, /id="dogoNavRoot"/);
    assert.match(html, /src="assets\/js\/app-shell\.js"/);
    assert.match(html, /class="dogo-page-title"/);
    assert.match(html, /href="marketplace.html">View Dogo Market/);
    assert.doesNotMatch(html, /marketplace\.css/);
  }
});

test('runtime-generated shop cards and checkout controls use shared classes and hidden state is preserved', () => {
  const js=read('assets/js/marketplace.js');
  assert.match(js, /'dogo-card store-card'/);
  assert.match(js, /'dogo-card product-card'/);
  assert.match(js, /'dogo-btn dogo-btn--primary dogo-btn--block'/);
  assert.match(js, /qty=node\('input',null,'dogo-input'\)/);
  assert.match(read('assets/css/marketplace.css'), /\.dogo-market-shell \[hidden\] \{ display: none !important; \}/);
});
