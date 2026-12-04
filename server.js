import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { mountPublicRoutes } from './public-routes.js';
import { connectionRoutes } from './payments/connection.js';

// Safely load environment variables from .env or config/secrets/.env
function loadLocalEnv() {
  const possiblePaths = [
    path.join(process.cwd(), '.env'),
    path.join(process.cwd(), 'config', 'secrets', '.env'),
    path.join(process.cwd(), 'config', '.env')
  ];

  for (const envPath of possiblePaths) {
    if (fs.existsSync(envPath)) {
      try {
        const raw = fs.readFileSync(envPath, 'utf8');
        const lines = raw.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eq = trimmed.indexOf('=');
          if (eq > 0) {
            const key = trimmed.slice(0, eq).trim();
            const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
            if (!process.env[key]) process.env[key] = val;
          }
        }
        break;
      } catch (e) {}
    }
  }
}
loadLocalEnv();
// Load environment-dependent modules only after local configuration is loaded.
const { paymentRouter } = await import('./payments/index.js');
const { requireSession, requireEntitlement } = await import('./payments/auth.js');
const { scanInvoiceHandler } = await import('./scan-invoice.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

connectionRoutes(app);

// Invoice photo reading (AI). Registered before the global JSON parser because photos exceed its default size limit.
app.post('/api/scan-invoice', express.json({ limit: '12mb' }), requireSession, requireEntitlement('scanInvoice'), scanInvoiceHandler);

// Body parsing with rawBody retention for webhook cryptographic signatures (HMAC verification)
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true }));

app.disable('x-powered-by');
app.get('/healthz', (req, res) => res.json({ status: 'ok' }));
app.use('/api/payments', paymentRouter);
app.use('/api', (req, res) => res.status(404).json({ success: false, error: 'API route not found' }));

// Docker runs the payment/AI API only; normal local development serves the public UI.
if (process.env.DOGO_API_ONLY !== '1') mountPublicRoutes(app, __dirname);
else {
  app.get('/payment-complete.html', (req, res) => res.sendFile(path.join(__dirname, 'payment-complete.html')));
  app.get('/assets/js/connection.js', (req, res) => res.sendFile(path.join(__dirname, 'assets/js/connection.js')));
}
app.use((req, res) => res.status(404).type('text').send('Not found'));

function startupCheck() {
  const has = (k) => Boolean(process.env[k] && process.env[k].trim());
  const mask = (k) => has(k) ? 'set' : 'MISSING';
  const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'];
  const gateway = {
    'M-Pesa Daraja': ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_PASSKEY', 'MPESA_SHORTCODE'],
    'Paystack': ['PAYSTACK_SECRET_KEY'],
    'KCB Buni': ['KCB_SHARED_SECRET'],
    'Airtel Money': ['AIRTEL_CLIENT_ID', 'AIRTEL_CLIENT_SECRET']
  };

  console.log('\n================ Dogo POS startup check ================');
  let missingRequired = [];
  for (const k of required) if (!has(k)) missingRequired.push(k);
  console.log(`Auth (Supabase):  ${missingRequired.length === 0 ? 'OK' : 'BROKEN — ' + missingRequired.join(', ') + ' missing; authenticated endpoints will 503'}`);

  const mpesaProd = process.env.MPESA_ENVIRONMENT === 'production';
  for (const [name, keys] of Object.entries(gateway)) {
    const missing = keys.filter(k => !has(k));
    const prodEnv = process.env[keys[0].replace(/_CONSUMER_KEY$/, '_ENVIRONMENT')] === 'production' ||
                    process.env.MPESA_ENVIRONMENT === 'production';
    if (missing.length === 0) {
      console.log(`${name.padEnd(16)} ${prodEnv ? 'PRODUCTION' : 'sandbox'} — ready`);
    } else {
      console.log(`${name.padEnd(16)} ${prodEnv ? '!! PRODUCTION BUT INCOMPLETE — missing: ' + missing.join(', ') : 'sandbox only (missing: ' + missing.join(', ') + ')'}`);
    }
  }

  if (!process.env.APP_URL) {
    console.log('APP_URL:          MISSING — Paystack callback + Daraja registration need your public HTTPS URL');
  }
  if (process.env.NODE_ENV === 'production' && mpesaProd && !has('MPESA_CONSUMER_KEY')) {
    console.log('\n*** PRODUCTION MODE BUT M-PESA CREDENTIALS MISSING — live payments WILL FAIL. ***');
  }
  console.log('=========================================================\n');
}

app.listen(PORT, HOST, () => {
  console.log(`Dogo POS server running at http://${HOST}:${PORT}`);
  startupCheck();
});

