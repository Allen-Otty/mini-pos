import { darajaToken, publicMpesaSettings, saveMpesaSettings } from './mpesa-settings.js';
import { tenantConfig } from './tenant-config.js';
import {ledgerRequest,fingerprint} from './ledger-claims.js';
import {captureQuote} from './payment-quote.js';
import {quotePayment} from './payment-quote.js';
import {listTenantSettings,saveTenantSettings,paystackLiveCredential} from './tenant-settings.js';
import {claim,complete,validKey} from './ledger-claims.js';
import { minorUnits, assertLink } from './financial-integrity.js';
import express from 'express';
import { initiateMpesaStkPush, verifyAndProcessMpesaCallback, confirmAndProcessMpesaCallback, formatDarajaTimestamp, queryDarajaStkStatus } from './mpesa.js';
import { initiateKcbPayment, verifyAndProcessKcbCallback, generateKcbSignature } from './kcb.js';
import { initiatePaystackPayment, verifyAndProcessPaystackCallback, verifyPaystackPayment } from './paystack.js';
import { initiateAirtelPayment, verifyAndProcessAirtelCallback } from './airtel.js';
import {
  getPaymentRequest,
  updatePaymentRequest,
  getAllGatewayStatuses,
  getGatewayConfig,
  updateGatewayConfig,
  listRecentRequests,
  listAllRequests,
  getTransactionStats,
  linkPaymentToSale,
  findRequestByAnyRef,
  getInternalConfig
} from './store.js';
import crypto from 'crypto';
import { rateLimit as scopedRateLimit, clientIp } from './rate-limit.js';
import { requireBusinessAdmin, requireSession } from './auth.js';

export const paymentRouter = express.Router();
const isUuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const safe=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);

// Minimal in-memory sliding-window rate limiter — no extra dependency needed for a
// single-process dev/local server. Not a substitute for rate limiting at a real
// production edge/CDN if this server is ever deployed publicly, but stops naive
// brute-force/spam against payment initiation and webhook endpoints.
paymentRouter.use(scopedRateLimit({scope:'global',max:600,windowMs:60000}));

/**
 * GET /api/payments/gateways
 * Returns all supported payment gateways and their configuration status
 */
paymentRouter.get('/gateways', requireSession, safe(async (req, res) => {
  const statuses = process.env.NODE_ENV==='production' ? await listTenantSettings(req.admin.business_id) : getAllGatewayStatuses();
  res.json({ success: true, gateways: statuses });
}));

/**
 * GET /api/payments/config/:gateway?
 */
paymentRouter.get('/config', requireSession, safe(async (req, res) => {
  const statuses = process.env.NODE_ENV==='production' ? await listTenantSettings(req.admin.business_id) : getAllGatewayStatuses();
  res.json({ success: true, configs: statuses });
}));

paymentRouter.get('/config/mpesa', requireBusinessAdmin, safe(async (req, res) => {
  const configuration = await tenantConfig('mpesa', req.admin.business_id).catch(error => {
    if (['Merchant gateway disabled', 'Merchant credentials unavailable'].includes(error.message)) return null;
    throw error;
  });
  res.json({ success: true, data: configuration ? publicMpesaSettings(configuration) : null });
}));

paymentRouter.post('/config/mpesa', requireBusinessAdmin, safe(async (req, res) => {
  try {
    if (req.body.action === 'test') {
      await darajaToken(await tenantConfig('mpesa', req.admin.business_id));
      return res.json({ success: true, message: 'Safaricom accepted the configured credentials.' });
    }
    if (!['save', 'remove'].includes(req.body.action)) return res.status(400).json({ success: false, error: 'Invalid settings action' });
    const data = await saveMpesaSettings(req.admin.business_id, req.body);
    res.json({ success: true, data });
  } catch (error) {
    const messages = ['Invalid M-Pesa settings', 'Safaricom rejected these credentials', 'Merchant gateway disabled', 'Merchant credentials unavailable'];
    res.status(messages.includes(error.message) ? 400 : 503).json({
      success: false, error: messages.includes(error.message) ? error.message : 'M-Pesa settings are temporarily unavailable'
    });
  }
}));

/**
 * POST /api/payments/config/:gateway
 * Saves settings for a specific gateway
 */
paymentRouter.post('/config/:gateway', requireBusinessAdmin, safe(async (req, res) => {
  const { gateway } = req.params;
  if (!['mpesa', 'kcb', 'paystack', 'airtel'].includes(gateway)) {
    return res.status(400).json({ success: false, error: `Unsupported gateway: ${gateway}` });
  }

  let updated;
  try { updated = process.env.NODE_ENV==='production' ? await saveTenantSettings(req.admin.business_id,gateway,req.body) : updateGatewayConfig(gateway, req.body); }
  catch(error) {
    if(['Invalid gateway settings','Gateway is not ready for live payments'].includes(error.message))return res.status(400).json({success:false,error:error.message});
    throw error;
  }
  res.json({ success: true, gateway: updated, message: `${gateway.toUpperCase()} settings updated successfully.` });
}));

/**
 * POST /api/payments/initiate
 * Unified endpoint to initiate payment on any supported gateway
 */
// Tenant isolation: a payment belongs to the business that created it.
function ownsPayment(req, request) {
  return !!(request && req.admin && request.metadata && request.metadata.business_id === req.admin.business_id);
}

// STK-push abuse prevention: each business may start at most 10 payment
// prompts per minute — enough for any real till, painful for harassment.
// (The blanket per-IP limiter above stays as the outer layer.)
const initiateLimiter = scopedRateLimit({
  scope:'initiate', max: 10,
  windowMs: 60 * 1000,
  keyFn: (req) => (req.admin && req.admin.business_id) || clientIp(req),
  message: 'Too many payment requests. Wait a moment before retrying.'
});
const statusLimiter = scopedRateLimit({
  scope:'status', max: 120,
  windowMs: 60 * 1000,
  keyFn: (req) => (req.admin && req.admin.business_id) || clientIp(req)
});
const callbackLimiter = scopedRateLimit({
  scope:'callback', max: 300,
  windowMs: 60 * 1000,
  message: 'Webhook rate limit exceeded'
});

paymentRouter.post('/initiate', requireSession, initiateLimiter, safe(async (req, res) => {
  try {
    const { gateway, phone, account, email, amount, customerId, cart, shiftId, tableId } = req.body;
    // business_id is stamped from the verified login and overrides anything the client sent.
    const metadata = { business_id: req.admin.business_id, initiated_by: req.admin.id, shift_id: shiftId, table_id: tableId };

    const durable = process.env.NODE_ENV === 'production';
    const key = req.get('idempotency-key');
    const business = req.admin.business_id;
    if (durable && !validKey(key)) return res.status(400).json({ success: false, error: 'Idempotency-Key required' });
    const hash = fingerprint({ cashier: req.admin.id, request: req.body });
    const existingResponse = reservation => {
      if (reservation.state === 'complete') return res.status(reservation.response.attempt_rejected ? 400 : 200).json(reservation.response);
      return res.status(409).json({ success: false, error: 'Payment already initiated or key conflict; reconcile before retrying' });
    };
    const rejectBeforeProvider = async error => {
      const result = { success: false, attempt_rejected: true, error };
      if (durable) {
        const reservation = await ledgerRequest('rpc/claim_payment_initiation', {
          method: 'POST', body: JSON.stringify({ p_business: business, p_key: key, p_hash: hash })
        });
        if (reservation.state !== 'new') return existingResponse(reservation);
        await complete(business, key, result);
      }
      return res.status(400).json(result);
    };

    if (typeof gateway !== 'string' || !['mpesa', 'kcb', 'paystack', 'airtel'].includes(gateway.toLowerCase())) {
      return await rejectBeforeProvider('Select a supported payment gateway.');
    }
    try { minorUnits(amount); } catch { return await rejectBeforeProvider('Valid payment amount is required.'); }
    if (gateway.toLowerCase() === 'mpesa' && !Number.isSafeInteger(Number(amount))) {
      return await rejectBeforeProvider('M-Pesa requires whole shillings.');
    }
    if (durable) {
      if (['kcb','airtel'].includes(gateway.toLowerCase())) return await rejectBeforeProvider('This provider is not available for live payments.');
      if (gateway.toLowerCase()==='paystack') {
        if(!paystackLiveCredential(business))return await rejectBeforeProvider('Live Paystack credentials are not configured for this merchant.');
        try { await tenantConfig('paystack',business); }
        catch(error){if(['Merchant gateway disabled','Merchant credentials unavailable'].includes(error.message))return await rejectBeforeProvider('Paystack is not enabled for this merchant.');throw error;}
      }
      const shiftFilters = new URLSearchParams({ select: 'id', id: 'eq.' + shiftId,
        business_id: 'eq.' + business, user_id: 'eq.' + req.admin.id, status: 'eq.OPEN' });
      if (!isUuid(shiftId) || !(await ledgerRequest('shift_sessions?' + shiftFilters)).length) {
        return await rejectBeforeProvider('An open cashier shift is required.');
      }
      if (customerId != null) {
        const filters = new URLSearchParams({ select: 'id', id: 'eq.' + customerId, business_id: 'eq.' + business });
        if (!isUuid(customerId) || !(await ledgerRequest('customers?' + filters)).length) {
          return await rejectBeforeProvider('Customer does not belong to this business.');
        }
      }
      if (gateway.toLowerCase() === 'mpesa') {
        let config;
        try { config = await tenantConfig('mpesa', business); }
        catch (error) {
          if (!['Merchant gateway disabled', 'Merchant credentials unavailable'].includes(error.message)) throw error;
        }
        if (!config?.is_production) return await rejectBeforeProvider('Configure live M-Pesa credentials before taking payment.');
        if (!/^(?:\+?254|0)?[71]\d{8}$/.test(phone || '')) return await rejectBeforeProvider('Invalid Safaricom number.');
      }
      let reservation;
      try {
        reservation = await ledgerRequest('rpc/claim_quoted_payment', {
          method: 'POST', body: JSON.stringify({ p_business: business, p_key: key, p_hash: hash, p_items: cart, p_amount: amount })
        });
      } catch (error) {
        if (['P0001', '22P02', '22023', '22003'].includes(error.code)) {
          return await rejectBeforeProvider('The cart could not be priced. Refresh the catalogue and check the amount.');
        }
        return res.status(503).json({ success: false, error: 'Financial storage unavailable' });
      }
      if (reservation.state !== 'new') return existingResponse(reservation);
    }
    if(durable) metadata.idempotency_key=key;
    let result;
    switch (gateway.toLowerCase()) {
      case 'mpesa':
        result = await initiateMpesaStkPush({ phone, amount, customerId, cart, metadata });
        break;

      case 'kcb':
        result = await initiateKcbPayment({ phone, account, amount, customerId, cart, metadata });
        break;

      case 'paystack':
        result = await initiatePaystackPayment({ email, phone, amount, customerId, cart, metadata });
        break;

      case 'airtel':
        result = await initiateAirtelPayment({ phone, amount, customerId, cart, metadata });
        break;

      default:
        return res.status(400).json({ success: false, error: `Gateway '${gateway}' is not supported.` });
    }

    const response={success:true,...result};
    if(durable) await complete(req.admin.business_id,key,response);
    res.json(response);
  } catch (err) {
    console.error('[Payment Initiate Error]', err);
    res.status(400).json({ success: false, error: err.message || 'Payment initiation failed' });
  }
}));

/**
 * GET /api/payments/status/:id
 * Polling endpoint used by the POS checkout UI
 */
paymentRouter.post('/finalize/:id',requireSession,safe(async(req,res)=>{
 if(process.env.NODE_ENV!=='production')return res.status(503).json({success:false,error:'Durable checkout required'});
 const p=await getPaymentRequest(req.params.id);
 if(!ownsPayment(req,p))return res.status(404).json({success:false,error:'Payment not found'});
 if(p.metadata.initiated_by!==req.admin.id)return res.status(403).json({success:false,error:'Payment belongs to another cashier'});
 const shiftId=p.metadata.shift_id || req.body.shiftId;
 if(!isUuid(shiftId) || shiftId!==req.body.shiftId)return res.status(409).json({success:false,error:'Payment shift does not match'});
 try{
 const id=await ledgerRequest('rpc/record_confirmed_payment_sale',{method:'POST',body:JSON.stringify({p_business:req.admin.business_id,p_payment:p.id,p_cashier:req.admin.id,p_receipt:'PAY-'+p.id,p_customer:p.customer_id||null,p_shift:shiftId})});
 res.json({success:true,id});
 }catch{res.status(409).json({success:false,error:'Payment cannot be finalized; retry recording or contact administrator'});}
}));
paymentRouter.get('/status/:id', requireSession, statusLimiter, safe(async (req, res) => {
  const { id } = req.params;
  let request = await getPaymentRequest(id);

  if (!request || !ownsPayment(req, request) || (req.admin.role !== 'admin' && request.metadata.initiated_by !== req.admin.id)) {
    return res.status(404).json({ success: false, error: 'Payment request not found or expired.' });
  }

  // Actively query Safaricom Daraja STK status if still pending
  if (request.gateway === 'mpesa' && request.status === 'pending' && request.checkout_request_id) {
    try {
      request = (await queryDarajaStkStatus(id)) || request;
    } catch (e) {}
  }

  // Actively confirm with Paystack if still pending (the webhook alone is not trusted)
  if (request.gateway === 'paystack' && request.status === 'pending' && request.checkout_request_id) {
    try {
      request = (await verifyPaystackPayment(id)) || request;
    } catch (e) {}
  }

  res.json({
    success: true,
    data: {
      id: request.id,
      gateway: request.gateway,
      status: request.status,
      amount: request.amount,
      currency: request.currency,
      phone: request.phone,
      checkout_request_id: request.checkout_request_id,
      receipt_reference: request.receipt_reference,
      result_desc: request.result_desc,
      created_at: request.created_at,
      updated_at: request.updated_at,
      shift_id: request.metadata.shift_id || null
    }
  });
}));

/**
 * GET /api/payments/recent
 * Returns recent transactions for platform dashboard & audit
 */
paymentRouter.get('/recent', requireBusinessAdmin, safe(async (req, res) => {
  const limit = Math.min(50, Number(req.query.limit) || 20);
  res.json({ success: true, transactions: await listRecentRequests(limit, req.admin.business_id) });
}));

/**
 * GET /api/payments/transactions
 * Comprehensive ledger endpoint for Gateway Transactions table view with search, filter, date range, and stats
 */
paymentRouter.get('/transactions', requireBusinessAdmin, safe(async (req, res) => {
  const { gateway = 'all', status = 'all', search = '', startDate = '', endDate = '', limit = 100 } = req.query;
  const transactions = await listAllRequests({
    gateway,
    status,
    search,
    startDate,
    endDate,
    limit: Math.min(200, Number(limit) || 100),
    businessId: req.admin.business_id
  });
  const stats = getTransactionStats(transactions);

  res.json({
    success: true,
    transactions,
    stats,
    total: transactions.length
  });
}));

/**
 * GET /api/payments/transaction/:ref
 * Looks up a transaction by external reference, checkout ID, or internal receipt number
 */
paymentRouter.get('/transaction/:ref', requireBusinessAdmin, safe(async (req, res) => {
  const { ref } = req.params;
  const transaction = await findRequestByAnyRef(ref);

  if (!transaction || !ownsPayment(req, transaction)) {
    return res.status(404).json({ success: false, error: 'Transaction not found for reference: ' + ref });
  }

  res.json({ success: true, transaction });
}));

/**
 * POST /api/payments/link-sale
 * Links an external payment request to an internal sale receipt number
 */
paymentRouter.post('/link-sale', requireSession, safe(async (req, res) => {
  const { payment_request_id, receipt_no, sale_id } = req.body;
  if (!payment_request_id || !receipt_no || !sale_id) {
    return res.status(400).json({ success: false, error: 'payment_request_id and receipt_no are required' });
  }

  if (!ownsPayment(req, await getPaymentRequest(payment_request_id))) {
    return res.status(404).json({ success: false, error: 'Payment request not found: ' + payment_request_id });
  }

  try {
    const token=req.get('authorization');
    const url=new URL('/rest/v1/sales',process.env.SUPABASE_URL);
    url.searchParams.set('id','eq.'+sale_id);url.searchParams.set('business_id','eq.'+req.admin.business_id);
    url.searchParams.set('select','id,business_id,total,receipt_no');
    const response=await fetch(url,{headers:{authorization:token,apikey:process.env.SUPABASE_ANON_KEY},signal:AbortSignal.timeout(5000)});
    if(!response.ok) throw Error('Sale unavailable');
    const [sale]=await response.json();
    assertLink(await getPaymentRequest(payment_request_id),sale,req.admin.business_id);
    if(sale.receipt_no!==receipt_no) throw Error('Receipt mismatch');
  } catch {return res.status(409).json({success:false,error:'Payment and sale could not be reconciled'});}
  const linked = await linkPaymentToSale(payment_request_id, receipt_no, sale_id);
  if (!linked) {
    return res.status(404).json({ success: false, error: 'Payment request not found: ' + payment_request_id });
  }

  res.json({ success: true, transaction: linked, message: `Linked ${linked.receipt_reference || linked.checkout_request_id} to ${receipt_no}` });
}));

/**
 * POST /api/payments/callbacks/mpesa
 * Safaricom Daraja Webhook
 */
paymentRouter.post('/callbacks/mpesa', callbackLimiter, safe(async (req, res) => {
  console.log('[M-Pesa Webhook Received]');
  try {
    // Safaricom does not sign callbacks, so a success claim is confirmed with Safaricom's
    // own STK status query before any payment is marked paid.
    const outcome = await confirmAndProcessMpesaCallback(req.body, req.headers, req.query);
    res.status(outcome.statusCode).json(outcome.response);
  } catch (err) {
    console.error('[M-Pesa Callback Error]', err);
    res.status(500).json({ ResultCode: 1, ResultDesc: 'Callback processing error' });
  }
}));

/**
 * POST /api/payments/callbacks/kcb
 * KCB Buni Webhook
 */
paymentRouter.post('/callbacks/kcb', callbackLimiter, safe(async (req, res) => {
  console.log('[KCB Webhook Received]');
  const outcome = await verifyAndProcessKcbCallback(req.body, req.rawBody, req.headers);
  res.status(outcome.statusCode).json(outcome.response);
}));

/**
 * POST /api/payments/callbacks/paystack
 * Paystack Webhook
 */
paymentRouter.post('/callbacks/paystack', callbackLimiter, safe(async (req, res) => {
  console.log('[Paystack Webhook Received]');
  const outcome = await verifyAndProcessPaystackCallback(req.body, req.rawBody, req.headers);
  res.status(outcome.statusCode).json(outcome.response);
}));

/**
 * POST /api/payments/callbacks/airtel
 * Airtel Money Webhook
 */
paymentRouter.post('/callbacks/airtel', callbackLimiter, safe(async (req, res) => {
  console.log('[Airtel Webhook Received]');
  const outcome = await verifyAndProcessAirtelCallback(req.body, req.headers);
  res.status(outcome.statusCode).json(outcome.response);
}));

/**
 * POST /api/payments/simulate/:id
 * Dedicated sandbox simulation endpoint that runs through the exact callback verification engine!
 */
paymentRouter.post('/simulate/:id', requireBusinessAdmin, safe(async (req, res) => {
  // The simulator fabricates provider-signed callbacks. In production it is a payment
  // forgery tool, so it only exists when the process is not running in production mode.
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ success: false, error: 'Not available in production.' });
  }
  const { id } = req.params;
  const { action = 'approve', receipt } = req.body;
  const request = await getPaymentRequest(id);

  if (!request || !ownsPayment(req, request)) {
    return res.status(404).json({ success: false, error: 'Payment request not found.' });
  }

  if (request.status !== 'pending') {
    return res.status(400).json({ success: false, error: `Request is already in state: ${request.status}` });
  }

  const gateway = request.gateway;
  const gwConfig = await getInternalConfig(gateway) || {};

  // SECURITY: never allow a simulated "successful payment" to be injected against a
  // gateway that is configured for real production money — sandbox/test mode only,
  // even for a verified Admin.
  if (gwConfig.is_production) {
    return res.status(403).json({
      success: false,
      error: `${gateway.toUpperCase()} is in production mode — simulated callbacks are disabled. Switch to sandbox to test.`
    });
  }
  let simulatedOutcome;

  if (gateway === 'mpesa') {
    const isSuccess = action === 'approve';
    const fakeReceipt = receipt || `QHD${Math.floor(1000000 + Math.random() * 9000000)}XA`;
    const payload = {
      Body: {
        stkCallback: {
          MerchantRequestID: request.merchant_request_id,
          CheckoutRequestID: request.checkout_request_id,
          ResultCode: isSuccess ? 0 : (action === 'cancel' ? 1032 : 1037),
          ResultDesc: isSuccess ? 'The service request is processed successfully.' : 'Request cancelled or timed out by customer.',
          CallbackMetadata: isSuccess ? {
            Item: [
              { Name: 'Amount', Value: request.amount },
              { Name: 'MpesaReceiptNumber', Value: fakeReceipt },
              { Name: 'TransactionDate', Value: formatDarajaTimestamp() },
              { Name: 'PhoneNumber', Value: request.phone || '254712345678' }
            ]
          } : null
        }
      }
    };
    simulatedOutcome = await verifyAndProcessMpesaCallback(payload, {});
  } else if (gateway === 'kcb') {
    const isSuccess = action === 'approve';
    const fakeReceipt = receipt || `KCB-${Math.floor(100000 + Math.random() * 900000)}`;
    const payload = {
      transactionReference: request.checkout_request_id,
      merchantCode: 'KCB-DEMO-001',
      status: isSuccess ? 'SUCCESS' : 'FAILED',
      amount: request.amount,
      currency: 'KES',
      kcbReference: fakeReceipt,
      channel: 'VOOMA',
      customerMsisdn: request.phone || '254712345678',
      timestamp: new Date().toISOString()
    };

    const kcbConfig = await getInternalConfig('kcb');
    const rawBuf = Buffer.from(JSON.stringify(payload));
    const toSign = `${payload.timestamp}.${rawBuf.toString('utf8')}`;
    const sig = generateKcbSignature(toSign, kcbConfig.shared_secret);

    simulatedOutcome = await verifyAndProcessKcbCallback(payload, rawBuf, {
      'x-kcb-signature': sig,
      'x-timestamp': payload.timestamp
    });
  } else if (gateway === 'paystack') {
    const isSuccess = action === 'approve';
    const fakeReceipt = receipt || `PSTK_${Date.now().toString(36).toUpperCase()}`;
    const payload = {
      event: isSuccess ? 'charge.success' : 'charge.failed',
      data: {
        id: Math.floor(100000 + Math.random() * 900000),
        reference: request.checkout_request_id,
        amount: request.amount * 100, // in subunits
        currency: 'KES',
        channel: 'mobile_money',
        status: isSuccess ? 'success' : 'failed',
        customer: { email: request.metadata?.email || 'customer@dogopos.app' }
      }
    };

    const pstkConfig = await getInternalConfig('paystack');
    const rawBuf = Buffer.from(JSON.stringify(payload));
    const sig = crypto.createHmac('sha512', pstkConfig.secret_key).update(rawBuf).digest('hex');

    simulatedOutcome = await verifyAndProcessPaystackCallback(payload, rawBuf, {
      'x-paystack-signature': sig
    });
  } else if (gateway === 'airtel') {
    const isSuccess = action === 'approve';
    const fakeReceipt = receipt || `AIR${Date.now().toString(36).toUpperCase()}`;
    const payload = {
      transaction: {
        reference_id: request.checkout_request_id,
        status: isSuccess ? 'TS' : 'TF',
        amount: request.amount,
        currency: 'KES',
        airtel_money_id: fakeReceipt,
        message: isSuccess ? 'Transaction Success' : 'Customer cancelled PIN prompt'
      }
    };
    simulatedOutcome = await verifyAndProcessAirtelCallback(payload, {});
  }

  const updatedReq = await getPaymentRequest(id);
  res.json({
    success: true,
    simulatedOutcome,
    data: updatedReq
  });
}));

paymentRouter.get('/recover/:key',requireSession,statusLimiter,safe(async(req,res)=>{
 if(process.env.NODE_ENV!=='production'||!validKey(req.params.key))return res.status(400).json({success:false,error:'Invalid recovery request'});
 const data=await ledgerRequest('rpc/recover_payment_attempt',{method:'POST',body:JSON.stringify({p_business:req.admin.business_id,p_key:req.params.key})});
 const payment=data && await getPaymentRequest(data.id);
 if(!payment || !ownsPayment(req,payment) || payment.metadata.initiated_by!==req.admin.id)
   return res.status(404).json({success:false,error:'No payment record found for this cashier'});
 res.json({success:true,data:{...data,authorization_url:payment.authorization_url||null}});
}));
