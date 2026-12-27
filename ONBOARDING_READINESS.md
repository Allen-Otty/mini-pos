# Public onboarding · NO-GO

Get Started opens my-dogo.html?join=1. Shop on Dogo uses email and password. Business opens the existing signup tab, preserving immediate onboarding without a mandatory email OTP or new plan prices. Market, wholesale, delivery, finance and global applicants sign in or register and submit an organization and location. The server stores submitted applications. Applicants can save and resume private drafts. Document verification is outstanding.

My Dogo shows the signed-in email, available business dashboard, catalogue, order tracking and application status. Admin → Partner applications requires a separately enrolled authenticator and MFA session. The oldest 100 open applications are shown. No automated operating rights follow review.

Before public promotion, prove registration, confirmation, password recovery, return URLs, cross-session logout, buyer-to-merchant conversion and account recovery with isolated accounts on each deployed client. Verify abuse controls for create-business. Confirm installed PWA updates, blocked storage, shared devices and intermittent networks. Keep checkout closed pending PAYMENT_INTEGRATION.md.

## 27 December 2026 — refreshed evidence
- Render reports a live deployment from 23 December (5779a704), behind the Experience 2.0 merge. The direct environment variable list now includes APP_URL, Redis URL/token, proxy secret, Supabase URL/publishable key and merchant config key. This does not verify their values. Payment provider credentials and the service-role key are not listed directly; linked groups were not inspected.
- Production Supabase migration history includes Dogo identity, application review, first-business setup and private drafts. Inventory control tables exist with RLS enabled; branch-specific sale correctness remains unverified.
- The inspected schemas do not contain marketplace orders, stock reservations or experiment tables. Do not enable online checkout or experiments. In disposable staging, run the commerce SQL suite first; reconcile already applied catalogue and admin operations with the tested checkout → reservations → storefronts → issues → experiments dependency order in tests/sql/run-dogo-commerce.sh. Review migrations for production compatibility and recovery before owner-approved application.
- Marketplace analytics now require explicit opt-in on the completion branch; broader privacy and retention review remains outstanding.
- Updated local Node build and regression suite passed 132/132. SQL, real devices, provider sandbox round trips, live tenant isolation and recovery still require verification. No real accounts, charges or production migrations were created in this audit.
- Keep catalogue-only pilot available. Public release remains NO-GO until the remaining gates are evidenced and the owner approves.
