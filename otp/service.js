import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { ledgerRequest } from '../payments/ledger-claims.js';
import { normalizeWhatsApp } from '../supabase/functions/create-business/onboarding.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export function createOtpService({ delivery, pepper = process.env.DOGO_OTP_PEPPER, request = ledgerRequest }) {
  if (typeof delivery?.send !== 'function' || typeof pepper !== 'string' || !/^[a-f0-9]{64}$/i.test(pepper)) {
    throw new Error('OTP delivery and a 32-byte hex pepper are required');
  }
  const hash = (...parts) => createHmac('sha256', Buffer.from(pepper, 'hex')).update(JSON.stringify(parts)).digest('hex');
  const rpc = (endpoint, payload) => request('rpc/' + endpoint, { method: 'POST', body: JSON.stringify(payload) });

  function scope({ tenantId, phone, purpose }) {
    const recipient = normalizeWhatsApp(phone) || (typeof phone === 'string' && /^[1-9]\d{9,14}$/.test(phone) ? phone : null);
    if (!uuid(tenantId) || !recipient || typeof purpose !== 'string' || !/^[a-z][a-z0-9_-]{1,39}$/.test(purpose)) {
      throw new Error('Invalid OTP scope');
    }
    const tenant = tenantId.toLowerCase();
    return { recipient, args: { p_tenant: tenant, p_recipient: hash('recipient', tenant, recipient), p_purpose: purpose } };
  }
  function proof(args, challengeId, code) {
    return { ...args, p_id: challengeId, p_digest: hash('challenge', args.p_tenant, args.p_recipient, args.p_purpose, challengeId, code) };
  }

  return {
    async issue(input) {
      const { recipient, args } = scope(input);
      const challengeId = randomUUID();
      const code = String(randomInt(1000000)).padStart(6, '0');
      const expiresAt = await rpc('issue_internal_otp', proof(args, challengeId, code));
      if (expiresAt === null) return { status: 'rate_limited' };
      try {
        await delivery.send({ to: recipient, purpose: args.p_purpose, code, expiresAt });
      } catch (_) {
        await rpc('cancel_internal_otp', { p_id: challengeId, p_tenant: args.p_tenant });
        return { status: 'delivery_failed' };
      }
      return { status: 'sent', challengeId, expiresAt };
    },
    async verify({ challengeId, code, ...input }) {
      const { args } = scope(input);
      if (!uuid(challengeId)) return false;
      const candidate = typeof code === 'string' && /^\d{6}$/.test(code) ? code : 'invalid';
      return await rpc('consume_internal_otp', proof(args, challengeId.toLowerCase(), candidate)) === true;
    }
  };
}
