# Payment release controls

Preserve physical POS cash, Till, Paybill, Pochi and M-Pesa settings. Online checkout remains a catalogue pilot. No real charge, settlement, provider contact or customer message was attempted.

The reported Pesapal dashboard rejection cannot be diagnosed from repository access. Ask Pesapal Kenya to confirm the legal entity and merchant account type eligible for API 3.0, KYC documentation, settlement destination and whether this marketplace model is authorized. Obtain written confirmation before accepting third-party funds. Do not assume escrow, aggregation or split-settlement rights.

1. Obtain sandbox consumer key and secret, register an HTTPS IPN endpoint for /api/marketplace/callbacks/pesapal and record its notification UUID. See [API 3.0](https://developer.pesapal.com/how-to-integrate/e-commerce/api-30-json).
2. Set DOGO_MARKETPLACE_PESAPAL_MODE to sandbox. Use secret storage for DOGO_MARKETPLACE_PESAPAL_MERCHANTS keyed by business UUID with unique account_ref, consumer_key, consumer_secret, notification_id and is_live false. Bind the matching approved destination in staging. Never put credentials in client files.
3. Test hosted redirect, provider status re-query, merchant reference, currency, exact KES amount, duplicate IPNs, timeout, ambiguous payment, reversal and refund reconciliation. Browser returns never authorize fulfilment. Verify B2B independently.
4. Keep DOGO_MARKETPLACE_CHECKOUT_ENABLED and DOGO_MARKETPLACE_PESAPAL_ENABLED off in production until stock, API, settlement and incident controls pass. Production credentials and IPN registrations are separate. No card storage.

Local tests used mocked provider responses. No external sandbox round trip was verified.
