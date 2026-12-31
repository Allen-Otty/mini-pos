import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as fsRead } from 'node:fs';
import { readFile } from 'node:fs/promises';

const adminHtml = await readFile(new URL('../admin/index.html', import.meta.url), 'utf8');
const platformAdmin = await readFile(new URL('../supabase/functions/platform-admin/index.ts', import.meta.url), 'utf8');

test('platform admin authenticates the caller and checks the platform admin allowlist before dispatch', () => {
  const auth = platformAdmin.indexOf('callerClient.auth.getUser()');
  const allowlist = platformAdmin.indexOf('.from("platform_admins")');
  const dispatch = platformAdmin.indexOf('const action =');
  assert.ok(auth >= 0 && allowlist > auth && dispatch > allowlist);
});

test('global search is bounded, sanitized and read-only', () => {
  const start = platformAdmin.indexOf('if (action === "global_search")');
  const end = platformAdmin.indexOf('if (action === "business_360")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /slice\(0, 80\)/);
  assert.match(block, /limit\(10\)/);
  assert.match(block, /replace\(\/\[\^a-zA-Z0-9/);
  assert.doesNotMatch(block, /\.insert\(|\.update\(|\.delete\(/);
});

test('Business 360 uses a validated business UUID and bounded, minimal read queries', () => {
  const start = platformAdmin.indexOf('if (action === "business_360")');
  const end = platformAdmin.indexOf('if (action === "platform_health")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /UUID_RE\.test\(businessId\)/);
  assert.match(block, /limit\(25\)/);
  assert.match(block, /limit\(10\)/);
  assert.doesNotMatch(block, /\.insert\(|\.update\(|\.delete\(/);
});

test('platform health reports measured database probes instead of hard-coded uptime', () => {
  const start = platformAdmin.indexOf('if (action === "platform_health")');
  const end = platformAdmin.indexOf('if (action === "suspend_business")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /performance\.now\(\)/);
  assert.match(block, /record_count/);
  assert.match(block, /status: error \? "degraded" : "operational"/);
});

test('admin console exposes Global Search and Business 360 without changing the login flow', () => {
  assert.match(adminHtml, /id="tab-search"/);
  assert.match(adminHtml, /data-tab="search"/);
  assert.match(adminHtml, /callPlatformFn\('global_search'/);
  assert.match(adminHtml, /callPlatformFn\('business_360'/);
  assert.match(adminHtml, /function platformLogin\(/);
  assert.match(adminHtml, /function init\(/);
});

test('diagnostics no longer claim a fabricated 99 percent operational score', () => {
  assert.doesNotMatch(adminHtml, /if \(overall\) overall\.textContent = '99% Operational'/);
  assert.match(adminHtml, /callPlatformFn\('platform_health'/);
});


test('financial reconciliation is authenticated, bounded and strictly read-only', () => {
  const start = platformAdmin.indexOf('if (action === "financial_reconciliation")');
  const end = platformAdmin.indexOf('if (action === "suspend_business")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /sampleLimit = 500/);
  assert.match(block, /pending_payment_over_15_minutes/);
  assert.match(block, /successful_payment_unlinked/);
  assert.match(block, /linked_sale_amount_mismatch/);
  assert.match(block, /\.from\("payment_ledger"\)/);
  assert.match(block, /\.from\("sales"\)/);
  assert.doesNotMatch(block, /\.insert\(|\.update\(|\.delete\(/);
});

test('Super Admin exposes reconciliation as a read-only payout tool', () => {
  assert.match(adminHtml, /id="financialReconciliationCard"/);
  assert.match(adminHtml, /Financial Reconciliation/);
  assert.match(adminHtml, /callPlatformFn\('financial_reconciliation'/);
  assert.match(adminHtml, /loadFinancialReconciliation\(true\)/);
  assert.match(adminHtml, /if \(tabId === 'payouts'\).*loadFinancialReconciliation/s);
});

test('automatic platform health checks refresh silently and prevent overlapping requests', () => {
  assert.match(adminHtml, /function startDiagnosticsAutoRefresh\(\)/);
  assert.match(adminHtml, /setInterval\(function\(\)[\s\S]*?5 \* 60 \* 1000/);
  assert.match(adminHtml, /if \(diagnosticsInFlight\) return/);
  assert.match(adminHtml, /runDiagnostics\(\{ silent: true \}\)/);
});


test('security scan runs on the authenticated server and only reads bounded event sources', () => {
  const start = platformAdmin.indexOf('if (action === "security_scan")');
  const end = platformAdmin.indexOf('if (action === "customer_success_overview")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  for (const table of ['login_history', 'profiles', 'payment_requests', 'payment_ledger', 'audit_log', 'platform_admins']) {
    assert.ok(block.includes('.from("' + table + '")'), 'missing security source: ' + table);
  }
  assert.match(block, /limit\(1000\)/);
  assert.match(block, /15 \* 60 \* 1000/);
  assert.match(block, /maskIp/);
  assert.match(block, /maskPhone/);
  assert.doesNotMatch(block, /\.insert\(|\.update\(|\.delete\(/);
  assert.doesNotMatch(block, /ip_address:\s*row\.ip_address/);
});

test('browser threat scan uses the protected platform-admin action, not direct table reads', () => {
  const start = adminHtml.indexOf('async function runThreatScan');
  const end = adminHtml.indexOf('function renderThreatFindings', start);
  const block = adminHtml.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /callPlatformFn\('security_scan'/);
  assert.doesNotMatch(block, /sb\.from\(/);
  assert.match(adminHtml, /Security Centre &amp; Threat Monitoring/);
  assert.match(adminHtml, /advisors\/security/);
});

test('customer success overview is read-only, bounded and calculates operational health signals', () => {
  const start = platformAdmin.indexOf('if (action === "customer_success_overview")');
  const end = platformAdmin.indexOf('if (action === "suspend_business")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  for (const table of ['businesses', 'profiles', 'sales', 'business_admin_notes', 'payment_requests', 'subscription_payments']) {
    assert.ok(block.includes('.from("' + table + '")'), 'missing customer-success source: ' + table);
  }
  assert.match(block, /health_score/);
  assert.match(block, /next_action/);
  assert.match(block, /limit\(5000\)/);
  assert.doesNotMatch(block, /\.insert\(|\.update\(|\.delete\(/);
});

test('Customer Success queue exposes safe contact and Business 360 actions', () => {
  assert.match(adminHtml, /data-tab="success"/);
  assert.match(adminHtml, /id="tab-success"/);
  assert.match(adminHtml, /callPlatformFn\('customer_success_overview'/);
  assert.match(adminHtml, /openContactModal/);
  assert.match(adminHtml, /viewBusiness/);
  assert.match(adminHtml, /function exportCustomerSuccessCsv\(\)/);
});

test('security and customer success views load lazily and suppress overlapping scans', () => {
  assert.match(adminHtml, /if \(tabId === 'threats'\).*runThreatScan/s);
  assert.match(adminHtml, /if \(tabId === 'success'\).*loadCustomerSuccessOverview/s);
  assert.match(adminHtml, /if \(threatScanInFlight\) return/);
  assert.match(adminHtml, /if \(customerSuccessLoading\) return/);
});

test('modules overview is read-only, tolerates missing tables and never trusts the client for approval', () => {
  const start = platformAdmin.indexOf('if (action === "modules_overview")');
  const end = platformAdmin.indexOf('if (action === "marketplace_set_approval")');
  const block = platformAdmin.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /error \? null/);
  assert.doesNotMatch(block, /\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
});

test('marketplace approval validates input and writes an audit entry', () => {
  const start = platformAdmin.indexOf('if (action === "marketplace_set_approval")');
  const block = platformAdmin.slice(start, platformAdmin.indexOf('return fail("Unknown action"'));
  assert.match(block, /UUID_RE\.test\(business_id\)/);
  assert.match(block, /typeof approved\s*!==\s*"boolean"/);
  assert.match(block, /callerClient\.rpc\("marketplace_admin_review"/);
  const migration = fsRead(new URL('../supabase/marketplace-admin-operations.sql', import.meta.url),'utf8');
  assert.match(migration, /marketplace\.approve/);
  assert.match(migration, /insert into public\.audit_log/);
  assert.match(migration, /merchant_authorizations/);
  assert.match(migration, /catalogue_fingerprint/);
  assert.match(migration, /revoke insert,update on public\.marketplace_moderation from authenticated/);
});

test('admin console exposes Dogo Market and Platform Modules tabs wired to the edge function', () => {
  assert.match(adminHtml, /id="tab-market"/);
  assert.match(adminHtml, /id="tab-modules"/);
  assert.match(adminHtml, /callPlatformFn\('modules_overview'/);
  assert.ok(adminHtml.includes("sb.rpc('market_action'"));
  assert.ok(adminHtml.includes("sb.rpc('market_queue'"));
  assert.match(adminHtml, /tabId === 'market' \|\| tabId === 'modules'/);
});
