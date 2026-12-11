import crypto from 'node:crypto';
import { darajaToken } from './mpesa-settings.js';
import { createPaymentRequest, getPaymentRequest, updatePaymentRequest, findRequestByGatewayRef, getInternalConfig } from './store.js';

function callbackToken(id, secret) {
  return crypto.createHmac('sha256', secret).update('daraja-stk-callback:' + id).digest('hex');
}

function sameDarajaReferences(request, callback) {
  return typeof callback?.CheckoutRequestID === 'string' && typeof callback.MerchantRequestID === 'string' &&
    request.checkout_request_id === callback.CheckoutRequestID && request.merchant_request_id === callback.MerchantRequestID;
}

export function matchedMpesaCallback(request, callback, token, secret) {
  if (!request || request.gateway !== 'mpesa' || typeof secret !== 'string' || secret.length < 32 ||
      !/^[a-f0-9]{64}$/.test(typeof token === 'string' ? token : '') || !sameDarajaReferences(request, callback)) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(callbackToken(request.id, secret)));
}

/**
 * Normalizes Kenyan telephone numbers to Safaricom Daraja format: 2547XXXXXXXX or 2541XXXXXXXX
 */
export function normalizeMpesaPhone(phoneStr) {
  if (!phoneStr) return null;
  let digits = String(phoneStr).replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = '254' + digits.slice(1);
  } else if (digits.startsWith('7') || digits.startsWith('1')) {
    digits = '254' + digits;
  } else if (digits.startsWith('2540')) {
    digits = '254' + digits.slice(4);
  }
  if (!/^254(7|1)\d{8}$/.test(digits)) {
    // Return original digits if already 12 digits, else best effort
    if (digits.length === 12 && digits.startsWith('254')) return digits;
  }
  return digits;
}

/**
 * Formats date to Daraja timestamp: YYYYMMDDHHmmss
 */
export function formatDarajaTimestamp(date = new Date()) {
  const nairobi = new Date(date.getTime() + 3 * 60 * 60 * 1000);
  return nairobi.toISOString().slice(0, 19).replace(/[^0-9]/g, '');
}

/**
 * Generates Daraja password base64(Shortcode + Passkey + Timestamp)
 */
export function generateDarajaPassword(shortcode, passkey, timestamp) {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
}

/**
 * Initiates an M-Pesa STK Push (Lipa na M-Pesa Online)
 */
export async function initiateMpesaStkPush({ phone, amount, customerId, cart, metadata = {} }) {
  const config = await getInternalConfig('mpesa',metadata.business_id);
  const normalizedPhone = normalizeMpesaPhone(phone);

  if (!/^254[71]\d{8}$/.test(normalizedPhone || '')) {
    throw new Error('Please provide a valid Safaricom phone number (e.g. 0712345678).');
  }

  const numericAmount = Number(amount);
  if (!Number.isSafeInteger(numericAmount) || numericAmount < 1) throw new Error('M-Pesa requires a positive whole-shilling amount');
  const shortcode = config.shortcode || '174379';
  const passkey = config.passkey;
  const timestamp = formatDarajaTimestamp();

  // Create internal pending record
  const request = await createPaymentRequest({
    gateway: 'mpesa',
    amount: numericAmount,
    phone: normalizedPhone,
    customerId,
    cart,
    metadata: {
      ...metadata,
      payment_type: config.payment_type,
      shortcode,
      timestamp,
      callback_proof_required: process.env.NODE_ENV === 'production'
    }
  });

  // Check if live Daraja API credentials are configured
  const hasLiveCredentials = config.consumer_key && config.consumer_secret && !config.consumer_key.includes('mock');

  // Production must never fake a prompt: without live credentials there is no way a real
  // payment can happen, and the callback layer would reject any success claim anyway.
  if (!hasLiveCredentials && config.is_production) {
    throw new Error('M-Pesa production mode is on but Daraja credentials are missing. Set MPESA_CONSUMER_KEY and MPESA_CONSUMER_SECRET (and MPESA_PASSKEY) before accepting live payments.');
  }

  if (hasLiveCredentials) {
    try {
      if (!passkey) throw new Error('M-Pesa passkey is required');
      const password = generateDarajaPassword(shortcode, passkey, timestamp);
      const accessToken = await darajaToken(config);
      const callbackUrl = new URL('/api/payments/callbacks/mpesa', process.env.APP_URL || 'https://dogo-pos.internal');
      if (process.env.NODE_ENV === 'production') {
        callbackUrl.searchParams.set('payment', request.id);
        callbackUrl.searchParams.set('proof', callbackToken(request.id, process.env.API_PROXY_SECRET));
      }
        const stkUrl = config.is_production
          ? 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest'
          : 'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest';

        const stkRes = await fetch(stkUrl, {
          method: 'POST',
          signal: AbortSignal.timeout(13000),
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            BusinessShortCode: shortcode,
            Password: password,
            Timestamp: timestamp,
            TransactionType: config.payment_type === 'paybill' ? 'CustomerPayBillOnline' : 'CustomerBuyGoodsOnline',
            Amount: numericAmount,
            PartyA: normalizedPhone,
            PartyB: shortcode,
            PhoneNumber: normalizedPhone,
            CallBackURL: callbackUrl.toString(),
            AccountReference: `POS-${request.id.slice(0, 8)}`,
            TransactionDesc: `Dogo POS Sale #${request.id.slice(0, 6)}`
          })
        });

        const stkData = await stkRes.json();
        if (stkRes.ok && String(stkData.ResponseCode) === '0' && stkData.CheckoutRequestID && stkData.MerchantRequestID) {
          await updatePaymentRequest(request.id, {
            checkout_request_id: stkData.CheckoutRequestID,
            merchant_request_id: stkData.MerchantRequestID,
            provider_acknowledged: true,
            result_desc: 'STK Push sent to phone.'
          });
          request.checkout_request_id = stkData.CheckoutRequestID;
        } else if (stkRes.ok && typeof stkData.ResponseCode === 'string' && stkData.ResponseCode !== '0') {
          await updatePaymentRequest(request.id, { status: 'failed', result_desc: 'Safaricom rejected the STK prompt.' });
        } else {
          throw new Error('Daraja response did not confirm prompt delivery');
        }
    } catch (err) {
      if (process.env.NODE_ENV === 'production') throw new Error('Payment initiation uncertain; reconcile before retrying');
      console.warn('Daraja API network call failed:', err.message);
    }
  }

  return {
    success: true,
    payment_request_id: request.id,
    checkout_request_id: request.checkout_request_id,
    phone: normalizedPhone,
    amount: numericAmount,
    gateway: 'mpesa',
    message: `STK push prompt sent to ${normalizedPhone} for KES ${numericAmount.toFixed(2)}. Ask the customer to enter their M-Pesa PIN.`
  };
}

/**
 * Handles and securely verifies Safaricom Daraja STK Push Callback
 */
export async function verifyAndProcessMpesaCallback(payload, headers = {}, matchedRequest = null) {
  if (!payload || !payload.Body || !payload.Body.stkCallback) {
    return {
      verified: false,
      statusCode: 400,
      response: { ResultCode: 1, ResultDesc: 'Malformed callback payload: missing Body.stkCallback' }
    };
  }

  const callback = payload.Body.stkCallback;
  const checkoutRequestId = callback.CheckoutRequestID;
  const merchantRequestId = callback.MerchantRequestID;
  const resultCode = Number(callback.ResultCode);
  const resultDesc = callback.ResultDesc || '';

  // Locate the internal payment request
  const request = matchedRequest || await findRequestByGatewayRef('mpesa', checkoutRequestId) || await findRequestByGatewayRef('mpesa', merchantRequestId);

  if (!request) {
    console.warn(`[M-Pesa Callback] Payment request not found for CheckoutRequestID: ${checkoutRequestId}`);
    // Acknowledge to Safaricom to prevent retries
    return {
      verified: false,
      statusCode: 200,
      response: { ResultCode: 0, ResultDesc: 'Received but request not found in store' }
    };
  }

  // Handle Failure / User Cancellation
  if (resultCode !== 0) {
    let failureStatus = 'failed';
    if (resultCode === 1032) {
      failureStatus = 'cancelled';
    }

    await updatePaymentRequest(request.id, {
      status: failureStatus,
      result_desc: resultDesc || `M-Pesa transaction failed with code ${resultCode}`,
      raw_callback: payload
    });

    return {
      verified: true,
      statusCode: 200,
      paymentRequestId: request.id,
      status: failureStatus,
      response: { ResultCode: 0, ResultDesc: 'Accepted cancellation' }
    };
  }

  // Handle Success: Extract CallbackMetadata Items
  const items = (callback.CallbackMetadata && callback.CallbackMetadata.Item) || [];
  const metadataMap = {};
  for (const it of items) {
    if (it.Name) {
      metadataMap[it.Name] = it.Value;
    }
  }

  const mpesaReceipt = metadataMap.MpesaReceiptNumber;
  const amountPaid = Number(metadataMap.Amount);
  const payingPhone = metadataMap.PhoneNumber ? String(metadataMap.PhoneNumber) : request.phone;
  const transDate = metadataMap.TransactionDate ? String(metadataMap.TransactionDate) : formatDarajaTimestamp();

  // Security Check: Verify amount matches to prevent underpayment exploits
  if (typeof mpesaReceipt !== 'string' || !mpesaReceipt.trim() || !Number.isFinite(amountPaid) || amountPaid !== Number(request.amount)) {
    await updatePaymentRequest(request.id, {
      status: 'pending',
      result_desc: `Tampering detected: Paid amount KES ${amountPaid} is less than required KES ${request.amount}`,
      raw_callback: payload
    });

    return {
      verified: false,
      statusCode: 200,
      paymentRequestId: request.id,
      status: 'failed',
      response: { ResultCode: 0, ResultDesc: 'Amount mismatch' }
    };
  }

  // Mark request as verified success
  await updatePaymentRequest(request.id, {
    status: 'success',
    receipt_reference: mpesaReceipt,
    result_desc: 'M-Pesa payment confirmed successfully.',
    amount_paid: amountPaid,
    phone: payingPhone,
    transaction_date: transDate,
    raw_callback: payload
  });

  return {
    verified: true,
    statusCode: 200,
    paymentRequestId: request.id,
    receipt: mpesaReceipt,
    amount: amountPaid,
    status: 'success',
    response: { ResultCode: 0, ResultDesc: 'Callback processed successfully' }
  };
}

export async function hasLiveMpesaCredentials(business) {
  const config = await getInternalConfig('mpesa',business);
  return !!(config && config.consumer_key && config.consumer_secret && !config.consumer_key.includes('mock'));
}

/**
 * Real callback entry point. Safaricom does not sign callbacks, so the payload alone proves
 * nothing: anyone who knows a CheckoutRequestID could POST "ResultCode 0". Therefore:
 *   - callbacks for a payment that is no longer pending are ignored (no replay / no flipping
 *     a paid request to failed);
 *   - a success claim is only accepted after Safaricom's own stkpushquery confirms it, and the
 *     amount is taken from our request, never from the (forgeable) payload;
 *   - in production mode without live credentials a success claim cannot be confirmed, so it is rejected.
 * Sandbox/demo mode (no live credentials) behaves as before so local testing still works.
 */
export async function confirmAndProcessMpesaCallback(payload, headers = {}, query = {}) {
  const callback = payload?.Body?.stkCallback;
  if (process.env.NODE_ENV === 'production') {
    const { payment, proof } = query;
    const secret = process.env.API_PROXY_SECRET;
    if (typeof payment !== 'string' || !/^[a-f0-9-]{36}$/i.test(payment) || typeof proof !== 'string' ||
        typeof secret !== 'string' || secret.length < 32 || !/^[a-f0-9]{64}$/.test(proof) ||
        !crypto.timingSafeEqual(Buffer.from(proof), Buffer.from(callbackToken(payment, secret)))) {
      return { verified: false, statusCode: 403, response: { ResultCode: 1, ResultDesc: 'Invalid callback authorization' } };
    }
    const request = await getPaymentRequest(payment);
    if (!request || request.gateway !== 'mpesa' || !callback) {
      return { verified: false, statusCode: 404, response: { ResultCode: 1, ResultDesc: 'Payment callback unavailable' } };
    }
    if (request.provider_acknowledged && !matchedMpesaCallback(request, callback, proof, secret)) {
      return { verified: false, statusCode: 409, response: { ResultCode: 1, ResultDesc: 'Payment references do not match' } };
    }
    if (request.status === 'success') {
      return { verified: false, statusCode: 200, response: { ResultCode: 0, ResultDesc: 'Already processed' } };
    }
    if (callback.ResultCode === 0 || callback.ResultCode === '0') {
      // Keep evidence when the callback arrives before the STK response or
      // before Safaricom's status endpoint reports the transaction.
      await updatePaymentRequest(request.id, { daraja_callback: callback });
    }
    const checked = await queryDarajaStkStatus(request.id);
    return { verified: checked?.status === 'success', statusCode: 200,
      response: { ResultCode: 0, ResultDesc: checked?.status === 'success' ? 'Payment confirmed' : 'Payment evidence received' } };
  }
  if (!callback) return verifyAndProcessMpesaCallback(payload, headers);
  const request = await findRequestByGatewayRef('mpesa', callback.CheckoutRequestID) ||
    await findRequestByGatewayRef('mpesa', callback.MerchantRequestID);
  if (!request) return verifyAndProcessMpesaCallback(payload, headers);

  if (request.status === 'success') {
    return { verified: false, statusCode: 200, response: { ResultCode: 0, ResultDesc: 'Already processed' } };
  }

  if (Number(callback.ResultCode) !== 0) {
    return {verified:false,statusCode:200,response:{ResultCode:0,ResultDesc:'Awaiting provider verification'}};
  }

  const config = await getInternalConfig('mpesa',request.metadata?.business_id);
  if (await hasLiveMpesaCredentials(request.metadata?.business_id)) {
    const checked = await queryDarajaStkStatus(request.id);
    if (!checked || !checked.provider_query_confirmed) {
      console.warn(`[M-Pesa Callback] Success claim for ${request.id} NOT confirmed by Safaricom - ignored`);
      return { verified: false, statusCode: 200, response: { ResultCode: 0, ResultDesc: 'Received, awaiting confirmation' } };
    }
    return verifyAndProcessMpesaCallback(payload, headers);
  }

  if (config && config.is_production) {
    console.error('[M-Pesa Callback] Production mode but no live credentials - cannot confirm; rejected');
    return { verified: false, statusCode: 503, response: { ResultCode: 1, ResultDesc: 'Cannot verify callback' } };
  }

  return verifyAndProcessMpesaCallback(payload, headers); // sandbox/demo only
}

async function reconcileDarajaCallback(request) {
  const callback = request?.daraja_callback;
  if (!request?.provider_query_confirmed || !request.provider_acknowledged ||
      !sameDarajaReferences(request, callback)) return request;
  const items = callback.CallbackMetadata?.Item;
  if (!Array.isArray(items)) return request;
  const values = new Map(items.filter(item => item && typeof item.Name === 'string').map(item => [item.Name, item.Value]));
  const reference = values.get('MpesaReceiptNumber');
  const paid = Number(values.get('Amount'));
  if (typeof reference !== 'string' || !/^[A-Z0-9]{10}$/.test(reference) || paid !== Number(request.amount)) return request;
  return updatePaymentRequest(request.id, {
    status: 'success', receipt_reference: reference, amount_paid: paid,
    result_desc: 'M-Pesa payment confirmed successfully.', raw_callback: { Body: { stkCallback: callback } }
  });
}

/**
  * Actively queries Safaricom Daraja STK Push status via stkpushquery API
  */
export async function queryDarajaStkStatus(paymentRequestId) {
  const request = await getPaymentRequest(paymentRequestId);
  if (!request) return null;
  if (request.status === 'success' || request.status === 'failed' || request.status === 'cancelled') {
    return request;
  }

  if (request.metadata?.callback_proof_required && !request.provider_acknowledged) return request;
  if (request.provider_query_confirmed && request.metadata?.callback_proof_required) return reconcileDarajaCallback(request);

  const config = await getInternalConfig('mpesa',request.metadata?.business_id);
  const hasLiveCredentials = config.consumer_key && config.consumer_secret && !config.consumer_key.includes('mock');
  if (!hasLiveCredentials || !request.checkout_request_id) {
    return request;
  }

  try {
    const accessToken = await darajaToken(config);
    const shortcode = config.shortcode || '174379';
    const passkey = config.passkey;
    if (!passkey) return request;
    const timestamp = formatDarajaTimestamp();
    const password = generateDarajaPassword(shortcode, passkey, timestamp);

    const queryUrl = config.is_production
      ? 'https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query'
      : 'https://sandbox.safaricom.co.ke/mpesa/stkpushquery/v1/query';

    const qRes = await fetch(queryUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: request.checkout_request_id
      })
    });

    const qData = await qRes.json();
    if (!qRes.ok || (qData.CheckoutRequestID && qData.CheckoutRequestID !== request.checkout_request_id) ||
        (qData.MerchantRequestID && qData.MerchantRequestID !== request.merchant_request_id)) return request;
    if (qData.ResultCode === '0' || qData.ResultCode === 0) {
      const confirmed = await updatePaymentRequest(request.id, {
        provider_query_confirmed: true,
        result_desc: 'Provider confirms STK success; awaiting receipt and amount'
      });
      if (request.metadata?.callback_proof_required) return reconcileDarajaCallback(confirmed);
    } else if (['1', '1032', '1037', '2001'].includes(String(qData.ResultCode))) {
      const isCancelled = qData.ResultCode === '1032' || qData.ResultCode === 1032;
      await updatePaymentRequest(request.id, {
        status: isCancelled ? 'cancelled' : 'failed',
        result_desc: qData.ResultDesc || `M-Pesa transaction failed with code ${qData.ResultCode}`
      });
    }
  } catch (err) {
    console.warn('Daraja STK query error:', err.message);
  }

  return await getPaymentRequest(paymentRequestId);
}

