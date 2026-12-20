# Dogo ID trust boundaries

Existing auth.users.id values are Dogo IDs. No password migration, account duplication, email joins or profile backfill. The production snapshot contained 21 Auth identities and 14 matching POS profiles. Do not infer roles for the other seven. A successful Auth lookup alone never provisions a business.

- Buyer sessions use the same Supabase client storage as the POS. The Express buyer guard calls Auth for the bearer token and requires an email-confirmed, non-anonymous user. Confirmation metadata alone is insufficient for KYC. Existing business provisioning sets this flag administratively.
- Businesses retain their profiles and platform_admins authorization paths. A restrictive policy blocks browser profile inserts. A trigger protects ID and tenant reassignment and self changes to role, branch and active state. Existing team admin policies still govern staff changes.
- Five pathways write one submitted application per user and pathway. Only organization and region accompany the choice. A separate platform admin with aal2 can move submitted to under_review and then approved or declined. The trigger logs both transitions. Approval does not grant a role. Audit data is service-readable only.
- Local favourites, recent products and the last tracking code use UUID-specific keys. Unattributed legacy browser data remains untouched. Local storage is accessible to other users of the browser profile. No automatic import or cloud sync.
- Orders use a hash of the authenticated UUID and a random tracking code. Old unbound codes cannot be silently claimed. Production had no marketplace_orders table. Check other environments for outstanding orders before upgrades.

Multiple concurrent organization memberships, delegated invitations, device revocation, generalized permissions and complete suspension enforcement remain open. Preserve existing owner and platform switching until those paths have migration tests.

## First business and private drafts · 21 December
A confirmed buyer without a POS profile, owned business or platform role can create one new free business from My Dogo. The SQL function locks the Auth row, checks account eligibility and writes the tenant and owner profile in one transaction. Identity and email come from Auth. Existing staff cannot switch tenants through this path. A second request is rejected. Reload to recover after a lost response.

Draft storage is separate from review. Only the applicant can read, update or discard a draft. Submission deletes its matching draft in the same transaction.
