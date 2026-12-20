# Release status · 20 December 2026 EAT

**NO-GO for public onboarding.** Frontend assets are live. Full commerce is not verified.

- Audited Allen-Otty/mini-pos main at b4074f3. Pushed fce0644 (buyer guard), ceb4cfc (identity SQL), 61fb031 (onboarding), e658b36 (review) and 9bba5b2 (pilot and tests) without force.
- [Pages deployment](https://github.com/Allen-Otty/mini-pos/actions/runs/50676739934) succeeded. [My Dogo](https://dogopos.co.ke/my-dogo.html) returned 200. HTML and my-dogo.js, market-identity.js and marketplace.js matched the built files byte-for-byte. The [homepage](https://dogopos.co.ke/) contains the new route. Edge SEO transforms account for the index differences. [Market](https://dogopos.co.ke/marketplace.html) remains a catalogue pilot.
- Production mini-pos-backend accepted 20261220202921_dogo_identity and 20261220203423_dogo_application_review. Migration history, four application policies and event table confirmed. Existing accounts retained. No wholesale or checkout migrations, Auth settings or provider configuration changed.
- Render dogo-pos-api has automatic deployment off. The latest listed manual deployment dep-dcduc86k1f9s739ut6l0 at 06cd0b8 failed on 11 December. Historical logs returned empty. The observed configuration lacks UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN and API_PROXY_SECRET, required by production-config.js. This blocks current startup. The exact historical cause is unconfirmed. SUPABASE_SERVICE_ROLE_KEY is also absent from the service variable list. Direct /healthz timed out. No redeploy attempted with missing secrets.
- After configuration, validate a staging build with production checks enabled, test /healthz and the Worker proxy, check rate limiting, callbacks and RLS. Deploy only after readiness passes. Roll back via a reviewed revert and prior known-good build. Preserve application data and restrictive policies. Never restore guest checkout or self-provisioning. Test database recovery in a separate project first.

## 21 December
Supabase accepted 20261220211014_dogo_start_business and 20261220211130_dogo_application_drafts. Production permissions confirmed. Frontend commits 9f74145 and bf47b83 add existing-buyer setup and private drafts. Render configuration still lacks the startup secrets listed above. No changes to payments.
