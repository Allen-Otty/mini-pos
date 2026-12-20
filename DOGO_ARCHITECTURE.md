# DogoPOS architecture · 20 December 2026

The public website and installed clients share the allowlisted build from scripts/build-public.mjs. The Cloudflare Worker routes API requests to Express on Render. GitHub Pages is a separate publishing path. Check the custom domain independently of either build.

Supabase Auth supplies the user UUID. PostgreSQL RLS controls personal and organization records. Edge functions provision POS owners and staff, run platform administration and broker operations. The existing POS owns products, inventory, sales, pricing, subscriptions and offline reconciliation. My Dogo links to those pages only for active memberships. See DOGO_ID_ARCHITECTURE.md.

Market discovery reads approved catalogue RPCs. Partner applications are separate from merchant publication. Wholesale has its own order and reservation schema in supabase/b2b-phase1.sql. It requires a real staging test of receive_stock before rollout. Production checkout and wholesale tables were absent at audit.

## Design pending implementation
For a multi-store basket, group items by business on the server, reprice from the product ledger and issue a parent basket reference plus separate merchant orders. Reserve stock transactionally per merchant with idempotent expiry and release. Reconcile each merchant independently. Do not collect funds centrally. Publish fulfilment and dispute events only after commit and deduplicate consumers by event ID. No live split settlement, cross-store basket or automated lending is enabled by this change.
