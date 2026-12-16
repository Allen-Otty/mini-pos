import test from 'node:test';
import assert from 'node:assert/strict';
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
