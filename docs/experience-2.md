# Dogo Experience 2.0

## Merchant navigation
`assets/js/app-shell.js` holds eight workspaces: Overview, Point of Sale, Inventory, Orders, Customers, Finance, My Store, Settings. Page addresses are unchanged, so no redirects are needed.

## Market layouts
Grid, large cards and compact list. Priority: shopper's saved choice, then a running experiment, then the category default (more than half of loaded products), then grid.

## UX analytics and A/B experiments (platform owner only)
Admin console > Dogo Intelligence. Apply `supabase/dogo-experiments.sql` after `marketplace-checkout.sql`; rollback is in `supabase/rollback/`.
- Optional analytics require explicit opt-in in the Market footer; no visitor ID is created before opt-in. A random browser ID and order ID may be recorded; no names, phones or search text. Do Not Track and Global Privacy Control override consent. Withdrawal stops future collection and clears pending client events and the local visitor ID; it does not delete already submitted server records. Obtain approval of the broader privacy notice and retention policy before activating experiments.
- Events are reported by browsers and can be faked; per-browser and hourly caps limit volume. Revenue is read from orders, never from the browser.
- One experiment runs at a time. Nothing is promoted automatically: stop the experiment to return everyone to defaults.

## Register
Price check, recent sales and a phone "View order" bar (`assets/js/pos-extras.js`). Checkout is unchanged.
