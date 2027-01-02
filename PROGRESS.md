# DogoPOS issue 47

## Integrated on main ebb4f42

One implementation branch for review. Production changes, payments and reward funding remain gated. See [release and rollback](docs/issue-47-release.md).

- The two historical commerce-workflows failures were timeouts at line 41 of GitHub jobs 163795473671 and 163804547255. The test waited for the hidden Storefront form on Overview. Commit f2ff67b selects the tabs and mocks the admission RPCs. The earlier regression run 52910292588 passed. Reproduced the working workflow locally including denials and retries.
- Preserved the existing More tab, role navigation, five themes, seller publication and platform admission checks. Retained #50's POS-only offline register, working shop renderer and dependency fix. No changes to live pricing, units, shifts or inventory.
- Added measured amount pricing across checkout, quotes and queued receipts. Confirmed Sell as Piece in a browser. Added scoped buyer orders and feedback, shop offers, gallery and video, verified shops, welcome vouchers and order, review and referral credits. No daily check-ins or spin.
- Used the conversation for connectivity, checkout, navigation, acceptance and reporting. Reconnect, packaged app URLs and separate payment checks are covered. No evidence of an additional numbered requirement beyond the named work.
- Local build and 173 Node tests passed. Chromium checked offline restart and expiry, failed sync and replay, card and measured cash totals, catalogue correction, seller and buyer workflows, navigation and themes. PostgreSQL 17 rehearsed both pricing layouts and both empty and partially upgraded market schemas with rollback. Provider tests use a simulated Paystack service. Production npm audit found zero vulnerabilities.

## Next action

Review the PR and authorize a rehearsal against an isolated production-like Supabase copy. Check actual Storage and scheduled expiration, authenticated merchant sessions, provider sandbox and devices before requesting rollout. No production migration, deployment or live transaction in this change.
