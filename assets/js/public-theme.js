(function () {
  'use strict';

  const STORAGE_KEY = 'dogopos_theme';
  const root = document.documentElement;

  function storedTheme() {
    try { return localStorage.getItem(STORAGE_KEY); } catch (_) { return null; }
  }

  function normalize(theme) {
    return theme === 'dark' || theme === 'neon' ? 'dark' : 'light';
  }

  function preferredTheme() {
    const saved = storedTheme();
    if (saved === 'dark' || saved === 'neon') return 'dark';
    if (saved === 'light' || saved === 'paper') return 'light';
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch (_) {
      return 'light';
    }
  }

  function applyTheme(theme, persist) {
    const next = normalize(theme);
    root.setAttribute('data-theme', next);
    root.style.colorScheme = next;

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#102b22' : '#f6f8e9');

    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, next); } catch (_) {}
    }

    document.querySelectorAll('[data-site-theme-toggle]').forEach((button) => {
      const target = next === 'dark' ? 'light' : 'dark';
      button.setAttribute('aria-pressed', String(next === 'dark'));
      button.setAttribute('aria-label', 'Switch to ' + target + ' theme');
      button.setAttribute('title', 'Switch to ' + target + ' theme');
      const icon = button.querySelector('[data-theme-icon]');
      if (icon) icon.textContent = next === 'dark' ? '☀' : '☾';
    });

    return next;
  }

  function bindControls() {
    document.querySelectorAll('[data-site-theme-toggle]').forEach((button) => {
      if (button.dataset.themeBound === 'true') return;
      button.dataset.themeBound = 'true';
      button.addEventListener('click', () => {
        applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
      });
    });
    applyTheme(root.getAttribute('data-theme') || preferredTheme(), false);
  }

  applyTheme(preferredTheme(), false);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls, { once: true });
  } else {
    bindControls();
  }

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) applyTheme(event.newValue || preferredTheme(), false);
  });

  try {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    if (media.addEventListener) {
      media.addEventListener('change', (event) => {
        if (storedTheme() === null) applyTheme(event.matches ? 'dark' : 'light', false);
      });
    }
  } catch (_) {}

  window.DogoSiteTheme = {
    get: () => root.getAttribute('data-theme') || preferredTheme(),
    set: (theme) => applyTheme(theme, true),
    toggle: () => applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true)
  };
})();
