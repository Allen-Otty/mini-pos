# Internal OTP service

Customer signup creates a confirmed owner account independently of this service. The OTP module has no public route. An internal caller must authenticate its actor and resolve the tenant and recipient from authorized server data before calling it.

Create the service with a provider exposing `send({ to, code, purpose, expiresAt })`. Store a 32-byte random key as 64 hexadecimal characters in the server-only `DOGO_OTP_PEPPER` secret. Keep it stable between deploys. Rotation invalidates outstanding challenges. Persist the returned challenge ID with the internal operation and proceed only after `verify()` returns true.

The database stores keyed digests and serializes issuance per tenant. Each recipient is limited to one send per minute and three sends per rolling hour. Each tenant is limited to 100 sends per rolling hour. Challenges expire after five minutes and allow five wrong attempts. Failed delivery invalidates the challenge and counts toward the send quota. Successful verification consumes the challenge in the same transaction. Schedule the service-role-only `prune_internal_otps()` RPC to remove expired records after one day when the service is activated.

## WhatsApp Cloud API

In Meta WhatsApp Manager, verify the official DogoPOS business number, identify its **Phone Number ID**, and create an approved authentication template with a copy-code button. Pass that ID, the approved template name and language, the current supported Graph API version, and a server-held WhatsApp access token to `createWhatsAppOtpDelivery()`. The sender is identified by the Phone Number ID in the Graph API path. The recipient is passed separately in the message.

Test with an authorized development recipient before enabling delivery. Avoid logging the OTP, phone number, or Meta access token. The adapter tests use an injected transport and never send WhatsApp messages.
