# DogoPOS Website CMS — Replacement Specification

## Goal

Replace the existing Admin → Landing Page visual-editing feature with a proper **Admin → Website CMS**. This is a website content-management area inside the existing DogoPOS Platform Admin Console, not a replacement for the Platform Admin Console itself.

Repository: `Allen-Otty/mini-pos`
Implementation branch: `feat/dogopos-admin-cms`
Base: `main`

## Existing implementation discovered

- Admin console: `admin/index.html`
- Current navigation item: `Landing Page` (`data-tab="landing"`)
- Current editor: an iframe pointed at `../index.html?cms=edit`
- Existing public-page integration: `assets/js/landing-cms.js`
- Existing content store: Supabase `landing_content` table (`key`, `value`)
- Existing media bucket: Supabase Storage `landing-assets`
- Existing editor supports click-to-edit text, image replacement, links, hiding blocks, announcement banner and saving overrides.
- Existing editor verifies a session and calls `is_platform_admin`.
- The main POS app and platform admin functions must remain intact.

## Required replacement

Remove the old standalone **Landing Page** tab and its duplicated quick-action entry. Replace it with **Website CMS** in the same admin navigation position. The new CMS must be a structured editorial workspace; do not merely rename the old iframe editor.

### CMS workspace

1. **Overview**
   - Website status, published pages, drafts, scheduled content, recent edits.
   - Quick actions: New Page, Edit Homepage, Media Library, Preview Website.
2. **Pages**
   - List/search/filter pages by title, URL slug, status and last updated.
   - Create, edit, duplicate, archive and delete pages (with confirmation).
   - Page fields: title, slug, page type/template, excerpt, featured image, status.
   - Support homepage, features, pricing, about, contact, FAQ, blog/article and custom pages.
   - Prevent duplicate slugs and protect the homepage/system routes.
3. **Page editor**
   - Structured section/block editor with reorder, add, duplicate, hide and delete.
   - Initial blocks: hero, rich text, image, image-with-text, feature grid, statistics, testimonials, CTA, pricing-plan reference, FAQ accordion, logo strip, announcement banner and contact details.
   - Edit each block's text, images, links, alignment and supported style options.
   - Desktop/tablet/mobile preview.
   - Keep the existing visual click-to-edit experience as an optional **Visual Editor** action, not as the entire CMS.
4. **Media Library**
   - Browse/search uploaded media, upload images, preview, edit alt text, copy URL and delete unused media.
   - Use the existing `landing-assets` bucket initially; validate MIME type and file size and use safe unique object paths.
5. **SEO & social**
   - SEO title, meta description, canonical URL, index/no-index, Open Graph title/description/image and social preview.
   - Generate page metadata from saved CMS records; preserve sensible defaults for pages not yet migrated.
6. **Publishing workflow**
   - Draft, preview and publish states; scheduled publishing only if a reliable server-side scheduler exists.
   - Save draft must not change the public website.
   - Publish must update the public page atomically and invalidate/update the relevant cache.
   - Show last published time and editor identity.
7. **Revision history**
   - Record who changed what and when.
   - Restore a previous published revision with an explicit confirmation.
8. **Navigation & global settings**
   - Manage public header/footer navigation, contact details, social links and global announcement bar.
   - Do not duplicate plan pricing management: plans, prices and plan limits remain under the existing Plans/Pricing area and the CMS should reference them.

## Data and migration requirements

Create additive Supabase migrations for a normalized CMS model, for example:
- `cms_pages`: page identity, slug, title, template, excerpt, status, SEO fields, timestamps and author/publisher IDs.
- `cms_page_revisions`: immutable page snapshots and revision metadata.
- `cms_media`: storage object path, public URL, MIME type, dimensions, alt text, size and uploader.
- `cms_navigation` or an equivalent settings record for header/footer menus and global website settings.

Store page sections as validated JSONB with a versioned block schema. Add indexes and constraints for unique slugs and statuses. Add Row Level Security policies so only authenticated platform admins can create/update/publish CMS content; public visitors may read only published pages and public media metadata.

Do not drop or overwrite `landing_content` during migration. Preserve the current homepage as a fallback until the new CMS homepage has been fully migrated and verified. Provide a one-time, repeatable migration/import path for existing landing content where practical. Keep the old renderer available as a fallback until the new renderer is confirmed live.

## Public website integration

- Render published CMS pages on the public DogoPOS website using the existing site design system and responsive layout.
- Keep existing login/signup flows, POS routing, plan cards and subscription logic unchanged.
- Plan cards must continue to read the canonical plan catalog; do not create a second pricing source.
- Add safe rendering for rich text and blocks; never inject arbitrary scripts or unsafe HTML from CMS content.
- Add preview-only access for platform admins that does not expose drafts publicly.
- Unknown or unpublished slugs should return a proper not-found response/page.

## Security and reliability

- Reuse the existing platform-admin authentication pattern, but enforce authorization in Supabase RLS/database policies as well as the UI.
- Never expose Supabase service-role credentials in browser code.
- Validate all content and URLs; reject javascript/data URLs and unsafe HTML.
- Restrict media uploads to approved image types and reasonable file sizes.
- Log publishing, deleting, restoring and media deletion actions.
- Handle network failures without losing the editor's unsaved local changes.
- Add loading, empty, success and error states; confirm destructive actions.
- Do not change tenant/business data, sales, inventory, payments, subscriptions, eTIMS or POS roles.

## Design direction

Use the existing DogoPOS admin visual language: clean light claymorphism, soft green/lime accents, dark green text, rounded panels, clear typography and responsive mobile-first layouts. The CMS should feel like a professional publishing dashboard, not a raw database form.

## Acceptance criteria

- Admin navigation shows **Website CMS**, not **Landing Page**.
- The CMS opens inside the existing admin console and is usable on mobile and desktop.
- An admin can create a draft page, add/reorder/edit blocks, upload/select media, edit SEO, preview the draft and publish it.
- Draft changes never leak to public visitors.
- Published changes appear on the public website and survive refresh/redeploy.
- Revision history can restore a previous version.
- Existing homepage, login/signup, plan catalog, POS admin features and all business operations continue working.
- Add tests for authorization, slug uniqueness, draft/public visibility, block validation and publish/restore flows.
- Run available syntax/build/test checks and document any dashboard-only Supabase setup required.

## Implementation discipline

Work only on `feat/dogopos-admin-cms`. Inspect the actual schema and migrations before writing SQL. Do not assume the current `landing_content` schema beyond the observed `key` and `value` fields. Make additive, reversible migrations; do not push to or modify `main`. Report changed files, migrations, tests and any remaining manual Supabase configuration.


## Implementation status (development branch)

The first implementation pass is committed on `feat/dogopos-admin-cms`:

- Replaced the old Landing Page admin navigation/tab with Website CMS.
- Added a CMS workspace for pages, draft/publish status, section editing/reordering, SEO metadata, media upload/library, site settings, and revision history.
- Added structured JSON items for feature/statistic/testimonial/FAQ-style blocks.
- Added a public renderer at `website-page.html?slug=<published-slug>`; it only queries published pages and safely renders text, images and links.
- Added header/footer navigation settings, announcement banner, contact details and footer text.
- Added an additive Supabase migration for pages, revisions, site settings, RLS and admin-only CMS media object management.
- Preserved the existing `landing_content` table, `landing-assets` bucket, and legacy renderer as a fallback. The old editor is no longer exposed in the admin navigation.

### Deployment steps still required

1. Review and run `supabase/migrations/202612020001_website_cms.sql` in the project's Supabase SQL Editor.
2. Confirm the existing `landing-assets` bucket exists and is configured for public image delivery; CMS uploads are restricted to the `cms/` object prefix for platform admins.
3. Deploy the branch to a preview environment and test with a real platform-admin account and a non-admin/public browser session.
4. Create and publish pages, then add their URLs to the website's header/footer navigation settings.

### Known first-pass limitations

- The CMS public page route is `website-page.html?slug=<slug>`; the existing homepage at `index.html` remains the fallback and has not been replaced by a CMS-managed homepage.
- Header/footer navigation is edited as validated JSON arrays rather than a drag-and-drop menu builder.
- Automated browser tests and a live Supabase migration run have not been executed in this connector session. Do not merge/deploy until the migration and role-based checks pass.
