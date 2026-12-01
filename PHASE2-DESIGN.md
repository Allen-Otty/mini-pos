# Dogo POS — Phase 2 financial integrity
Status: Phase 2A repository baseline prepared; live/staging schema parity blocked pending sanitized inventory.
Base: fix/security-hardening @ 4434d8e58fa02545df0f774c2a1dfa563ebbebed (PR #15, not merged).
Branch: feat/phase2-financial-integrity.
Scope: read-only inspection and documentation/scripts only. No live database, deployment, application code or production migration changes.

## Evidence and migration inventory
The complete, non-truncated recursive Git tree has 275 entries, 30 SQL migrations and four Edge Function source files. All 30 SQL files were retrieved and reviewed for schema changes; checkout, receipt, subscription and pharmacy definitions were examined in detail. See scripts/schema-inventory/repository-migrations.tsv for exact blob identifiers. README, TASKS, CHANGELOG, DEPLOY, SECURITY-PHASE1 and the pharmacy migration note provide historical evidence, not current live verification.

| Migration prefix/file | Role and dependency |
|---|---|
| 20260929 branches_and_manager_role | Branch/profile ownership; existing tenant helpers |
| 20260930 subscription_enforcement | Platform settings, claims, limits; existing core tables |
| 20261004 allow_gateway_payment_methods | Sales payment constraint |
| 20261004 kitchen_tickets | Restaurant tickets |
| 20261004 product_barcode | Catalogue |
| 20261005180204 plan_tier_limits | Replaces plan limit functions |
| 20261006031051 plan_definitions | Plan catalogue, platform destination |
| 20261009 plan_definitions_flags | Plan metadata |
| 20261010 landing_content | CMS/storage policies |
| 20261010 subscription_guard | Subscription protection |
| 20261011 admin_role_guard_and_manager_role | Roles and guard |
| 20261011 fk_indexes | Foreign-key indexes |
| 20261011 lock_down_helper_functions | Function grants |
| 20261011 product_cost | Cost column |
| 20261011 unique_receipt_numbers | Advisory-lock receipt trigger; historical duplicates preserved |
| 20261018 purchasing_inventory_control | Suppliers, purchase orders, stock movements, lots, serials, stock triggers |
| 20261019 business_overrides | Limits and subscription guard replacement |
| 20261019 business_types_agrovet_boutique_wines | Business type check |
| 20261021 customer_invoices | Invoice numbering, payment records and RLS |
| 20261021 plan_feature_flags | Feature metadata |
| 20261022 invoicing_full | Depends on customer invoices; credit notes, fiscal queue |
| 20261023 stock_transfers_serials_reorder | Branch stock, transfers, serial sale function |
| 20261024 ai_assistant | Admin/business snapshots, AI config |
| 20261027 subscription_payments | Separate platform collections, service-role posting |
| 20261103 pharmacy_features | Competing checkout definition; DO NOT replay on live |
| 20261105 business_trading_hours | Hours columns |
| 20261105 last_seen_tracking | Profile tracking |
| 20261105 trading_hours_server_check | Checkout and offline wrapper; depends on hours |
| 20261108 profile_avatars | Storage policies |
| 20261109 profiles_select_own | Profile SELECT policy |

## Missing and divergent definitions (release blockers)
- No complete initial core schema baseline for businesses, profiles, products, customers, sales, sale_items, payment_requests, mpesa_settings, shifts, audit and related constraints/ACLs.
- TASKS.md line 147 names missing 20261005071455_secure_process_sale. November 5 repository SQL contains process_sale and process_sale_offline, but the November 3 pharmacy note states live uses pharmacy_features_live_safe (Nov 9); exact deployed combination and overloads are unknown.
- November 5 process_sale accepts caller totals/prices and receipt reference; foreign product IDs are nulled; cashier impersonation within business may be possible; quantity uses int; check actual constraints before drawing live conclusions. November 3 alternative adds price/payment validation and numeric quantity but lacks trading hours and narrows methods. Merge semantics deliberately, never replay either blindly.
- Verify unique business/offline_uuid, receipt constraints, payment reference uniqueness, active account checks and direct INSERT/UPDATE grants. Existing receipt trigger explicitly preserves historical duplicates.
- Edge source present: ai-assistant, create-business, create-teller, telegram-bot. Missing from tree: mpesa-stk-push, mpesa-callback, mpesa-settings, platform-admin, platform-switch-business, secure-login, etims-settings, etims-submit, sub-stk-push, sub-stk-callback, sub-stk-status (documented names; deployed availability unknown). Obtain exact source and config metadata privately, without secrets.
- Purchasing, invoicing and other migrations historically reported not applied; actual current state unknown. Verify migration metadata and definitions rather than assume.
- Preserve stock triggers, FEFO, expiry/dosage handling, trading hours, shift attribution, branch inventory and fiscal queue; avoid double decrement or duplicate eTIMS jobs.

## Target architecture
One PostgreSQL financial source of truth; Express and Supabase Edge adapters delegate to restricted transaction functions. Separate platform subscription payments from merchant collections. No global merchant credentials or client-authoritative paid status.
Add checkout_orders, checkout_order_items, merchant_accounts (secret references only), payment_attempts, immutable payment_events, payment_allocations, payment_refunds, journal_transactions/journal_entries, receipt_counters, financial_outbox, reconciliation_runs/exceptions and stock_reservations. Names are provisional. Keep existing payment_requests during additive migration; map legacy source IDs and evidence, never fabricate verification.
Every financial child has business_id and composite FK to tenant-qualified parent; enforce provider + account + reference/transaction uniqueness and business + operation idempotency uniqueness. RLS read scope, no direct browser mutation of ledger or payment states. Restricted routines verify active actor/business and role; audited platform support. Currency KES initially; bigint minor units, exact numeric quantities and explicit rounding, taxes and discount permissions. Snapshot price/cost/tax at checkout; reject invalid product, quantity, currency or merchant mismatch.

## Processing
1. Stable checkout UUID + operation key + canonical request hash; same key/payload returns existing result, changed payload conflicts. Persist before provider call.
2. Reserve stock with deterministic locking; submit via durable outbox lease. Provider idempotency only if supported; ambiguous transport result becomes unknown, not automatic retry. Retain provider references and callback events durably; authenticate and validate exact amount, currency, merchant and reference. Duplicate/reordered events cannot duplicate postings.
3. Confirm payment in independent durable transaction; local timeout is not failure. Payment remains confirmed if fulfilment fails.
4. finalize_paid_checkout locks order/payment/inventory in consistent order; validates tenant, confirmed amount and allocation; inserts sale/items, consumes reservation, updates stock once with existing triggers, allocates receipt and payment, posts journal, creates fiscal outbox atomically. Replays return existing sale. Paid but unfulfilled exception if stock unavailable, not lost money.
5. Cash/manual tenders explicitly distinguished from API-confirmed funds; online digital finalization cannot use ordinary offline sale path. Existing offline cash/credit flows preserved with tenant-scoped idempotency and controlled historical pricing.
6. Refund/reversal is a new audited event, cannot exceed refundable balance, no deletion. Journal postings balanced and immutable; separate gateway clearing, unallocated funds, revenue/VAT, COGS/inventory, fees and settlements. Accounting treatment requires validation.
7. Reconcile pending/unknown/late payments, unallocated confirmed payments and provider settlements. Workers use bounded leases, SKIP LOCKED and backoff. Operators resolve exceptions through authorized evidence-based actions, not arbitrary mark-paid buttons.

## Implementation milestones
2A: catalog inventory and schema parity; scripts prepared, execution pending.
2B: additive ledger, tenant constraints, read-only compatibility mapping, database repository; no cutover.
2C: stable idempotency and provider adapters, event inbox/outbox, late and uncertain confirmation.
2D: authoritative pricing, reservations, atomic sale finalization, receipt counter, preserve triggers.
2E: balanced journal, refund/settlement records, reporting without double counting.
2F: reconciliation worker, exception dashboard, settlement import.
2G: legacy/modern UI contracts, crash/concurrency and sandbox validation; controlled pilot only after explicit approval.

## Acceptance and rollout
Disposable PostgreSQL and synthetic Supabase staging. Test cross-tenant access, duplicate and conflicting operation keys, concurrent initiation, lost provider response, replayed/malformed callbacks, amount/currency mismatch, late confirmations, restart recovery, one last stock item, rollback midway through finalization, duplicate receipt prevention, refund overrun, balanced journal, offline replay, pharmacy/restaurant/shift behavior. Test all direct browser grants and service role boundaries.
Expand/contract migration; historical backfill with provenance and unresolved exception flags, shadow calculations only (never shadow real charges), controlled feature flags, preserve financial history during rollback. No production merge or migration until schema parity, CI, staged payment and financial acceptance, credential rotation and explicit approval. No automatic deployment in Phase 2A.

## Operator handoff
See scripts/schema-inventory/README.md. Export only sanitized metadata and source definitions; do not commit exports to public repo. Exact deployed schema and Edge sources remain blockers. No database or provider calls were made. Repository scripts are unexecuted against PostgreSQL.
