# Verification · 20 December 2026

- npm ci and npm test on Node 24. Baseline 107 passed. Final public build and 111 tests passed, zero failed or skipped. [GitHub regression](https://github.com/Allen-Otty/mini-pos/actions/runs/50676741860) passed for 9bba5b2.
- Covered anonymous order, tracking and payment denial, Auth-derived buyer binding, isolated registration request, limited application fields, merchant onboarding, shopping, offline controls, payment idempotency, callback validation and intelligence access. Provider responses and registration were mocked. No real charges or customer messages.
- Disposable PGlite databases passed the identity and MFA review fixture, B2B release, marketplace catalogue and admin matrices. The SQL harness substituted psql variables and gset results. Run bash tests/sql/run-dogo-id.sh only in a fresh disposable PostgreSQL cluster. The B2B fixture replaces receive_stock. Production receipt side effects remain unverified.
- Local Chromium at 390 and 1366 px passed landing → seven options → buyer registration → sign-in switch and business signup navigation. External traffic intercepted with cached Supabase and QR libraries. No credentials submitted. Installed PWA, native clients, production MFA, recovery and real account creation were not exercised.
- End-to-end gaps include multi-role migration, buyer-to-merchant conversion, independent merchant approval, concurrent stock reservation, hosted payment, fulfilment, refund, parcel, complaint, offline reconnect and backup restoration. Existing unit coverage does not certify these journeys.

## 21 December continuation
113 Node tests passed. Disposable PostgreSQL-compatible PGlite tests covered failed-profile rollback, duplicate creation, invalid contact, unverified identity, private draft isolation, upsert, and submission cleanup. Chromium at 390 and 1366 px exercised the signed-in business form using a mocked Auth session and RPC, plus the existing visitor paths. No live account or business was created. PostgreSQL 17 CI now runs both database fixtures in separate clusters.

## Password recovery entry
Chromium at 390 and 1366 px opened the existing recovery form directly from My Dogo. All 113 Node tests passed. This check covered navigation. Email delivery and redemption still need an isolated mailbox test.
