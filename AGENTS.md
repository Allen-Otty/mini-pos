# DogoPOS — Agent instructions

## Scope and continuity
- Work from the latest verified main commit or the assigned implementation branch. Read `EXPERIENCE_2_TRACKER.md` and `docs/experience-2.md` before Experience 2.0 work; preserve already completed functionality.
- Keep one implementation branch and one final PR for the remaining Experience 2.0 batch. Do not merge, deploy, activate payments, send messages, or execute destructive production migrations without explicit owner authorization.
- Preserve Dogo ID, merchant/buyer separation, tenant isolation, offline sales, payment ledger and existing data. Remove legacy functionality only after verified parity.

## Token efficiency
- Prefer implementation and test evidence over lengthy plans or repeated commentary.
- Use targeted searches and narrow file reads; inspect the file tree once. Skip generated assets, binaries, dependency directories and lockfiles unless directly relevant.
- Reuse existing components, APIs, migrations and tests; make focused patches. Batch related operations where safe.
- Limit command output to useful summaries and failing assertions; avoid repeated full logs and repeated audits.
- Use lightweight tools for routine searches, formatting and test execution, and reserve deeper reasoning for security, payments, database integrity and architecture.
- Start local servers only when required; wait for readiness with bounded checks, then stop them after testing. Never poll indefinitely.
- Run focused tests while editing, then full applicable build, regression and database tests before delivery. Do not skip required checks or hide failures to save tokens.
- Maintain the existing tracker with completed tasks, modified files, actual test outcomes, blockers and the exact next action. Resume from that checkpoint after context compaction or interruption.
- Keep final reports concise. Distinguish source implementation, local tests, CI and live verification. Never claim incomplete or untested functionality is complete.

Suggested effort budget (flexible, not a hard token cap): discovery 10%, implementation 65%, tests/fixes 20%, documentation 5%.

## Safety and release gates
- Enforce authorization server-side and preserve RLS; validate amounts, stock mutations, idempotency and tenant ownership.
- Never store credentials, tokens or private customer data in commits, logs or trackers.
- Prefer additive, reversible migrations and isolated tests using mocks or sandbox integrations. Test real payment flows only with explicit authorization and appropriate sandbox credentials.
- Before removing code, verify references, replacement behavior and regression coverage.
- Keep the branch consistent and tracker accurate if a genuine external blocker prevents completion. Do not create an unnecessary partial Experience 2.0 PR.
