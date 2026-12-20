# Security review · 20 December 2026

Production metadata showed a self-insert policy on profiles, authenticated INSERT privilege and a browser fallback assigning admin on missing profile. Removed that fallback and invalid email joins. Applied restrictive inserts and membership guards. Deployed business and teller functions reference service credentials. Recheck both with disposable staging accounts. No live privilege escalation was attempted.

The second migration grants status-column updates subject to independent platform admin RLS, aal2, allowed transitions and mandatory audit. No end-user audit writes. The identity test exercises policy boundaries with disposable roles. No privileged permission derives from signup metadata or application approval.

## Supabase advisor follow-up
- platform_payment_destination projects platform M-Pesa destination details and plan prices. Anonymous SELECT was false. Retain existing permissions pending review of signed-in visibility and dependent billing flows.
- Anonymous executable public definer functions included current_business_id, get_invoice_public and clear_pending_plan. The last is a trigger. Verify invoice scope, tenant helper semantics and authenticated definer grants individually before narrowing access. Public catalogue wrappers use invoker rights. No bulk grant changes.
- Advisor also reported RLS without policies and disabled leaked password protection. Check service-only tables deliberately. Confirm plan support before enabling paid options.
- Existing CSP permits inline script and eval. Plan hash or nonce migration. Shared-device storage, revocation, abuse throttles, webhook replay controls, backup recovery and production monitoring need follow-up. No certification implied.

## 21 December
The new privileged provisioning function uses a fixed empty search path and checks the current Auth account under a row lock. It accepts no user, role, subscription or business identifiers. Guest EXECUTE was verified false. No direct browser profile writes were re-enabled. Private drafts use RLS. Anonymous SELECT was verified false.
