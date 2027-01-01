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

## 1 Jan: sell by amount and M-Pesa round-up (branch `feat/sell-by-amount-cents`, issue #47)
- Built: exact typed amounts (register, Pochi, card, offline, payment quote); `sales.mpesa_rounding`; receipt lines. Migration `20270101000000_sell_by_amount.sql`.
- Tested: `npm test` 175 passed; `tests/sql/run-sell-by-amount.sh` passed on local PostgreSQL 16. Not clicked through in a browser or on a phone.
- Not applied to production. The till hides amount entry until the migration is applied, so the front end is safe to merge first.
- Known: receipts show a slightly different unit rate on amount lines (KES 10 at 130/litre prints 129.87). Stock moves by the quantity rounded to 3 decimals. Restaurant bills have no amount entry.
- Automated M-Pesa STK is currently disabled in `payments/index.js`, so round-up applies to Pochi and stored M-Pesa sales.
- Open: installed-app marketplace requests use relative URLs (found by the previous session; not fixed here). Items 4-6, 8, 9: wording needed.
