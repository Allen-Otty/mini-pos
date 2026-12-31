import { CSP } from './security-headers.js';
import { requireEdge } from './edge-auth.js';
import { validateProduction } from './production-config.js';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { paymentRouter } from './payments/index.js';
import { marketplaceRouter } from './payments/marketplace-router.js';
import { b2bRouter } from './payments/b2b-router.js';
import { requireSession } from './payments/auth.js';
import { scanInvoiceHandler } from './scan-invoice.js';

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
if (process.env.NODE_ENV !== 'production') loadLocalEnv();
validateProduction(process.env);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const publicDir = path.join(__dirname, 'dist');
if (!fs.existsSync(path.join(publicDir, 'index.html'))) throw new Error('Run npm run build before starting DogoPOS');
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.set({'Content-Security-Policy':CSP,'X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'strict-origin-when-cross-origin'});
  next();
});
app.use('/api', (req,res,next)=>{res.set('Cache-Control','no-store');requireEdge(req,res,next);});
app.get('/healthz', (_req,res)=>res.json({status:'ok'}));
// Same-origin Worker checks reach this alias through the authenticated edge proxy.
app.get('/api/healthz', (_req,res)=>res.json({status:'ok'}));
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

// Invoice photo reading (AI). Registered before the global JSON parser because photos exceed its default size limit.
app.post('/api/scan-invoice', requireSession, express.json({ limit: '12mb' }), scanInvoiceHandler);

// Body parsing with rawBody retention for webhook cryptographic signatures (HMAC verification)
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true }));

// Serve static assets from the root directory (disabling default index.html auto-serving for root)
app.use(express.static(publicDir, { index: false, dotfiles: 'deny' }));

// Payment modules API endpoints
app.use('/api/payments', paymentRouter);
app.use('/api/marketplace', marketplaceRouter);
app.use('/api/b2b', b2bRouter);
app.use('/api', (_req,res)=>res.status(404).json({error:'Not found'}));
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);res.status(err.status===413?413:err.status===400?400:500).json({error:'Request failed'});});

// Path form of the shared storefront (dedicated subdomains are routed by the Worker).
app.get('/s/:slug', (req, res) => {
  res.sendFile(path.join(publicDir, 'store.html'));
});

// Route for the platform admin console
app.get('/admin', (req, res) => {
  res.sendFile(path.join(publicDir, 'admin', 'index.html'));
});

// Explicit route for legacy full app if requested
app.get('/legacy', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Public, crawlable home. Merchant deep links retain their existing auth gates.
app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const publicGuides = {
  '/pos-system-kenya/': 'pos-system-kenya/index.html',
  '/inventory-management-kenya/': 'inventory-management-kenya/index.html',
  '/restaurant-pos-kenya/': 'restaurant-pos-kenya/index.html',
  '/pos-system-kenya/locations/': 'pos-system-kenya/locations/index.html'
};
app.use((req,res,next)=>{
  if(!req.path.endsWith('/')&&Object.hasOwn(publicGuides,req.path+'/'))return res.redirect(301,req.path+'/');
  if(Object.hasOwn(publicGuides,req.path))return res.sendFile(path.join(publicDir,publicGuides[req.path]));
  next();
});

// Application fallback for other web routes: serve existing static files or dashboard.html
app.get('*', (req, res) => {
  res.status(404).json({error:'Not found'});
});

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

