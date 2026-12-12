import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const themeScript = readFileSync(new URL('../assets/js/public-theme.js', import.meta.url), 'utf8');

function createBrowser({ stored = null, systemDark = false } = {}) {
  const values = new Map();
  if (stored !== null) values.set('dogopos_theme', stored);

  const attributes = {};
  const metaAttributes = {};
  const icon = { textContent: '' };
  const button = {
    dataset: {},
    attributes: {},
    clickHandler: null,
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelector(selector) { return selector === '[data-theme-icon]' ? icon : null; },
    addEventListener(name, handler) { if (name === 'click') this.clickHandler = handler; }
  };
  const root = {
    attributes,
    style: {},
    setAttribute(name, value) { attributes[name] = value; },
    getAttribute(name) { return attributes[name] || null; }
  };
  const meta = {
    setAttribute(name, value) { metaAttributes[name] = value; }
  };
  const windowListeners = {};
  const mediaListeners = [];
  const media = {
    matches: systemDark,
    addEventListener(name, handler) {
      if (name === 'change') mediaListeners.push(handler);
    }
  };
  const document = {
    documentElement: root,
    readyState: 'complete',
    querySelector(selector) {
      return selector === 'meta[name="theme-color"]' ? meta : null;
    },
    querySelectorAll(selector) {
      return selector === '[data-site-theme-toggle]' ? [button] : [];
    },
    addEventListener() {}
  };
  const window = {
    matchMedia() { return media; },
    addEventListener(name, handler) { windowListeners[name] = handler; }
  };
  const localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); }
  };

  vm.runInNewContext(themeScript, { window, document, localStorage });
  return { root, metaAttributes, button, icon, values, windowListeners, mediaListeners };
}

test('public pages share the same stylesheet, saved-theme controller and toggle', () => {
  const pages = [
    '../pos-system-kenya/index.html',
    '../inventory-management-kenya/index.html',
    '../restaurant-pos-kenya/index.html',
    '../download.html',
    '../website-page.html'
  ];

  for (const page of pages) {
    const html = readFileSync(new URL(page, import.meta.url), 'utf8');
    assert.match(html, /assets\/css\/public-site\.css/, page + ' should use shared public styles');
    assert.match(html, /assets\/js\/public-theme\.js/, page + ' should load shared theme state');
    assert.match(html, /data-site-theme-toggle/, page + ' should expose a theme toggle');
    assert.doesNotMatch(html, /<style>/i, page + ' should not carry a competing page-local theme');
  }
});

test('saved dark preference is applied immediately and updates browser theme colour', () => {
  const browser = createBrowser({ stored: 'dark', systemDark: false });
  assert.equal(browser.root.getAttribute('data-theme'), 'dark');
  assert.equal(browser.root.style.colorScheme, 'dark');
  assert.equal(browser.metaAttributes.content, '#102b22');
  assert.equal(browser.button.attributes['aria-label'], 'Switch to light theme');
  assert.equal(browser.icon.textContent, '☀');
});

test('theme toggle persists the choice for the next page visit', () => {
  const browser = createBrowser({ stored: 'dark' });
  browser.button.clickHandler();
  assert.equal(browser.root.getAttribute('data-theme'), 'light');
  assert.equal(browser.values.get('dogopos_theme'), 'light');
  assert.equal(browser.metaAttributes.content, '#f6f8e9');
  assert.equal(browser.button.attributes['aria-label'], 'Switch to dark theme');
});

test('saved light preference takes precedence over the operating-system dark setting', () => {
  const browser = createBrowser({ stored: 'light', systemDark: true });
  assert.equal(browser.root.getAttribute('data-theme'), 'light');
});

test('system preference is used when no saved choice exists and follows later changes', () => {
  const browser = createBrowser({ stored: null, systemDark: false });
  assert.equal(browser.root.getAttribute('data-theme'), 'light');
  browser.mediaListeners[0]({ matches: true });
  assert.equal(browser.root.getAttribute('data-theme'), 'dark');
});

test('theme changes in another tab are reflected without reloading', () => {
  const browser = createBrowser({ stored: 'light' });
  browser.values.set('dogopos_theme', 'dark');
  browser.windowListeners.storage({ key: 'dogopos_theme', newValue: 'dark' });
  assert.equal(browser.root.getAttribute('data-theme'), 'dark');
});
