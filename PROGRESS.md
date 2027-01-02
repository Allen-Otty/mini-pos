# DogoPOS update progress (31 Dec 2026)

## Done
3. Product units: the catalogue lists packets sold by g, kg, litre or ml, with a confirmed one-tap "Sell as Piece", and warns on save. Unit tests pass; not yet clicked through in a browser.

## Not done
1. Failing GitHub runs: the two recent failures were `tests/browser/commerce-workflows.mjs`; the run for f2ff67b passed. Cause not confirmed (logs not downloaded).
2. Sell by amount or quantity: patch applies but is not applied. The database recalculates totals from quantity x price, so an exact typed amount needs a migration across the register, card, payment-quote and offline-sync pricing functions before the till may charge it. Needs testing off live, then owner approval to apply.
7. Stories design (partly): buyer home has category circles, shop story cards, Sell on Dogo and the five tabs. Flash sales, Everyday offers and "was" prices are not built (no offer data yet).
Account page: Jumia-style grouped list (orders, wishlist, recently viewed, business, password).
Product categories: the upload form offers marketplace departments and sub-categories.
Buyer products: one per row; tap picture or name for details. Multiple photos, video, likes and comments need new database tables (owner approval).
Product page: picture, name and price row, seller row, share, fixed heart and Add to cart bar. No sizes or colours (products have no variant data yet).
4-6, 8-9. Not started.

## #47 · Offline register on 6fe873d
Fixed clean-URL offline reload and direct register startup. Sell now shows the saved shift's authorization deadline and supports manual offline operation when a network reports online but services are unreachable. Keep the same account and device. Open Sell with an open shift online once, check Offline ready, then sync before expiry. Do not clear app data or close a shift with unsynced sales.
Local Chromium passed network loss, cold start, cash receipt, queue persistence, server 503 and retry with one sale key, weak signal and expiry. No production grants were issued. Release and a cashier's connected preparation are still required.

### POS only
- Verify required files in the active service worker before advertising offline restart. A broken network can still use authorized prices and saved stock in the open tab. A failed sync and subsequent online reload must retain the local stock deduction.
- Review rejected sales by receipt reference on Sell. Keep pending records and never retry an uncertain online charge as a second offline sale. Resolve discrepancies with an admin before closing.
- No marketplace, payment, pricing, database or live-record changes in the POS patch. Test on a connected cashier device before relying on a production rollout. Roll back client code by reverting the POS commits, advancing the worker and application versions and retaining device data until queues are reconciled.

### PR #50 regression follow-up
- Security CI flagged the existing ws 8.23.1 dependency. Updated only its lock entry to 8.23.4. Production npm audit passed with zero vulnerabilities.
- Application CI caught a startup error on main from #49. Provide the existing online shop renderer with its private helper functions after loading its script. Keep Market, Paystack and order placement online. No new offline services.
- Chromium passed the product cards, cart and payment-settings retry checks at 320, 390, 768 and 1280 pixels. Register and missing-schema recovery passed at 360, 768 and 1280 pixels.
