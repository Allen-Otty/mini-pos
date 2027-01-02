# DogoPOS issue 47

## Verified on main 4b35b61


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
- Both earlier regression failures were the same stale browser test. GitHub jobs 163795473671 (29dadd2) and 163804547255 (96954c0) timed out at commerce-workflows.mjs line 41 waiting for #merchant-section while Overview was active. f2ff67b navigates the tabs and mocks market_queue and market_action. Regression run 52910292588 and the handoff commit passed.
- More, account switching, five themes, cached store recovery, catalogue publication, storefront controls, admission and takedowns already exist. Keep these and rerun the tests.
- The grouped account, categories, Stories, product details, saved products, sponsored listings and buyer history API exist. Orders links out to tracking. The register takes measured quantities. Catalogue unit correction needs a real browser click.
- No wording for items 4–6, 8 and 9 appears in the 31 December file history. Requested the original list. Daily check-ins and spin-to-win are excluded.

## In progress

- Isolated pricing and market migrations, buyer orders, merchandising, feedback and rewards. No live changes. Approval required for rollout.

### Register

- The new amount-pricing migration adds the unit to shift pricing grants. Older deployments retain quantity entry. A measured item at the standard retail price with no tiers or discounts can be entered in KES. Inventory rounds to the nearest 0.001 unit and the buyer pays the exact entered amount. A below-increment sale is rejected.
- Isolated PostgreSQL 17 passed migration rollback, card checkout, quote capture, amount tampering, offline replay at the original authorized price and duplicate prevention. Chromium passed register checks at three widths and confirmed both Cancel and Sell as Piece with unchanged price and stock. No production write.

## Checkpoint on 6fe873d
- Owner narrowed immediate delivery to offline POS only. Keep the remaining #47 work local. Do not release these pricing, marketplace or schema edits with the POS patch.
- Main #49 already added options, photos, flash pricing and buyer reviews. Fixed the inaccessible script scope and review identity. Integrated verified stores, media, comments, account orders, buyer-bound checkout and opt-in vouchers/coins. No rewards or payment programme is enabled.
- Local development checks passed with PostgreSQL 17 for both register function layouts, checkout through location stock, admission and reward eligibility, one credit per action, reversal and rollback. Storage and auth use isolated fixtures. No pg_cron scheduler test. Node 172 passed. Isolated Chromium tested native API routing, offers, likes/comments, orders, voucher and review, Sell as Piece and register checkout. Live deployment, real provider testing, verified-device QA, actual Storage policies and the missing original numbered list remain outstanding.

### Integrated against ebb4f42
- Resumed the consolidated #47 branch after #50 merged. Keep offline mode on the register. The live system has gallery/offer columns, an expiration job and options RPCs, but no checkout or reviews. All six installed pricing expressions matched the migration preflight.
- scripts/issue47-sql.py emits an atomic market, pricing or combined bundle for review, ending in rollback by default. Local PostgreSQL 17 passed a clean market install, the partially upgraded layout, API-role ordering, repeated claim and settlement, amount mismatch, reversal, sandbox stock release, media ownership, RLS and rollback. Existing gallery data and the scheduled job are preserved.
- Use the earlier conversation for 31 December points 4–6 and 8, covering checkout, connectivity, navigation and acceptance. Treat the final report as the remaining deliverable. No owner approval assumed for rollout.
