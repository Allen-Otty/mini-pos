# Dogo Wholesale — single B2B release (staging candidate)

Do not apply to production until all release gates below pass. This installs a wholesale module, not an authorized payment institution or lender.

## Pages (existing DogoPOS shell)
- `b2b.html`: verified business buyer catalogue, tier prices, order creation and trade-credit terms.
- `b2b-orders.html`: buyer/seller orders, fulfilment events, payment reporting, provider checkout when enabled, partial receiving, disputes.
- `b2b-sell.html`: application, eligible POS product links, external inventory, explicit publishing, buyer credit terms.
- `b2b-admin.html`: operator verification, supplier approval/suspension, partner directory and payment destinations.
- `b2b-intelligence.html`: explainable, tenant-scoped low-stock recommendations and mapped supplier price estimates; no autonomous decisions.
- `b2b-finance.html`: internal finance inquiry, consent and verified partner directory; no external referral, underwriting, funds or loan offers.
- `b2b-global.html`: internal sourcing and logistics inquiries, verified partner directory; no customs or international checkout.

## Operational rules
Provision existing buyer/seller operators by actual email after checking business records. Verify external suppliers independently. New listings stay inactive until explicitly published. Price and credit validation take place on the server. Order requests and receiving requests use persistent IDs for retry safety. Acceptance reserves linked POS stock; an eligible unpaid cancellation restores it. Prepaid orders cannot dispatch until fully paid. Manual payment references are reported, independently checked and confirmed by a merchant; they are not gateway-verified. Receiving reuses the existing purchase-order and stock RPC, supports partial quantities with unit conversion, and captures lot/expiry/serial data. Disputes are recorded, not automatically resolved. The linked supplier must still be verified and available; estimates exclude delivery.

## Payment readiness
Default OFF. Server credentials for each approved seller are configured via `DOGO_B2B_PESAPAL_SELLERS`, `DOGO_B2B_PESAPAL_MODE`, `DOGO_B2B_PESAPAL_ENABLED`; inspect payments/b2b-router.js for the required shape. Keep all secrets on the server. Verify payment destination and registered notification ID against provider account; never send funds through an unapproved pooled wallet. Sandbox successes do not mark orders paid. Verify live callbacks by independently fetching provider status, matching exact merchant ref, checkout ID, currency, amount and receipt. Provider refunds, settlements, merchant payouts, merchant agreements, reconciliation and chargeback handling must be agreed and tested before live payment launch. Do not enable production using this patch alone.

## One B2B release gate, not separate feature launches
- Run Node contract checks and the isolated PostgreSQL workflow; validate real DB schema and grants, existing stock triggers, real `receive_stock`, sign-up behavior and tenant switching on staging. Fixture receipt logic is intentionally a stub and does not prove the production stock RPC.
- Test authorizations, race conditions across simultaneous POS and B2B orders, duplicate submissions, credit concurrency, payment retries, reversals, stale/suspended merchants, dispute/refund and reconciliation operations. Verify supplier purchases/COGS/tax postings (not yet integrated).
- Test external supplier onboarding, roles, mobile UI, receipt serial/lot edge cases, translations, accessibility and support process. Catalogue import is item-by-item and retryable, not an atomic bulk import.
- Confirm retail checkout uses the same reviewed catalogue and shared stock rules before turning it on.
- Finance and global requests remain internal until lender/freight/manufacturer agreements, compliance checks, customer consent/data-sharing, quotes and service SLAs are in place. Competitive RFQs, group procurement, predictive AI, customs/landed-cost calculators and shipment integrations remain future work.
- Prepare reversible deployment and merchant onboarding; validate actual data in staging with a pilot and approve release. This SQL and these pages have NOT been deployed.

> Payment provider cutover: new automated payments use Paystack only; older Pesapal instructions below apply solely to historical reconciliation. See [Experience 2.0 payment cutover](experience-2.md#single-provider-payment-cutover-paystack) for current setup and migration order.
