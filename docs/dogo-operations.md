# Dogo Operations Centre
- Platform console: Operations Centre or Dogo Market → Market statistics, parcels & complaints.
- Store administration: Operations & Support in the POS sidebar, or from Dogo Market.
- Reporting: verified POS transactions and gross sales, Nairobi calendar days (7/30/90), market catalogue records, online checkout status counts if the order source exists. Gross sales are not Dogo revenue. Case and parcel queues are current-state, not period-filtered.
- Authorized platform administrators can work across businesses; an active store admin can only access their own actual profile business. The authenticated Edge Function verifies the user with Supabase Auth, derives scope server-side, and calls service-only database resources. No direct authenticated table access.
- Parcel references and courier tracking codes are manually entered; each update adds a timestamped status and note. They do not verify courier delivery or provide real GPS. Customer tracking-code portal and courier webhooks are not activated.
- Complaints can be logged by platform / merchant administrators (including on behalf of customers). Cases do not create refunds, edit sales, change checkout state or move money. Guest buyer complaint submission is a separate release gate; checkout tables currently absent and live payment activation remains disabled.
- No sample rows are inserted. Real zero counts are distinct from unavailable sources. Never put card credentials, passwords, or personal information in case notes.
- Apply the tracked register migration, deploy `dogo-operations` and the updated `ai-assistant` functions. Test using two different authenticated merchant accounts and a platform account. No courier or payment APIs are required for this release.
