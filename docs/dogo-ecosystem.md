# Dogo Market, Stores and order requests

## Architecture
- Dogo ID is the Supabase Auth user. Buyer history and requests are keyed to the verified user id.
- One catalogue: POS `products` → `marketplace_listings` → reviewed items → Market and Stores.
- A multi-shop basket creates one order per merchant. No central collection of funds.
- Online holds live on `marketplace_orders` (`stock_state`, `reserved_until`): received 2h, quoted 6h, paying 1h, review 24h. Stock is deducted once, when verified payment settles. Sandbox payments never deduct. A counter sale is never blocked; a paid order that can no longer be covered is marked `short`.
- One storefront template (`store.html`): `/s/<name>` works on the main domain; `<name>.dogopos.co.ke` is routed by `worker.js` once wildcard DNS exists. Sessions and checkout stay on the main origin.
- Complaints, returns and refunds record decisions only.

## Migration order (staging first, never straight to production)
1. `supabase/migrations/20261225000000_least_privilege.sql`
2. `supabase/migrations/20261225000100_fk_indexes.sql` (brief write locks; run when quiet)
3. `supabase/marketplace-checkout.sql` (not yet on production)
4. `supabase/marketplace-reservations.sql`
5. `supabase/dogo-storefronts.sql`
6. `supabase/marketplace-issues.sql`

Run `supabase/migrations/20261212…` onward in the repo order as already recorded. Deploy the database before the API and frontend.

Rollback: matching files in `supabase/rollback/`. `marketplace-dogo.sql` reverses steps 4–6 (export requests and billing first).

## Environment
No new variables. Checkout still needs `DOGO_MARKETPLACE_CHECKOUT_ENABLED`, `DOGO_MARKETPLACE_PESAPAL_ENABLED`, `APP_URL`, `SUPABASE_SERVICE_ROLE_KEY`, merchant Pesapal settings, Upstash and `API_PROXY_SECRET`.

## Storefront subscription
Platform admin → Marketplace → set the monthly price (blank = not sold) and grace days. Open a store's Review panel and record each received payment with its reference; renewal extends from the current end date. There is no automatic charging. Expiry disables only the dedicated link and QR.

## Wildcard subdomains (owner)
1. Proxied DNS record `*` in the dogopos.co.ke zone.
2. Worker route `*.dogopos.co.ke/*` (zone_name `dogopos.co.ke`) in `wrangler.jsonc`.
3. Confirm the certificate covers `*.dogopos.co.ke`, and that `download`, `mail` and other existing subdomains have their own routes excluded.

## Recovery
Before any migration take a Supabase backup (Database → Backups, or `supabase db dump`) and test a restore in a separate project. The free tier may not keep automatic backups.

## Known limits
- Branch-level stock is not considered by online holds.
- A signed-in buyer can hold stock for up to 2h without paying (only rate limits apply).
- Online sales reduce stock and appear in stock movements, not in POS sales reports.
