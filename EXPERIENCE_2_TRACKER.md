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

## Continuation — register and release gates
- Implemented measured-unit selection on new catalog products and exact quantity entry on the register (grid, USB/Bluetooth and camera barcode flows). Whole-unit limits for discrete, serial and portion products; stock bounds and quantity precision validated in the register. Existing product units are not changed. Barcode lookup/price check now use both SKU and barcode.
- Added quantity/scan regressions; `npm test`: 133/133 passed (including build); inline scripts for sell/catalog parse successfully; `git diff --check` clean. No live, SQL or responsive device acceptance in this environment; weighted product end-to-end acceptance remains open.
- Documented marketplace migration order from the existing disposable SQL runner and safe staging/restore gates in `docs/experience-2.md`. No migration executed.
- Still open: server-authorized manual discounts and retail/wholesale tiers, split tender, POS delivery, branch-linked stock/transfer correctness, multiple tills, granular navigation/API permissions, legacy parity and retirement, full security/performance and integration acceptance. Do not open the final release PR or enable public onboarding until verified.
- Navigation hardening: owner-only links now require an explicit admin flag (including initial loading and unknown roles); full granular backend authorization is still outstanding. Latest full Node suite: 134/134 pass, build and diff checks clean.

## Continuation — final-batch register candidate
- Added staging-only numbered migrations for branch allocation consumption across existing sale paths, transit dispatch/receive/cancel, multiple named till shifts, immutable shift location, allocation guards, active tenant manager RBAC, and online manual authoritative checkout (retail/wholesale, percent discount, cash/card split, delivery details and atomic serial picks). Register, catalog and inventory UI connected. Cash drawer sums cash component rather than full split total. New service-worker cache version.
- Added teller/manager navigation distinction and backend restrictive policies for direct product/purchasing/finance record access. Existing RLS remains required; full role matrix and legacy parity still not proven.
- Added disposable PostgreSQL workflow with branch stock, duplicate till, discount authorization, split, replay and oversell tests. Enabled existing isolated application, security, financial, ID, marketplace and B2B workflows on this one branch. Local full Node suite 136/136 pass; changed inline scripts parse. PostgreSQL is not installed locally; CI and real responsive/integration results pending.
- Documented cutover and onboarding checklist. No production payment configuration or migrations executed. Batch/serial location allocation, complete classic parity, digital/offline advanced pricing, courier delivery and provider onboarding remain release gates; do not call this production-ready until verified.
- GitHub CI for 9f123d659a24d086a28bdf3edadc5af75b623ee5: all nine workflows passed, including the new PostgreSQL register fixture and existing financial, security, Dogo ID, marketplace/admin/catalogue, B2B, commerce and Node regression checks.
- Added location-specific stock count snapshots and variance reconciliation, protecting snapshot fields and restricting teller entry to their assigned location; tracked products remain reconciled through lots/serial tools. Added CI-driven responsive register acceptance at 360/1280px with mocked backend and checkout RPC assertions. Awaiting new-commit CI evidence. Manual register retries now keep a session-scoped hash and key (no delivery/customer details stored).
- CI for e1d96772f82bc68b27135b9a54eb1beeac9c156f: all eight database/security workflows passed (including location counts); application Node regression passed, but browser dependency installation failed on the runner's Ubuntu 26.04 image before executing the browser test. Pinning Ubuntu 24.04 to match the Playwright version and rerunning.
- Removed false-success gateway screens for KCB, Airtel, Paystack and eTIMS. Classic gateway controls now redirect to the canonical multipage Settings route. Paystack live availability requires merchant-specific server credentials and explicit enablement; M-Pesa status reflects actual tenant configuration. Production initiation rejects unimplemented KCB/Airtel and unavailable Paystack before claiming a payment quote. Live providers are not activated by this work; KCB/Airtel collection and eTIMS still need verified provider integrations. Local suite: 137/137 pass.
- CI for d40ac56de50c62009ea435f036165d435a83ccfc: all nine workflows passed after the runner pin. Browser job executed real Chromium at 360px and 1280px with mocked tenant stock/checkout RPC, verified 10% discounted wholesale split totals, action and no horizontal overflow. This is responsive register acceptance, not live gateway/whole-app device acceptance.
- Added unresolved register sale recovery locked against the original idempotency key, printed split breakdown, one ongoing count per location, and delivery status transitions attached to the authoritative POS sale. Register deliveries use the existing marketplace Orders workspace; no duplicate payment or stock record. Added SQL assertions for replay/recovery and delivery transitions; new CI pending. Local Node suite remains 137/137.
- Latest recovery candidate CI: eight workflows passed; the register SQL test exposed an ambiguous identifier in delivery listing. Qualified the profile lookup. Removed redundant classic gateway configuration fields, keeping the canonical Paystack settings flow.
- Owner selected Paystack as the single new automated payment provider across POS, marketplace and wholesale. New POS requests reject other gateways even in sandbox; hosted marketplace/wholesale checkouts use approved merchant-specific accounts and exact KES amounts, scoped references, signed shared webhook and server-side verification. Legacy reconciliation remains available. Added additive provider-binding SQL (historical attempts stay Pesapal), setup instructions, and adapter tests. Local build and 140/140 Node tests pass; dedicated SQL and responsive CI on this candidate pending. No payment activation or production migration.
- CI for a640d5175aeff7bbb1560654ad5bd226a2428009: all nine workflows passed, including register recovery SQL, retail provider-binding SQL, B2B schema, responsive Chromium, financial and security checks. Follow-up fixed a pre-existing POS Paystack verification reference-before-initialization bug, tightened exact evidence/secret uniqueness, stopped payment retry after uncertainty, and ensured wholesale ledger references reflect the provider. Reviewed official Kenya Paystack documentation for merchant compliance, direct settlement, subaccounts and Virtual Terminals; terminal provisioning and split settlement are not enabled. Local suite: 141/141 pass before final rerun.

## Experience 2.0 — unified UI and direct onboarding
- Latest merged baseline: PR #41, main 813f17b6458d4ebc44c1b397e3fff0f5a374ea46. One follow-up UI candidate after the owner merged that PR; not a new product phase.
- One shared validated five-palette appearance module for POS, market, storefront and Dogo ID; moderate clay elevation, borders/focus indicators, 44px controls, role-derived mobile navigation and Shop/Business switching. Personal browser preference is separate from business-scoped palette; no client theme or signup choice grants privileges. Old classic UI is retained, not guaranteed fully tokenized.
- Replaced the seven public signup categories with two radio options on the same signup form. Buyer returns directly to marketplace (guest browsing requires no signup); seller completes the existing protected business bootstrap and opens dashboard. Existing active seller sign-in goes straight to POS, non-merchant sign-in to market; explicit account, order, review and partner deep links remain. Partner applications are secondary account services, not signup roles. Existing business plan selection is no longer preselected by landing-page signup; plan choice belongs in business settings.
- Seller dashboard shortcuts use existing marketplace setup, catalog, Paystack and online-orders pages, owner/admin only; ordinary tills keep sale access. No new authorization, payment or publishing behavior. No production deployment or migrations.
- Local build and 146/146 Node tests passed, including buyer/seller direct routing and existing tenant bootstrap checks. Added isolated responsive browser assertions at 360/1280px for signup, shared appearance and role-based navigation; remote CI pending. Live sign-in/email delivery and actual merchant payment acceptance remain external release gates. Other unverified inventory/legacy and platform readiness gates from PR #41 remain open.
