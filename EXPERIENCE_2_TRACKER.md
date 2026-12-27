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
- Broader privacy policy, merchant agreement and retention controls still require review before public launch.

## Continuation — 27 December 2026
- Added an inline marketplace analytics disclosure and explicit opt-in/withdrawal (default off, browser privacy signals override).
- No production changes: Render reports a live deployment dated 23 December, commit 5779a704, older than PR #40; required startup variable names are now present. Provider credentials and service-role key are not listed as direct service variables; linked environment groups and actual values are unverified.
- Supabase migration history confirms identity and application drafts; marketplace checkout and experiment SQL migration names are not listed. Verify schema and dependencies before applying.
- Baseline Node tests: 130/130 passed. New analytics control targeted tests: 6/6 passed. Full updated test run recorded below.
- Updated full Node suite: 132/132 passed on 27 December; build succeeded. SQL/browser suites were not executed in this environment (no psql available).
- Read-only table inspection confirms inventory lots, serials, counts, branch stock and transfers exist with RLS enabled. Marketplace order/reservation and experiment tables are absent from the inspected public/private schemas.
- Remaining launch work: server-side register changes, branch stock correctness, granular authorization, legacy consolidation, isolated SQL and client-device acceptance, supported merchant payment onboarding, marketplace release dependencies, legal/retention review and recovery drill. Public onboarding remains NO-GO.
