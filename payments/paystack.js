import crypto from 'crypto';
import {minorUnits} from './financial-integrity.js';
import {validPaystackRedirect} from './marketplace-paystack.js';
import {
  createPaymentRequest,
  getPaymentRequest,
  updatePaymentRequest,
  findRequestByGatewayRef,
  findRequestByCheckoutId,
  getInternalConfig
} from './store.js';

/**
 * Initiates a Paystack checkout or charge request
 */
export async function initiatePaystackPayment({ email, phone, amount, customerId, cart, metadata = {} }) {
  const config = await getInternalConfig('paystack',metadata.business_id);
  const units=minorUnits(amount);if(units<100)throw Error('Paystack minimum is KES 1');
  const numericAmount=units/100;
  const customerEmail=String(email||'').trim();
  if(!/^\S+@\S+\.\S+$/.test(customerEmail)||customerEmail.length>254)throw Error('Enter a valid customer email for Paystack');

  const secretKey = config?.secret_key;
  if (!secretKey) {
    throw new Error('Paystack is not configured. Save your Paystack Secret Key in Settings > Integrations first.');
  }

  const request = await createPaymentRequest({
    gateway: 'paystack',
    amount: numericAmount,
    phone: phone || '',
    customerId,
    cart,
    metadata: {
      ...metadata,
      email: customerEmail,
      currency: 'KES'
    }
  });

  const callbackBase = process.env.APP_URL || 'http://localhost:3000';

  // Ask Paystack for a real hosted checkout page. Without this call no money moves.
  let authorizationUrl = null;
  let paystackRef = null;
  let accessCode = null;
  const apiBase = config.is_production ? 'https://api.paystack.co' : 'https://api.paystack.co'; // test and live share one API host; the key decides the mode
  try {
    const psResp = await fetch(`${apiBase}/transaction/initialize`, {
      method: 'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: customerEmail,
        amount: units, // Paystack expects kobo (subunits)
        currency: 'KES',
        reference: request.checkout_request_id,
        callback_url: `${callbackBase}/payment-complete.html`,
        metadata: { payment_request_id: request.id }
      })
    });
    const psData = await psResp.json();
    if (psResp.ok && psData.status===true && psData.data?.reference===request.checkout_request_id && validPaystackRedirect(psData.data.authorization_url)) {
      authorizationUrl = psData.data.authorization_url;
      accessCode = psData.data.access_code;
      paystackRef = psData.data.reference;
    } else {
      throw new Error('Paystack initialization not confirmed');
    }
  } catch {
    await updatePaymentRequest(request.id,{result_desc:'Paystack initiation uncertain. Reconcile the original reference before retrying.'});
    return {success:true,payment_request_id:request.id,checkout_request_id:request.checkout_request_id,authorization_url:null,amount:numericAmount,gateway:'paystack',message:'Paystack initiation uncertain. Check the original payment before retrying.'};
  }

  await updatePaymentRequest(request.id, {
    checkout_request_id: paystackRef,
    merchant_request_id: paystackRef,
    authorization_url: authorizationUrl,
    result_desc: 'Paystack checkout page opened. Waiting for customer completion.'
  });

  return {
    success: true,
    payment_request_id: request.id,
    checkout_request_id: paystackRef,
    authorization_url: authorizationUrl,
    access_code: accessCode,
    amount: numericAmount,
    gateway: 'paystack',
    email: customerEmail,
    message: `Paystack checkout opened for KES ${numericAmount.toFixed(2)}.`
  };
}

/**
 * Re-checks a payment directly with Paystack (server-to-server). This is the
 * authoritative confirmation used by /status - the webhook is a convenience, not the source of truth.
 */
export async function verifyPaystackPayment(paymentRequestId) {
  const request = await getPaymentRequest(paymentRequestId);
  if (!request || request.gateway!=='paystack' || !request.checkout_request_id) return request || null;
  const config = await getInternalConfig('paystack',request.metadata?.business_id);
  const secretKey = config?.secret_key;
  if (!secretKey) return request; // cannot verify without a key; leave status untouched

  try {
    const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(request.checkout_request_id)}`, {
      headers: { Authorization: `Bearer ${secretKey}` },redirect:'error',signal:AbortSignal.timeout(10000)
    });
    const data = await resp.json();
    if (resp.ok && data.status===true && data.data) {
      const tx = data.data;
      if (tx.status === 'success') {
        const paidAmount = Number(tx.amount) / 100;
        if (!verifiedPosPaystack(request,tx,secretKey)) {
          // Mismatched evidence is not proof of failure; keep the original request unresolved.
          return request;
        } else if (request.status === 'pending') {
          await updatePaymentRequest(request.id, {
            status: 'success',
            receipt_reference: tx.reference,
            amount_paid: paidAmount,
            result_desc: `Paystack payment confirmed via ${tx.channel || 'card/mobile'}.`,
            raw_callback: tx
          });
        }
      } else if (tx.reference===request.checkout_request_id && tx.domain===(secretKey.startsWith('sk_live_')?'live':'test') && ['failed', 'abandoned', 'reversed'].includes(tx.status) && request.status === 'pending') {
        await updatePaymentRequest(request.id, {
          status: tx.status === 'failed' ? 'failed' : 'pending', // abandoned stays pending (customer may still pay)
          result_desc: `Paystack reports ${tx.status}.`
        });
      }
    }
  } catch (err) {
    console.warn('[Paystack verify] network error:', err.message);
  }
  return await getPaymentRequest(paymentRequestId);
}

/**
 * Verifies Paystack Webhook with HMAC-SHA512 against raw payload
 */
export async function verifyAndProcessPaystackCallback(payload, rawBody, headers = {}) {
  if(!payload||typeof payload!=='object')return {verified:false,statusCode:400,response:{message:'Invalid payload'}};
  const reference = payload.data?.reference;
  if(typeof reference!=='string'||!reference||reference.length>128)return {verified:false,statusCode:400,response:{message:'Invalid reference'}};
  const request = await findRequestByGatewayRef('paystack', reference);
  if(!request)return {verified:false,statusCode:404,response:{message:'Unknown payment'}};
  const config = await getInternalConfig('paystack',request.metadata?.business_id);
  const signature = headers['x-paystack-signature'];
  const secretKey = config.secret_key; // resolved centrally in store.js — never falls back to a hardcoded value

  if (!payload || typeof payload !== 'object') {
    return { verified: false, statusCode: 400, response: { message: 'Invalid payload' } };
  }

  // 1. Signature Verification with HMAC-SHA512
  // Paystack always signs its webhooks, so the signature is required in every environment
  // (previously a request with no header was accepted outside production, and a header with no
  // raw body skipped the check entirely).
  if (!secretKey) {
    return { verified: false, statusCode: 503, response: { message: 'Webhook secret not configured' } };
  }
  if (!signature || !rawBody) {
    console.warn('[Paystack Webhook] Missing signature or raw body - rejected');
    return { verified: false, statusCode: 401, response: { message: 'Signature required' } };
  }
  {
    try {
      const hash = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
      const signatureBuffer = Buffer.from(signature, 'hex');
      const hashBuffer = Buffer.from(hash, 'hex');

      if (signatureBuffer.length !== hashBuffer.length || !crypto.timingSafeEqual(signatureBuffer, hashBuffer)) {
        console.warn('[Paystack Webhook] Invalid HMAC-SHA512 signature');
        return { verified: false, statusCode: 401, response: { message: 'Invalid signature' } };
      }
    } catch (e) {
      console.warn('[Paystack Webhook] Signature verification error:', e.message);
      return { verified: false, statusCode: 401, response: { message: 'Invalid signature format' } };
    }
  }

  const event = payload.event;
  const data = payload.data || {};

  // Check event type
  if (event !== 'charge.success') {
    return { verified: true, statusCode: 200, response: { message: `Ignored event: ${event}` } };
  }




  if (!request) {
    console.warn(`[Paystack Webhook] No matching transaction for ref: ${reference}`);
    return { verified: false, statusCode: 200, response: { message: 'Acknowledged' } };
  }

  if(!verifiedPosPaystack(request,data,secretKey))return {verified:false,statusCode:409,response:{message:'Payment evidence mismatch'}};
  const settled=await verifyPaystackPayment(request.id);
  if(settled?.status!=='success')return {verified:false,statusCode:503,response:{message:'Provider verification pending'}};
  const receiptRef=settled.receipt_reference,paidAmount=Number(settled.amount_paid);

  return {
    verified: true,
    statusCode: 200,
    paymentRequestId: request.id,
    receipt: receiptRef,
    amount: paidAmount,
    status: 'success',
    response: { message: 'Webhook verified and processed' }
  };
}

export function verifiedPosPaystack(request,tx,secretKey){
 try{return tx?.status==='success'&&tx.reference===request.checkout_request_id&&tx.currency==='KES'&&tx.domain===(secretKey.startsWith('sk_live_')?'live':'test')&&Number.isSafeInteger(tx.amount)&&tx.amount===minorUnits(request.amount);}
 catch{return false;}
}
