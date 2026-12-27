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

## Register release candidate — implementation and cutover
Apply numbered migrations `20261227010000_register_locations.sql` then `20261227020000_register_finance.sql` after verifying the existing branch/stock and authoritative checkout dependencies. These migrations must precede the new register UI. They are additive, except for replacement of permission and checkout/transfer functions and the sales payment-method constraint. Rehearse on a restored staging copy; no production migration has been run.
- Close all shifts and drain offline and pending digital queues first. Reconcile allocated branch stock against aggregate stock; reconcile any historical branch allocations of batch/serial products. No historical shift or stock balances are rewritten.
- Main store = total minus branch allocations and in-transit stock. Transfer dispatch reserves stock, receipt moves it to the destination, cancellation restores the source. Multi-location tracked lots/serials require separate physical-location reconciliation; dispatch of these products is intentionally blocked.
- An active cashier opens a named till in their assigned location; unique open shift per till and cashier. Sales store till and branch snapshots. Managers may dispatch/receive stock at their assigned location; admins can manage all locations.
- Online cash/card/credit checkout supports configured wholesale unit price, manager discounts, cash + external card-terminal split, delivery address/contact, and atomic serial selection. No digital authorization is simulated. Existing gateway and basic offline checkout retain their existing authoritative paths. Adjusted prices, split and delivery are online-manual only. Delivery is a record, not a courier integration or fee.
- Teller navigation retains POS, products, stock/count input and customers. Manager/admin-only purchasing and financial record policies supplement existing RLS. Sales visibility and platform impersonation still require a full tenant-role matrix review.
- Run the dedicated Register release database workflow and all existing isolated workflows on the completion branch. Verify branch/main sales, transit/cancellation, split receipt and drawer, same-key retries, serial rollback, gateway and offline rejection, then responsive phone/desktop acceptance.

## Merchant onboarding payment checklist
One Dogo ID, one approved merchant business, one shared catalogue/stock, optional public storefront. Customer checkout and the merchant register are two surfaces of the same system.
1. Verify sign-in and buyer/merchant switch, business approval, owner telephone, store name and branch setup, first till and catalogue; test a non-public store before publishing.
2. For manual cash/card/Pochi, verify merchant settings and receipt/reconciliation. Do not imply a manually recorded tender is an automated provider confirmation.
3. For each optional automatic provider, the merchant/owner must obtain their own sandbox credentials and callback approval. Configure through the authorized merchant/server secret store; never put secret keys in the repository or chat. Verify the provider account belongs to the correct merchant, callback signature, idempotency, refund/reconciliation and destination; keep live mode off.
4. Do not open public onboarding or activate checkout until the marketplace migrations, permission matrix, staging recovery and provider sandbox acceptance pass. Production credentials/configuration are external to code.

## Classic parity gate
`index.html` still owns sign-in, offline fallback and the explicit classic escape hatch, plus classic restaurant/financial screens. Multipage register, inventory, purchases, reports and store flows now have their own routes; restaurant table and bill settlement and cached classic clients still call the legacy sale API. Preserve those routes until their matching shift, receipt, payment, offline and role behavior passes acceptance. Do not delete the classic app or revoke its remaining compatible RPCs yet.
- Apply `20261227030000_register_counts.sql` after the register finance migration. Finish/cancel any old open count before upgrade. New stock counts snapshot the assigned main/branch location and apply the variance to both that location and aggregate stock, preserving intervening sales. Tracked lot/serial products are excluded from quantity-only counts; reconcile via lot/serial records.
- Payment readiness is now derived from merchant-scoped server configuration. KCB and Airtel collection are explicit unsupported live integrations, not "ready" sandbox placeholders; eTIMS is unverified. Paystack configuration uses the authorized deployment secret store (`DOGO_MERCHANT_CREDENTIALS`, keyed by business ID); the merchant settings page allows explicit enable/disable only, never accepts browser-entered secrets. A configured live credential does not prove connectivity or authorization. Sandbox acceptance and owner approval are still mandatory.
- Apply `20261227040000_register_recovery.sql` after location counts. It adds outstanding manual checkout reconciliation, one open count per location and fulfilment statuses on POS sales. Register deliveries appear beside online orders in the shared Orders workspace (prepare → dispatch → confirm). This is merchant fulfilment tracking, not automated courier dispatch. The unresolved-checkout control checks the original server key before the cashier clears or retries it.
