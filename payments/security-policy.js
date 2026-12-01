// Phase 1 containment. Gateway mode and merchant identity are server-owned.
export function validatePaymentAmount(amount, gateway) {
  if (typeof amount !== 'number' && (typeof amount !== 'string' || !/^\d+(\.\d{1,2})?$/.test(amount))) return false;
  const n = Number(amount);
  return Number.isFinite(n) && n >= 1 && n <= 1000000 &&
    Math.abs(n * 100 - Math.round(n * 100)) < 1e-7 &&
    (gateway !== 'mpesa' || Number.isInteger(n));
}
export function validateGatewayUpdate(body) {
  return !!body && typeof body === 'object' && !Array.isArray(body) &&
    Object.keys(body).length === 1 && typeof body.enabled === 'boolean';
}
export function gatewayAvailable(gateway, cfg, env = process.env) {
  if (!cfg || cfg.enabled !== true) return false;
  const prod = env.NODE_ENV === 'production';
  // Never permit simulated providers in a production process, regardless of UI mode.
  if (gateway === 'kcb' || gateway === 'airtel') return !prod && !cfg.is_production && env.DOGO_ENABLE_PAYMENT_SIMULATOR === '1';
  if (gateway === 'mpesa') {
    if (prod || cfg.is_production) return cfg.is_production === true &&
      [env.MPESA_CONSUMER_KEY, env.MPESA_CONSUMER_SECRET, env.MPESA_PASSKEY, env.MPESA_SHORTCODE].every(v => typeof v === 'string' && v.trim()) &&
      !env.MPESA_CONSUMER_KEY.toLowerCase().includes('mock') && env.MPESA_SHORTCODE.trim() !== '174379';
    return !!(cfg.consumer_key && cfg.consumer_secret) || env.DOGO_ENABLE_PAYMENT_SIMULATOR === '1';
  }
  if (gateway === 'paystack') {
    const key = env.PAYSTACK_SECRET_KEY || '';
    return prod || cfg.is_production ? cfg.is_production === true && key.startsWith('sk_live_') : key.startsWith('sk_test_');
  }
  return false;
}
