# DogoPOS update progress (31 Dec 2026)

## Done
Nothing built yet.

## Not done
1. Failing GitHub runs: the two recent failures were `tests/browser/commerce-workflows.mjs`; the run for f2ff67b passed. Cause not confirmed (logs not downloaded).
2. Sell by amount or quantity: patch applies but is not applied. The database recalculates totals from quantity x price, so an exact typed amount needs a migration across the register, card, payment-quote and offline-sync pricing functions before the till may charge it. Needs testing off live, then owner approval to apply.
3-9. Not started.
