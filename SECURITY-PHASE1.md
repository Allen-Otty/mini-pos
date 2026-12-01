# Phase 1 security containment

Draft only. No deployment, live DB changes, payments or credential rotation.

- Express local UI uses an explicit public route allowlist; Docker is API-only, with the payment completion page retained.
- Global payment configuration is platform-admin-only and only enabled may change; mode/merchant identity must be set by the deployment operator. Verify is_platform_admin() RPC grants and profile/business active columns on staging before merging.
- Production Express KCB/Airtel initiation is unavailable. Simulation is opt-in with DOGO_ENABLE_PAYMENT_SIMULATOR=1 in non-production only. Production M-Pesa and Paystack require configured live credentials. No tenant-specific merchant settlement is introduced in this phase.
- Amounts must be KES 1–1,000,000; M-Pesa whole shillings only. This provisional ceiling must be checked against provider/merchant limits. Server-authoritative cart amounts, durable payment ledger and atomic sale linkage remain Phase 2.
- Run npm install, npm test in an isolated environment; then run staging smoke tests for active cashier, suspended user/business, platform admin without profile, checkout and API-only container health. Do not use production credentials.
- Review Git history for leaked secrets in a secure environment; revoke/rotate with provider and deployment owners. No secrets have been rotated here.
- No package-lock.json was present; lockfile generation and reproducible builds remain pending.
- Verify all UI routes, downloads and API consumers against the new allowlist and separate tenant status and platform-admin configuration reads before merging.

## PR 15 regression follow-up
- Restored download.html and authenticated tenant availability-only gateway status; platform console uses /platform/gateways.
- Removed legacy false-success settings saves and new browser credential writes in the reviewed save handler. Existing cached credentials and other storage paths require separate review/rotation.
- Added mocked authorization tests and PR-only test workflow. No production deployment steps.

## Integration validation and staging gate
- Baseline CI run 46741138927: 8/8 tests passed, syntax checks passed. Expanded suite uses loopback HTTP and mocked Supabase; no provider or production requests.
- Staging must use a separate Supabase project with synthetic data, matching migrations, user roles, active flags and authenticated is_platform_admin() RPC. Frontend currently embeds the production Supabase URL/key in multiple pages; substitute staging configuration at build time before opening or signing into staging. Never use a production session or customer data.
- Set SUPABASE_URL and SUPABASE_ANON_KEY to staging values on Express; verify frontend and API point to the same staging project. Use a same-origin reverse proxy for /api or an explicitly approved CORS configuration. Set APP_URL to the staging frontend callback origin; configure provider sandbox callbacks separately. NODE_ENV=production deliberately blocks sandbox mode, so run isolated non-production staging with test credentials only; simulator remains off unless explicitly testing simulation. Do not expose simulator publicly.
- Test browser login, logout, roles, dashboard, download, till, Paystack hosted checkout, return and cancellation; verify no duplicate charge after ambiguous initiation. Confirm stock and sale records in staging. Test Docker liveness and API routing without production secrets.
- M-Pesa query success uses provider checkout ID as a provisional reference, not a claimed actual receipt; authoritative receipt reconciliation is Phase 2. In-memory payment state, authoritative sale linkage, late callbacks and restart recovery remain release blockers for real money.
- Netlify PR previews may run automatically; they must not be used for live payment testing. No deployment was requested or initiated by this change.
