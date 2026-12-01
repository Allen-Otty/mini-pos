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
