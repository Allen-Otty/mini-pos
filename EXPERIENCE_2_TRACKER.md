# Dogo Experience 2.0 tracker
Branch: feature/dogo-experience-2 (from main 5357219). Baseline: 120 tests pass.

## Audit
- KEEP: app-shell.js (single nav source), sell.html (hold, shifts, Z-report, offline queue, scanner), marketplace checkout/payment/reservation flow.
- MERGE: 12 menu groups into 8 workspaces.
- VERIFY: POS price check/price tier/mobile drawer; classic index.html parity before any removal.
- FIX: b2b-intelligence is merchant reorder insight, not platform intelligence (relabel, keep).

## Done
- [x] Eight-workspace navigation
- [x] Adaptive Market layouts + saved preference
- [x] Owner-only UX analytics + A/B layout experiment
- [x] POS price check, recent sales, phone cart bar
- [x] docs/experience-2.md

## Tests
npm test 130/130; npm run build ok; SQL suites ok (local Postgres 16); Chromium checks at 360 and 1280 px (mocked backend).

## Not done (continuation point)
- POS: discounts, retail/wholesale price tier, split payments, delivery option (need server-side sale changes)
- Inventory consolidation: transfers, in-transit, counts, batch/serial not audited
- Role-specific menus beyond admin vs staff
- Classic index.html consolidation and removal of obsolete code
- Security and performance audit of existing code; no performance measurements
- Privacy notice should mention Market analytics
