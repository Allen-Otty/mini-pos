# Dogo Experience 2.0 tracker
Branch: feature/dogo-experience-2 (from main 5357219). Baseline: 120 tests pass.

## Audit
- KEEP: app-shell.js (single nav source), sell.html (hold, shifts, Z-report, offline queue, scanner), marketplace checkout/payment/reservation flow.
- MERGE: 12 menu groups into 8 workspaces.
- VERIFY: POS price check/price tier/mobile drawer; classic index.html parity before any removal.
- FIX: b2b-intelligence is merchant reorder insight, not platform intelligence (relabel, keep).

## Done
- [x] Eight-workspace navigation (assets/js/app-shell.js, tests/navigation.test.mjs)

## Pending
- [ ] Adaptive marketplace layouts + saved preference
- [ ] Owner-only UX analytics + A/B layout experiment (SQL, API, admin UI)
- [ ] POS verification/gaps
- [ ] Docs, full checks, PR
