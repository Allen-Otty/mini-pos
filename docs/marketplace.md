# Dogo Market — Phase 1 (draft)
 
> Updated: in-app checkout and Pesapal collection are now included in the review branch. See [checkout release gates](marketplace-checkout.md). The Phase 1 WhatsApp pathway is retained as an optional enquiry.

## Release goal
Turn existing DogoPOS merchant catalogues into opt-in public storefronts and a shared product/shop discovery hub. Buyers do not need a DogoPOS account. Each merchant handles its own WhatsApp orders; there is no payment, order creation, stock reservation, POS ledger entry or delivery guarantee in this phase.

## Deploy gates
- Review `supabase/marketplace-phase1.sql` against staging and generate a tracked migration using the Supabase CLI. No SQL has been applied to production. Verify the private schema is not in the API exposed schemas. Run database security advisors and the staging permission matrix below.
- Verify the existing product-photo bucket allows the permitted public image URLs and the existing catalog policy permits platform moderation review.
- Run full `npm ci && npm test`, test on a branch preview, then confirm opt-in and initial moderated merchants before promoting the link.
- Marketplace is accessed at `/marketplace.html` and merchant controls from the authenticated DogoPOS nav. A shop-specific link uses `/marketplace.html?shop=slug`.
- The platform owner reviews and approves active merchants. Stores can unpublish themselves. Only selected current, non-archived POS products from a published, approved, active store are returned by the anonymous projections. Selling prices can be hidden for quotations. The source catalogue, stock quantities, costs, tax IDs, sales, staff and private contact information are not exposed.
- Initial moderation is store-level; reviewers must enforce prohibited/restricted products and follow up product updates. Before onboarding at scale add product review, reporting, audit history, rate limits, and merchant verification.
- Customer's cart is single-merchant and session-only. WhatsApp opens a prefilled enquiry; it is not a confirmed order. Product availability, final price and delivery must be confirmed by the merchant.
- Marketing: add a share link/QR to merchant receipts after consent, store promotions, real attribution analytics, search indexing (SSR storefront URLs), verified profiles, and locality filters.
- Phase 2: server-priced digital orders and payment ledger integration, verified merchant M-Pesa, order lifecycle, inventory reservations, delivery and returns. Do not reuse till checkout unauthenticated; do not trust client totals.

## Staging permission and UX matrix (must run before launch)
1. Anonymous: no access to private merchant tables or source catalog; browse RPC returns only approved, opted-in active shops and selected unarchived products. Check response field allowlist; no cost, inventory or private contacts.
2. Merchant A: can create/edit own storefront, select/unselect own products, choose quote-only. Cannot publish another merchant's products or approve self; cannot edit other businesses' storefronts or listings. Teller cannot write.
3. Platform admin: can inspect stores and approve/suspend. A suspended business must vanish immediately even when marketplace approval remains true. Unpublishing removes both shop and products, and archiving a product removes it.
4. Try duplicate slug, malformed numbers, invalid slug, XSS text, negative paging, another tenant's product, no match, image failure, network failure. Verify no unsafe links or fake checkout success.
5. Guest purchases: search shop or town, select products, quantity change, remove item, one merchant per cart, WhatsApp destination exactly the public store number. A WhatsApp message is only prepared; buyer must send.
6. Run accessibility checks on mobile and desktop, plus build allowlist and all existing POS tests.


## Design consistency

The shopper storefront and order tracking load `assets/css/theme.css` (which imports `brand.css`) before `marketplace.css`. The public `dogo-market-shell dogo-clay` skin uses the same brand tokens, typeface, logo, inputs, cards, focus styles, and primary/secondary buttons as the new multipage POS shell. `marketplace.css` owns responsive commerce layout only; it must not define its own colors or font. Public pages use the default DogoPOS palette and remain accessible without merchant authentication or authenticated navigation scripts. Merchant store management and online orders use the existing DogoPOS app shell and each business's chosen theme preset. Change shared brand colors in `brand.css`, not on individual marketplace pages.

## Combined customer experience

The shopper home has a responsive persistent search header, brand-led storefront discovery, category chips and town search learned from the public listings retrieved so far, a normal product grid and a compact quick-order catalogue with a live basket summary. Search remains server-side with the existing RPC; the chips are queries, not a complete category taxonomy or geographic distance ranking. Product details, save/unsave and recently viewed lists use device-local storage (at most 20 references per list; no personal profile or payment information in these lists). Saved items are resolved again via the public approved catalogue before display or adding to the cart; if unavailable they are not purchasable. The existing single-merchant basket and merchant-confirmed checkout remain intact.

Order tracking displays real server-recorded milestones, status history and the confirmed subtotal/fee/total. It continues to require the private order tracking code, including on devices that remember the most recent order. The UI must not create fictitious delivery dates, discount percentages, stock/ratings, order events or settlement confirmations. Changing an order code resets the prior payment state and prevents using its quote with another code.

Follow-up launch requirements inspired by mature commerce journeys: customer accounts and secure multi-order history, verified order-event inbox and optional push/email/SMS notifications; authenticated cancellation/return/refund workflows with stock and reviewed settlement reconciliation; merchant-created promotion/voucher rules applied server-side; delivery/pickup choices with actual serviceability, fees and merchant-approved dates. Product recommendations, reviews and sponsored placements must use genuine product, review or campaign data and identify sponsorship. None of these features is implied by the visual layout.
