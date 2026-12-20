# Owner checklist before launch

1. In [Render](https://dashboard.render.com/web/srv-dcduc7mk1f9s739ut550), supply the HTTPS Upstash REST URL and token from an authorized free-tier instance. Set API_PROXY_SECRET to the same random secret of at least 32 characters on the Worker and Render. Use the secret managers. Never paste keys into chat. Verify SUPABASE_SERVICE_ROLE_KEY is separately configured on the trusted backend before ledger operations.
2. Verify Cloudflare production routing, Supabase Auth allowed redirects for My Dogo and password recovery, email delivery and abuse controls. Enroll a platform reviewer in TOTP and nominate an independent reviewer for conflicts.
3. Complete the Pesapal steps in PAYMENT_INTEGRATION.md. Keep payments disabled until live authorization, sandbox acceptance and merchant reconciliation are evidenced.
4. Have Kenyan counsel review privacy, retention, refunds, consumer terms, merchant agreements, finance consent and international transfers. Confirm KRA eTIMS credentials and acceptance separately. Do not advertise tax or financial regulatory approval.
5. Authorize launch only after staging exercises, recovery drill and independent production smoke checks. No plan upgrades are required by this change.
