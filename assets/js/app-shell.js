/* ==========================================================================
   Dogo POS — shared app shell (header + nav grid)
   Every page calls DogoShell.render({ active: 'dashboard', businessName })
   once its #dogoHeaderRoot / #dogoNavRoot elements exist. Keeping this in
   one file means the nav only has to be edited in one place when a page
   is added, renamed, or reordered.
   ========================================================================== */

(function () {
  const ICONS = {
    overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg>',
    contacts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c0-1.7 1.6-3 3-3s3 1.3 3 3"/><line x1="14" y1="9" x2="18" y2="9"/><line x1="14" y1="13" x2="18" y2="13"/></svg>',
    products: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><line x1="12" y1="13" x2="12" y2="21"/></svg>',
    purchases: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2 3h2l2.4 12.4a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L21 7H6"/></svg>',
    sales: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3v5h5"/><path d="M6 3h8l5 5v13H6z"/><line x1="9" y1="12" x2="15" y2="12"/><line x1="9" y1="16" x2="15" y2="16"/></svg>',
    inventory: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/></svg>',
    expenses: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2 3h2l2.4 12.4a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L21 7H6"/></svg>',
    reports: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg>',
    fixedassets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><path d="M3 9l9-5 9 5"/></svg>',
    loans: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/><line x1="6" y1="14" x2="10" y2="14"/></svg>',
    equity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 17 9 11 13 15 21 6"/><polyline points="14 6 21 6 21 13"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9c.2.6.7 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    pill: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 20.5l10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7z"/><line x1="8.5" y1="8.5" x2="15.5" y2="15.5"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>',
    invoice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16l3-2 3 2 3-2 3 2 3-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
    kitchen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 13.87A4 4 0 0 1 7.41 6a5.11 5.11 0 0 1 9.18 0A4 4 0 0 1 18 13.87V21H6z"/><line x1="6" y1="17" x2="18" y2="17"/></svg>',
    tables: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="11 17 6 12 11 7"/><polyline points="18 17 13 12 18 7"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M15 9.5a3 3 0 0 0-3-1.5c-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.3-1.3 2.2-3 2.2a3.3 3.3 0 0 1-3-1.5"/><line x1="12" y1="6" x2="12" y2="8"/><line x1="12" y1="16" x2="12" y2="18"/></svg>',
    staff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 6-6h2"/><circle cx="18" cy="17" r="3"/><path d="M18 12v2M18 20v2M13.8 14.5l1.7 1M20.5 18.5l1.7 1M13.8 19.5l1.7-1M20.5 15.5l1.7-1"/></svg>',
    dot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>'
  };

  // Single source of truth for every page in the app. Add a page here and it
  // shows up in the nav grid on every other page automatically.
  const BUILT = {
    dashboard: true,
    customers: true,
    catalog: true,
    purchases: true,
    sell: true,
    invoices: true,
    tables: true,
    orders: true,
    kitchen: true,
    bills: true,
    inventory: true,
    expenses: true,
    reports: true,
    fixedassets: true,
    loans: true,
    equity: true,
    settings: true,
    team: true,
    marketplace: true,
    operations: true,
    b2b: true
  };
  // NOTE: 'Legacy Modules' link is added to the nav panel below
  const LEGACY = 'index.html?legacy=1';

  // ------------------------------------------------------------------------
  // Menu definition. One list, filtered and re-labelled per business type, so
  // a pharmacy sees Medicines / Patients / Stock & Expiry while a restaurant
  // sees Take Orders / Kitchen Board / Settle Bills, and so on.
  //   only: [types]  -> shown only for those business types
  //   not:  [types]  -> hidden for those business types
  //   labels: {type: 'Label'} -> per-type wording (falls back to `label`)
  // ------------------------------------------------------------------------
  // Seven merchant sections; platform administration uses a separate workspace.
  const MENU = [
    { label: 'Overview', icon: 'overview', children: [
      { id: 'dashboard', label: 'Dashboard', href: 'dashboard.html', icon: 'overview' },
      { id: 'reports', label: 'Reports', href: 'reports.html', icon: 'reports' }
    ]},
    { label: 'Sales', icon: 'sales', children: [
      { id: 'sell', label: 'New Sale', href: 'sell.html', icon: 'sales', not: ['restaurant'],
        labels: { pharmacy: 'Point of Sale', kiosk: 'Quick Sale', boutique: 'Checkout', wines: 'Till', agrovet: 'Counter', wholesale: 'Wholesale Sale' } },
      { id: 'orders', label: 'Take Orders', href: 'orders.html', icon: 'sales', only: ['restaurant'] },
      { id: 'kitchen', label: 'Kitchen Board', href: 'kitchen.html', icon: 'kitchen', only: ['restaurant'] },
      { id: 'tables', label: 'Menu & Tables', href: 'tables.html', icon: 'tables', only: ['restaurant'] },
      { id: 'bills', label: 'Settle Bills', href: 'bills.html', icon: 'invoice', only: ['restaurant'] },
      { id: 'invoices', label: 'Invoices', href: 'invoices.html#invoice', icon: 'invoice', not: ['kiosk', 'restaurant'] },
      { id: 'quotes', label: 'Quotations', href: 'invoices.html#quote', icon: 'invoice', not: ['kiosk', 'restaurant'] },
      { id: 'creditnotes', label: 'Credit Notes', href: 'invoices.html#credit_note', icon: 'loans', not: ['kiosk', 'restaurant'] },
      { admin: true, id: 'b2borders', label: 'B2B Orders', href: 'b2b-orders.html', icon: 'invoice' },
      { admin: true, id: 'b2bsell', label: 'Sell Wholesale', href: 'b2b-sell.html', icon: 'truck' }
    ]},
    { label: 'Inventory', icon: 'inventory', labels: { restaurant: 'Menu & Stock' }, children: [
      { id: 'catalog', label: 'Products', href: 'catalog.html', icon: 'products',
        labels: { pharmacy: 'Medicines', restaurant: 'Menu Items', sme: 'Services & Products', agrovet: 'Agrovet Stock', hardware: 'Stock Items', wines: 'Wines & Spirits', kiosk: 'Kiosk Items', wholesale: 'Wholesale Stock' } },
      { id: 'inventory', label: 'Stock Levels', href: 'inventory.html', icon: 'inventory',
        labels: { pharmacy: 'Stock & Expiry', agrovet: 'Stock & Expiry', restaurant: 'Ingredients & Stock', wines: 'Stock & Counts' } },
      { id: 'po', label: 'Purchase Orders', href: 'purchases.html#orders', icon: 'invoice' },
      { id: 'grn', label: 'Goods Received', href: 'purchases.html#receipts', icon: 'truck' },
      { id: 'suppliers', label: 'Suppliers', href: 'purchases.html#suppliers', icon: 'users' },
      { admin: true, id: 'b2bintel', label: 'Reorder Insights', href: 'b2b-intelligence.html', icon: 'reports' },
      { admin: true, id: 'b2b', label: 'Wholesale Market', href: 'b2b.html', icon: 'products' },
      { admin: true, id: 'b2bglobal', label: 'Global Sourcing', href: 'b2b-global.html', icon: 'truck' }
    ]},
    { label: 'My Store', icon: 'products', children: [
      { id: 'marketplace', label: 'Storefront & Publishing', href: 'marketplace-admin.html', icon: 'products', admin: true },
      { admin: true, id: 'online', label: 'Online Orders', href: 'marketplace-orders.html', icon: 'truck' },
      { admin: true, id: 'set_pay', label: 'Paystack Setup', href: 'settings.html#tab-paystack', icon: 'wallet' },
      { admin: true, id: 'operations', label: 'Store Analytics & Operations', href: 'operations.html', icon: 'reports' }
    ]},
    { label: 'Customers', icon: 'users', labels: { pharmacy: 'Patients', agrovet: 'Farmers', restaurant: 'Guests' }, children: [
      { id: 'customers', label: 'Customers', href: 'customers.html', icon: 'users',
      labels: { pharmacy: 'Patients & Contacts', agrovet: 'Farmers', boutique: 'Shoppers', sme: 'Clients', restaurant: 'Guests', wholesale: 'Customers & Credit' } }
    ]},
    { label: 'Finance', icon: 'wallet', children: [
      { id: 'expenses', label: 'Expenses', href: 'expenses.html', icon: 'expenses' },
      { id: 'suppay', label: 'Supplier Payments', href: 'purchases.html#payments', icon: 'wallet' },
      { id: 'fixedassets', label: 'Fixed Assets', href: 'fixedassets.html', icon: 'fixedassets', not: ['kiosk'] },
      { id: 'loans', label: 'Loans', href: 'loans.html', icon: 'loans', not: ['kiosk'] },
      { id: 'equity', label: 'Equity', href: 'equity.html', icon: 'equity', not: ['kiosk'] },
      { admin: true, id: 'b2bfinance', label: 'Merchant Finance', href: 'b2b-finance.html', icon: 'wallet' }
    ]},
    { label: 'Settings', icon: 'settings', children: [
      { admin: true, id: 'set_general', label: 'General', href: 'settings.html#tab-business', icon: 'settings' },
      { admin: true, id: 'team', label: 'Staff Members', href: 'team.html', icon: 'users' },
      { admin: true, id: 'branches', label: 'Branches', href: 'settings.html#tab-team', icon: 'tables' },
      { admin: true, id: 'set_receipt', label: 'Receipt & Invoice', href: 'settings.html#tab-receipt', icon: 'invoice' },
      { admin: true, id: 'set_tax', label: 'Tax (eTIMS)', href: 'settings.html#tab-etims', icon: 'reports' },
      { admin: true, id: 'set_hw', label: 'Hardware', href: 'settings.html#tab-hardware', icon: 'tables' },
      { admin: true, id: 'set_look', label: 'Appearance', href: 'settings.html#tab-appearance', icon: 'settings' },
      { admin: true, id: 'set_acct', label: 'Account & Security', href: 'settings.html#tab-account', icon: 'staff' },
      { admin: true, id: 'my_dogo', label: 'My Dogo', href: 'my-dogo.html?account=1', icon: 'staff' },
    ]}
  ];

  // Pages not yet migrated open the existing app so no nav link is ever a dead end.
  const hrefFor = item => item.href;

  // Accepts the short signup value ("Hotel", "SME") or the long label ("Hotel / Restaurant").
  function typeKey(raw) {
    const t = String(raw || '').toLowerCase();
    if (t.includes('pharm') || t.includes('chemist')) return 'pharmacy';
    if (t.includes('agro')) return 'agrovet';
    if (t.includes('boutique') || t.includes('fashion')) return 'boutique';
    if (t.includes('wine') || t.includes('spirit') || t.includes('liquor')) return 'wines';
    if (t.includes('hotel') || t.includes('restaurant')) return 'restaurant';
    if (t.includes('hardware')) return 'hardware';
    if (t.includes('supermarket')) return 'supermarket';
    if (t.includes('wholesale')) return 'wholesale';
    if (t.includes('kiosk') || t.includes('kibanda')) return 'kiosk';
    if (t.includes('sme') || t.includes('general') || t.includes('service')) return 'sme';
    return 'retail';
  }
  const TYPE_LABEL = { pharmacy: 'Pharmacy', agrovet: 'Agrovet', boutique: 'Boutique', wines: 'Wines & Spirits', restaurant: 'Hotel / Restaurant',
    hardware: 'Hardware', supermarket: 'Supermarket', wholesale: 'Wholesale', kiosk: 'Kiosk', sme: 'SME / Services', retail: 'Retail Shop' };

  const STORE_KEY = 'dogo_biz_type';
  function rememberedType() { try { return localStorage.getItem(STORE_KEY) || ''; } catch (e) { return ''; } }
  function remember(raw) { try { if (raw) localStorage.setItem(STORE_KEY, raw); } catch (e) {} }

  // The menu for one business type: a tree of links and expandable groups.
  function menuFor(raw, showTables, flags) {
    flags = flags || {};
    let key = typeKey(raw);
    if (!raw && showTables) key = 'restaurant';
    const managerOnly = new Set(['reports','po','grn','suppliers','expenses','suppay','fixedassets','loans','equity']);
    const ok = i => (flags.role !== 'teller' || !managerOnly.has(i.id)) && (!i.only || i.only.includes(key)) && (!i.not || !i.not.includes(key)) && (!i.platform || flags.platform) && (!i.admin || flags.admin === true);
    const make = i => ({
      id: i.id, label: (i.labels && i.labels[key]) || i.label,
      href: i.href ? hrefFor(i) : '', icon: (i.icons && i.icons[key]) || i.icon
    });
    const out = [];
    MENU.filter(ok).forEach(i => {
      if (!i.children) { out.push(make(i)); return; }
      const kids = i.children.filter(ok).map(make);
      if (!kids.length) return;
      // A one-link workspace is a direct link that keeps the workspace name.
      if (kids.length === 1) { out.push(Object.assign({}, kids[0], { label: (i.labels && i.labels[key]) || i.label, icon: i.icon })); return; }
      out.push({ label: (i.labels && i.labels[key]) || i.label, icon: i.icon, children: kids });
    });
    return out;
  }
  const flat = tree => tree.reduce((a, n) => a.concat(n.children ? n.children : [n]), []);
  const NAV_ITEMS = flat(menuFor('', false));

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---- Notifications: stock alerts and expiring batches, read live from the business data ---- */
  async function buildNotifications() {
    const D = window.DogoData; if (!D || !D.sb) return [];
    const out = [];
    try {
      const r = await D.sb.from('products').select('name,stock,reorder_level,archived').limit(1000);
      const rows = (r.data || []).filter(p => !p.archived);
      const none = rows.filter(p => Number(p.stock) <= 0);
      const low = rows.filter(p => Number(p.stock) > 0 && Number(p.stock) <= Number(p.reorder_level || 0));
      none.slice(0, 5).forEach(p => out.push({ id: 'o:' + p.name, tone: 'danger', title: p.name + ' is out of stock', sub: 'Restock to keep selling', href: 'inventory.html' }));
      if (none.length > 5) out.push({ id: 'o+', tone: 'danger', title: (none.length - 5) + ' more items out of stock', sub: 'See Stock Levels', href: 'inventory.html' });
      low.slice(0, 5).forEach(p => out.push({ id: 'l:' + p.name + ':' + p.stock, tone: 'warn', title: p.name + ' is running low', sub: p.stock + ' left (reorder at ' + (p.reorder_level || 0) + ')', href: 'inventory.html' }));
      if (low.length > 5) out.push({ id: 'l+', tone: 'warn', title: (low.length - 5) + ' more items running low', sub: 'See Stock Levels', href: 'inventory.html' });
    } catch (e) {}
    try {
      const ex = await D.sb.rpc('expiry_alerts', { p_days: 60 });
      const rows = (ex && ex.data) || [];
      const expired = rows.filter(r => r.status === 'expired').length;
      if (expired) out.push({ id: 'x:' + expired, tone: 'danger', title: expired + ' batch' + (expired === 1 ? '' : 'es') + ' expired', sub: 'Remove from sale', href: 'dashboard.html' });
      if (rows.length - expired > 0) out.push({ id: 'e:' + (rows.length - expired), tone: 'warn', title: (rows.length - expired) + ' batch' + (rows.length - expired === 1 ? '' : 'es') + ' expiring within 60 days', sub: 'Check expiry list', href: 'dashboard.html' });
    } catch (e) {}
    return out;
  }
  async function loadNotifications(opening) {
    const body = document.getElementById('dogoNotifBody'), dot = document.getElementById('dogoBellDot');
    if (!body) return;
    const list = await buildNotifications();
    const sig = list.map(n => n.id).join('|');
    let seen = ''; try { seen = localStorage.getItem('dogo_notif_seen') || ''; } catch (e) {}
    if (opening) { try { localStorage.setItem('dogo_notif_seen', sig); } catch (e) {} seen = sig; }
    if (dot) dot.style.display = (list.length && sig !== seen) ? '' : 'none';
    body.innerHTML = list.length
      ? list.map(n => `<a class="dogo-notif__row dogo-notif__row--${n.tone}" href="${esc(n.href)}"><span class="dogo-notif__dot"></span><span><b>${esc(n.title)}</b><small>${esc(n.sub)}</small></span></a>`).join('')
      : '<div class="dogo-notif__empty">You are all caught up. No alerts right now.</div>';
  }

  /* ---- One-tap app update (installed Android / Windows apps only) ---- */
  async function checkAppUpdate() {
    try {
      const U = window.DOGO_UPDATE, cur = Number(window.DOGO_BUILD || 0);
      if (!U || !cur || !navigator.onLine) return;
      const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) || /electron/i.test(navigator.userAgent);
      if (!native || sessionStorage.getItem('dogo_upd_later') === '1') return;
      const last = Number(localStorage.getItem('dogo_upd_checked') || 0);
      if (Date.now() - last < 6 * 3600 * 1000 && localStorage.getItem('dogo_upd_new') !== '1') return;
      localStorage.setItem('dogo_upd_checked', String(Date.now()));
      const txt = await (await fetch(U.base + 'assets/js/app-version.js?t=' + Date.now(), { cache: 'no-store' })).text();
      const m = txt.match(/DOGO_BUILD\s*=\s*(\d+)/);
      if (!m || Number(m[1]) <= cur) { localStorage.removeItem('dogo_upd_new'); return; }
      localStorage.setItem('dogo_upd_new', '1');
      if (document.getElementById('dogoUpdBar')) return;
      const bar = document.createElement('div'); bar.id = 'dogoUpdBar'; bar.className = 'dogo-updbar';
      bar.innerHTML = '<span>A new version of Dogo POS is ready.</span><button type="button" class="dogo-updbar__go">Update</button><button type="button" class="dogo-updbar__x" aria-label="Later">&times;</button>';
      document.body.appendChild(bar);
      const updateButton = bar.querySelector('.dogo-updbar__go');
      const updateMessage = bar.querySelector('span');
      updateButton.onclick = async () => {
        if (/electron/i.test(navigator.userAgent)) { location.href = U.exe; return; }
        const updater = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppUpdater;
        if (!updater || typeof updater.downloadAndInstall !== 'function') {
          updateMessage.textContent = 'Open the APK download in your browser, then tap the downloaded file to install.';
          window.open(U.apk, '_system');
          return;
        }
        updateButton.disabled = true;
        updateButton.textContent = 'Downloading…';
        updateMessage.textContent = 'Downloading the update. Keep Dogo POS open until Android opens the installer.';
        try {
          await updater.downloadAndInstall({ url: U.apk });
          updateButton.textContent = 'Preparing…';
          updateMessage.textContent = 'Download started. Android will ask you to approve the installation.';
        } catch (error) {
          updateButton.disabled = false;
          updateButton.textContent = 'Retry update';
          updateMessage.textContent = (error && error.message) || 'Could not download the update. Check your connection and try again.';
        }
      };
      bar.querySelector('.dogo-updbar__x').onclick = () => { try { sessionStorage.setItem('dogo_upd_later', '1'); } catch (e) {} bar.remove(); };
    } catch (e) {}
  }
  if (typeof window !== 'undefined') setTimeout(checkAppUpdate, 5000);

  const COLLAPSE_KEY = 'dogo_sidebar_collapsed';
  const isCollapsed = () => { try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch (e) { return false; } };
  function applyCollapsed(on) {
    document.body.classList.toggle('dogo-sidebar-collapsed', !!on);
    try { localStorage.setItem(COLLAPSE_KEY, on ? '1' : '0'); } catch (e) {}
  }

  function initials(n) { return (String(n || 'D').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2) || 'D').toUpperCase(); }

  function renderHeader(root, opts, tree) {
    const all = flat(tree);
    let crumb = '<a href="dashboard.html">Home</a>';
    tree.forEach(n => {
      if (n.href && isCur(n.href) && n.id !== 'dashboard') crumb += `<span class="dogo-topbar__crumb-sep">›</span><b>${esc(n.label)}</b>`;
      if (n.children) n.children.forEach(c => { if (isCur(c.href)) crumb += `<span class="dogo-topbar__crumb-sep">›</span><span>${esc(n.label)}</span><span class="dogo-topbar__crumb-sep">›</span><b>${esc(c.label)}</b>`; });
    });
    if (curFile() === 'dashboard.html') crumb += `<span class="dogo-topbar__crumb-sep">›</span><b>Dashboard</b>`;
    const who = opts.userName || opts.businessName || 'Dogo POS';
    root.innerHTML = `
      <header class="dogo-header dogo-topbar">
        <button class="dogo-header__icon-btn dogo-topbar__menu" id="dogoNavToggle" aria-label="Menu">${ICONS.menu}</button>
        ${curFile() === 'dashboard.html' ? '' : '<button class="dogo-header__icon-btn dogo-topbar__back" id="dogoBackBtn" aria-label="Back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>'}
        <a href="dashboard.html" class="dogo-header__brand dogo-topbar__brand">
          <span class="dogo-header__logo"><img src="icons/icon-192.png" alt="Dogo POS"></span>
          <span>${esc(opts.businessName || 'Dogo POS')}</span>
        </a>
        <div class="dogo-topbar__crumb">${crumb}</div>
        <div class="dogo-header__actions"><a class="dogo-workspace-link" href="marketplace.html" aria-label="Switch to shopping">Shop</a>
          <button type="button" class="dogo-topbar__bell" id="dogoBell" aria-label="Notifications">${ICONS.bell}<i id="dogoBellDot" style="display:none"></i></button>
          <div class="dogo-topbar__user">
            <span class="dogo-avatar">${opts.avatarUrl ? `<img src="${esc(opts.avatarUrl)}" alt="" onerror="this.remove()">` : ""}<span>${esc(initials(who))}</span></span>
            <span class="dogo-topbar__who"><b>${esc(who)}</b><small>${esc(opts.roleLabel || opts.typeLabel || '')}</small></span>
          </div>
          <button class="dogo-header__icon-btn dogo-topbar__logout" id="dogoLogoutBtn" aria-label="Log out">${ICONS.logout}</button>
        </div>
      </header>
      <div class="dogo-notif" id="dogoNotif" role="dialog" aria-label="Notifications"><div class="dogo-notif__hd"><b>Notifications</b><button type="button" id="dogoNotifX" aria-label="Close">&times;</button></div><div id="dogoNotifBody"><div class="dogo-notif__empty">Loading...</div></div></div>
    `;
    const toggle = root.querySelector('#dogoNavToggle');
    const logout = root.querySelector('#dogoLogoutBtn');
    const backB = root.querySelector('#dogoBackBtn'); if (backB) backB.addEventListener('click', () => window.DogoBack());
    const jump = root.querySelector('#dogoJump');
    const bell = root.querySelector('#dogoBell'), panel = root.querySelector('#dogoNotif');
    if (bell && panel) {
      bell.addEventListener('click', (e) => { e.stopPropagation(); const open = !panel.classList.contains('open'); panel.classList.toggle('open', open); if (open) loadNotifications(true); });
      root.querySelector('#dogoNotifX').addEventListener('click', () => panel.classList.remove('open'));
      document.addEventListener('click', (e) => { if (panel.classList.contains('open') && !panel.contains(e.target)) panel.classList.remove('open'); });
      setTimeout(() => loadNotifications(false), 1200);
      if (!window.__dogoNotifTimer) window.__dogoNotifTimer = setInterval(() => loadNotifications(false), 300000);
    }
    if (toggle) toggle.addEventListener('click', () => document.body.classList.toggle('dogo-nav-open'));
    if (logout && typeof opts.onLogout === 'function') logout.addEventListener('click', opts.onLogout);
    if (jump) {
      const go = () => {
        const q = jump.value.trim().toLowerCase();
        if (!q) return;
        const hit = all.find(i => i.label.toLowerCase() === q) || all.find(i => i.label.toLowerCase().includes(q));
        if (hit) window.location.href = hit.href;
      };
      jump.addEventListener('change', go);
      jump.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    }
  }

  const curFile = () => (location.pathname.split('/').pop() || 'index.html');
  function isCur(href) {
    if (!href) return false;
    const [f, h] = href.split('#');
    const last = f.split('?')[0].split('/').pop();
    if (last !== curFile()) return false;
    const hash = location.hash.replace('#', '');
    return h ? h === hash || (!hash && h === DEFAULT_HASH[last]) : true;
  }
  const DEFAULT_HASH = { 'invoices.html': 'invoice', 'purchases.html': 'orders', 'settings.html': 'tab-business' };

  // One palette shared by the shop, Dogo ID and merchant workspace.
  const THEMES = window.DogoTheme?.THEMES || {};
  function applyTheme(color, remember=false) {
    return window.DogoTheme?.apply(remember ? color : window.DogoTheme.read(),remember);
  }

  // Back button / swipe-back (Android app calls this): close what is open first, then go back a page.
  // Returns 'handled', or 'exit' when already at the home screen (the app then asks for a second press).
  window.DogoBack = function () {
    try {
      const dialog=document.querySelector('dialog[open]');
      if(dialog){dialog.close();return 'handled';}
      const chat = document.getElementById('dgh');
      if (chat && getComputedStyle(chat).display !== 'none') { const x = chat.querySelector('header button'); if (x) x.click(); return 'handled'; }
      const m = document.querySelector('.dogo-modal.open, .modal-overlay.open, .modal-overlay.active');
      if (m) { const c = m.querySelector('[data-close], .dogo-modal__close, .modal-close, .btn-cancel, #closeBtn'); if (c) c.click(); else m.classList.remove('open', 'active'); return 'handled'; }
      if (document.body.classList.contains('dogo-nav-open')) { document.body.classList.remove('dogo-nav-open'); return 'handled'; }
      if (document.body.classList.contains('dogo-search-open')) { document.body.classList.remove('dogo-search-open'); return 'handled'; }
      const f = curFile();
      if (f === 'dashboard.html' || f === '' || f === 'index.html') return 'exit';
      if (history.length > 1) { history.back(); return 'handled'; }
      location.href = 'dashboard.html'; return 'handled';
    } catch (e) { return 'exit'; }
  };

  const OPEN_KEY = 'dogo_nav_open';
  function openSet() { try { return JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'); } catch (e) { return []; } }
  function saveOpen(a) { try { localStorage.setItem(OPEN_KEY, JSON.stringify(a)); } catch (e) {} }

  // Platform admin only: pick any business to see it exactly as its owner would, and test it.
  function switcher(opts) {
    const pl = opts.platform;
    if (!pl || !pl.businesses || !pl.businesses.length) return '';
    const testing = pl.activeId && pl.activeId !== pl.ownId;
    return `<div class="dogo-switch ${testing ? 'is-testing' : ''}">
      <label for="dogoBizSel">${testing ? 'Testing as' : 'Business'}</label>
      <select id="dogoBizSel">${pl.businesses.map(b => `<option value="${esc(b.id)}" ${b.id === pl.activeId ? 'selected' : ''}>${esc(b.name)} (${esc(b.business_type || '')})</option>`).join('')}</select>
      ${testing ? '<button type="button" id="dogoBizBack">Back to my business</button>' : ''}
    </div>`;
  }

  function mobileLinks(tree) {
    const all=flat(tree);
    const first=(...ids)=>ids.map(id=>all.find(i=>i.id===id)).find(Boolean);
    return [[first('dashboard'),'Home'],[first('inventory','catalog'),'Stock'],[first('sell','orders'),'Sell'],[first('marketplace'),'Store']].filter(([item])=>item).map(([item,label])=>({...item,label}));
  }
  function renderNav(root, opts, tree) {
    const opened = openSet();
    const link = (i, sub) => `<a class="dogo-nav-item ${sub ? 'dogo-nav-sub' : ''} ${isCur(i.href) ? 'is-active' : ''}" href="${i.href}" title="${esc(i.label)}">
        <span class="dogo-nav-ico">${ICONS[i.icon] || ICONS.dot}</span><span class="dogo-nav-label">${esc(i.label)}</span></a>`;
    const node = n => {
      if (!n.children) return link(n, false);
      const hasActive = n.children.some(c => isCur(c.href));
      const open = hasActive || opened.includes(n.label);
      return `<div class="dogo-nav-group ${open ? 'is-open' : ''}" data-g="${esc(n.label)}">
        <button type="button" class="dogo-nav-item dogo-nav-parent ${hasActive ? 'has-active' : ''}" aria-expanded="${open}">
          <span class="dogo-nav-ico">${ICONS[n.icon] || ''}</span><span class="dogo-nav-label">${esc(n.label)}</span><span class="dogo-nav-chev">${ICONS.chevron}</span>
        </button>
        <div class="dogo-nav-children">${n.children.map(c => link(c, true)).join('')}</div>
      </div>`;
    };
    const who = opts.userName || opts.businessName || 'Dogo POS';
    root.innerHTML = `
      <nav class="dogo-nav-panel dogo-sidebar" id="dogoNavPanel" aria-label="Main menu">
        <div class="dogo-sidebar__brand">
          <span class="dogo-sidebar__logo"><img src="${esc(opts.logoUrl || 'icons/icon-192.png')}" alt="" onerror="this.onerror=null;this.src='icons/icon-192.png'"></span>
          <span class="dogo-sidebar__brand-text"><b>${esc(opts.businessName || 'Dogo POS')}</b><small>${esc(opts.typeLabel || '')}</small></span>
          <button class="dogo-sidebar__collapse" id="dogoCollapseBtn" aria-label="Collapse menu">${ICONS.collapse}</button>
          <button class="dogo-sidebar__close" id="dogoCloseBtn" aria-label="Close menu">&times;</button>
        </div>
        <div class="dogo-workspace-switch" aria-label="Dogo workspaces"><span aria-current="page">Business</span><a href="marketplace.html">Switch to Shopping</a><a href="my-dogo.html?account=1">My Dogo</a></div>
        ${flat(tree).find(i=>i.id==='sell'||i.id==='orders') ? '<a class="dogo-btn dogo-btn--primary dogo-new-sale" href="'+flat(tree).find(i=>i.id==='sell'||i.id==='orders').href+'">New Sale</a>' : ''}
        ${opts.platform?.isPrimaryOwner ? '<a class="dogo-workspace-link" href="admin/index.html">Platform workspace</a>' : ''}
        ${switcher(opts)}
        <div class="dogo-sidebar__scroll">${tree.map(node).join('')}</div>
        <div class="dogo-sidebar__user">
          <span class="dogo-avatar">${opts.avatarUrl ? `<img src="${esc(opts.avatarUrl)}" alt="" onerror="this.remove()">` : ""}<span>${esc(initials(who))}</span></span>
          <span class="dogo-sidebar__user-text"><b>${esc(who)}</b><small>${esc(opts.roleLabel || opts.typeLabel || '')}</small></span>
          <button type="button" class="dogo-sidebar__out" id="dogoSideOut" aria-label="Log out">${ICONS.logout}</button>
        </div>
      </nav>
      <div class="dogo-sidebar__backdrop" id="dogoNavBackdrop"></div>
      <nav class="dogo-mobile-primary" aria-label="Primary navigation">
        ${mobileLinks(tree).map(i=>'<a href="'+i.href+'" '+(isCur(i.href)?'aria-current="page"':'')+'><span>'+(ICONS[i.icon]||ICONS.dot)+'</span>'+esc(i.label)+'</a>').join('')}
        <button type="button" id="dogoMobileMore"><span>${ICONS.menu}</span>More</button>
      </nav>
    `;
    root.querySelector('#dogoMobileMore')?.addEventListener('click',()=>document.body.classList.toggle('dogo-nav-open'));
    const back = root.querySelector('#dogoNavBackdrop');
    if (back) back.addEventListener('click', () => document.body.classList.remove('dogo-nav-open'));
    const col = root.querySelector('#dogoCollapseBtn');
    if (col) col.addEventListener('click', () => applyCollapsed(!document.body.classList.contains('dogo-sidebar-collapsed')));
    const sel = root.querySelector('#dogoBizSel');
    if (sel && typeof opts.onSwitch === 'function') sel.addEventListener('change', () => opts.onSwitch(sel.value === opts.platform.ownId ? null : sel.value));
    const backBtn = root.querySelector('#dogoBizBack');
    if (backBtn && typeof opts.onSwitch === 'function') backBtn.addEventListener('click', () => opts.onSwitch(null));
    window.addEventListener('hashchange', () => {
      root.querySelectorAll('a.dogo-nav-item').forEach(a => a.classList.toggle('is-active', isCur(a.getAttribute('href'))));
    });
    const cl = root.querySelector('#dogoCloseBtn');
    if (cl) cl.addEventListener('click', () => document.body.classList.remove('dogo-nav-open'));
    const out = root.querySelector('#dogoSideOut');
    if (out && typeof opts.onLogout === 'function') out.addEventListener('click', opts.onLogout);
    root.querySelectorAll('.dogo-nav-parent').forEach(b => b.addEventListener('click', () => {
      if (document.body.classList.contains('dogo-sidebar-collapsed') && window.innerWidth >= 900) applyCollapsed(false);
      const g = b.parentElement; const on = g.classList.toggle('is-open');
      b.setAttribute('aria-expanded', on);
      const set = openSet().filter(x => x !== g.dataset.g); if (on) set.push(g.dataset.g); saveOpen(set);
    }));
    root.querySelectorAll('a.dogo-nav-item').forEach(a => a.addEventListener('click', () => document.body.classList.remove('dogo-nav-open')));
  }

  window.DogoShell = {
    NAV_ITEMS,
    ICONS,
    typeKey,
    menuFor,
    THEMES,
    mobileLinks,
    applyTheme,
    render(opts) {
      opts = opts || {};
      // businessType is optional: remember the last one so the very first paint
      // (before the session loads) already shows the right menu.
      if (opts.businessType) remember(opts.businessType);
      const raw = opts.businessType || rememberedType();
      const groups = menuFor(raw, opts.showTables, { platform: !!opts.platform, admin: opts.isAdmin === true, role: opts.role });
      opts.typeLabel = TYPE_LABEL[opts.showTables && !raw ? 'restaurant' : typeKey(raw)] || 'Business';
      document.body.classList.add('dogo-shell-v3', 'dogo-clay');
      applyTheme(opts.themeColor);
      if (isCollapsed()) document.body.classList.add('dogo-sidebar-collapsed');
      const headerRoot = document.getElementById('dogoHeaderRoot');
      const navRoot = document.getElementById('dogoNavRoot');
      if (headerRoot) renderHeader(headerRoot, opts, groups);
      if (navRoot) renderNav(navRoot, opts, groups);
    }
  };
})();
