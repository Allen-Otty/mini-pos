# Dogo upgrade checklist
Branch `feat/dogo-ecosystem` → one PR to `main`. **Nothing here is applied to production or deployed.**
Legend: ✅ done and tested in this work · 🟡 partly there (existing or new) · ⬜ not built · ⛔ needs owner/external

## Original requirements
| # | Area | State |
|---|---|---|
|1|Dogo ID|🟡 existing single Auth id and buyer→first business. ⬜ multiple memberships, workspace switching|
|2|Auth & routing|🟡 existing. ⬜ separate journeys, cross-subdomain sessions|
|3|Market|🟡 ✅ multi-shop cart, order history, order requests. ⬜ addresses, reviews, promotions, notifications|
|4|POS|🟡 preserved. ⬜ purchases placed vs received views, settlements|
|5|Stores|✅ one template, `/s/<name>`|
|6|Dedicated links|🟡 ✅ slugs, reserved names, resolve, QR, suspension. ⛔ wildcard DNS/TLS|
|7|Store subscriptions|🟡 ✅ owner pricing, grace, renewal, billing history (manual payment recording). ⬜ automatic charging, advanced analytics, marketing tools|
|8|Shared stock|✅ holds, idempotency, single deduction, race test. ⬜ branch stock|
|9|Orders & payments|🟡 existing Pesapal/M-Pesa paths untouched. ⛔ sandbox acceptance. ⬜ balances, withdrawals|
|10|Delivery|🟡 existing statuses. ⬜ assignment, parcels, proof|
|11|Marketing|🟡 share links, WhatsApp, QR. ⬜ posters, discounts, attribution|
|12|B2B|⬜ unchanged (not deployed)|
|13|Intelligence|🟡 existing; escalated requests list added|
|14|DB security|🟡 ✅ least-privilege migration, unreviewed-item ordering closed. ⬜ definer-function audit, leaked-password protection (dashboard setting)|
|15|DB performance|🟡 ✅ 26 FK indexes. ⬜ duplicate policies, measured query plans|
|16|Backend hardening|🟡 existing. ⛔ Render secrets (see OWNER_ACTION_REQUIRED.md)|
|17|Design/routing|🟡 existing design system. ⬜ market/pos/id/admin subdomains|
|18|Verification|🟡 see Test results|
|19|Release|✅ reversible SQL, CI workflow, one PR|
|20|Docs|✅ docs/dogo-ecosystem.md|

## Added requirements (23 Dec)
|Requirement|State|Blocker / note|
|---|---|---|
|Team management, invitations, granular permissions|🟡 existing team page and roles|invitations and per-permission model not built|
|Platform admin mirror of merchant data|🟡 existing console|no full mirror|
|Complaint, dispute, return, refund centre|🟡 ✅ request, respond, escalate, platform list|platform resolution actions; money refunds manual|
|Ledger, reconciliation, withdrawals|🟡 existing ledger|no central funds, so no withdrawals; legal decision needed|
|Pesapal / M-Pesa readiness|⛔|merchant accounts, IPN ids, Daraja and sandbox runs|
|Merchant onboarding & verification|🟡 existing application review|document verification|
|Supplier / international onboarding, shipping|🟡 existing intake|freight and customs partners|
|Lender onboarding architecture|🟡 existing intake; lending inactive|regulated partners, counsel|
|Geographic demand intelligence|⬜|needs consented location data|
|Social monitoring & attribution|⛔|Meta, TikTok, X app review and tokens|
|Configurable plans & entitlements|🟡 existing plan_definitions + storefront pricing| |
|Export, audit, backup, recovery|🟡 existing CSV/audit; recovery steps documented|restore drill|
|Privacy, terms, account deletion|⛔|Kenyan counsel; deletion retention rules|
|Monitoring, alerts, health dashboard|🟡 /healthz only|choose an alert channel|
|eTIMS, tax, offline POS, accounting|✅ no code changed; suite passes|eTIMS live call was already pending|

## Test results (23 Dec)
- `npm test`: 120 passed, 0 failed.
- PostgreSQL 16 (CI uses 17): `tests/sql/run-dogo-commerce.sh` (holds, race, entitlements, request RLS), least-privilege + rollback, commerce rollback, FK indexes on stub tables: passed.
- Chromium at 390px with mocked data: storefront, expired link, order history + request form.
- `wrangler dev`: `/s/<name>` serves the storefront. Subdomain routing covered by unit test only.
- Not tested: real Supabase, real payments, devices, merchant-admin screens in a browser.

## Next action
Apply migrations to a Supabase staging branch/project, then exercise merchant and admin screens with real sign-ins. Then workspace memberships (requirement 1).

## PR and CI
https://github.com/Allen-Otty/mini-pos/pull/39 — all GitHub test and database jobs passed. "Workers Builds: dogopos" fails, as it also did on six earlier closed PRs; `main` passes and `wrangler deploy --dry-run` passes locally. Read the build log in the Cloudflare dashboard before merging.
