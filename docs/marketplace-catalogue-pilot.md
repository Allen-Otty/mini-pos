# Catalogue pilot release gates

The catalogue migration is not yet applied to production. Run the isolated PostgreSQL
permission-matrix workflow, review a staging schema and verify the actual PostgREST
anonymous/authenticated routes before making a production migration. The isolated
fixture is not a complete model of existing POS policies, triggers or APIs.

The existing POS profile by itself is not used as proof of merchant operator
authorization. The private marketplace operator allowlist must be provisioned
by the platform operator only after independently verifying the actual merchant and
user identity. Never copy all current users into this table. No guest or merchant
has direct access to this table. The initial pilot is deliberately invitation-only;
build a reviewed merchant onboarding interface before self-service onboarding.
Investigate and harden the underlying POS profile/tenant mutation permissions
separately before enabling marketplace checkout or broad onboarding.

1. Keep checkout and provider live-payment flags disabled. Do not apply checkout
   SQL in the catalogue-only release. Product review remains available even if
   payment configuration is not yet installed.
2. Compare staging columns/roles with production; check RLS and API schema exposure.
   Never expose marketplace_private through the Data API.
3. Apply a tracked, reviewed catalogue migration only after isolated CI and staging
   role tests pass and the deployment is authorized. No existing POS tables are
   modified by this proposed catalogue migration.
4. Verify there are no public stores initially. Provision a verified pilot
   operator (one explicitly approved user/business pair, not a bulk import).
5. Merchant signs in to DogoPOS, saves their storefront, lists approved ordinary
   goods, chooses a selling price or quote-only mode and opts in. A platform
   reviewer verifies listings and approves the shop; require ongoing reviews
   until per-product approval is implemented. Suspend unverified or prohibited
   listings promptly. Avoid exposing private contact or tax information.
6. Test public shop URLs in a signed-out browser, search, catalogue snapshots,
   moderation, merchant isolation, unpublish and rollback to unpublished status.
7. Keep initial order/payment activation separate: stock reservation and verified
   settlement/refund/reconciliation tests must pass before taking real money.

For pilot offboarding, suspend the store and remove the independently provisioned
operator authorization. Do not delete POS products, records or transactions.
