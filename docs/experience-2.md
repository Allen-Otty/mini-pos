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
Price check, recent sales and a phone "View order" bar (`assets/js/pos-extras.js`). Catalog supports choosing a measured selling unit when creating a product. The register asks for an exact quantity (up to three decimals) for measured products, including barcode entry; serial and portion products use whole units. Existing product units are deliberately fixed to avoid reinterpreting historical stock. Checkout retains the authoritative price calculation; branch deduction, split tender, manual discounts and delivery remain open.

## Database release gate (staging only)
The repository's disposable commerce suite defines the dependency order: `marketplace-phase1.sql` → `marketplace-admin-operations.sql` → `marketplace-checkout.sql` → `marketplace-reservations.sql` → `dogo-storefronts.sql` → `marketplace-issues.sql` → `dogo-experiments.sql`. The schema fixtures and rollback steps in the test runner are **not production migrations**.

1. Snapshot the database and verify restoration in an isolated project. Inventory applied migration versions, the actual tables, function signatures, RLS policies and grants; don't assume standalone SQL files were applied because a numbered migration exists.
2. Use a disposable empty PostgreSQL database and the repository's `tests/sql/run-dogo-commerce.sh` with its PG* environment pointing only at that database. Also require the financial, identity and marketplace DB workflows to pass. Never run fixtures or concurrency tests against your live database.
3. Rehearse the missing SQL files in dependency order on a restored staging copy. Stop at any error; reconcile existing objects before trying again (some files are not idempotent). Review all grants and tenant boundaries. Verify schema, order reservation, cancellation, POS stock, and experiment consent before approval.
4. Prepare a reviewed forward-only migration manifest for the actual target. Require owner approval, a verified restore point, sandbox payment credentials, and a maintenance/rollback plan before any production change. Leave live payments and experiments off until accepted.
