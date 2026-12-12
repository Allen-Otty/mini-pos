import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBusinessAccount, parseOnboarding } from '../supabase/functions/create-business/onboarding.mjs';

const account = { business_name: ' Shop ', full_name: ' Jane Doe ', email: ' JANE@example.com ',
  phone: '0712 345 678', password: 'Example123', plan: 'Premium' };

test('onboarding requires all four contacts and normalizes the WhatsApp number', () => {
  const fields = parseOnboarding(account);
  assert.deepEqual(fields, { name: 'Shop', fullName: 'Jane Doe', businessType: 'Retail',
    email: 'jane@example.com', phone: '254712345678', password: 'Example123' });
  for (const key of ['business_name', 'full_name', 'email', 'phone']) {
    assert.throws(() => parseOnboarding({ ...account, [key]: '' }));
  }
  assert.throws(() => parseOnboarding({ ...account, password: 'weakpassword' }));
});

test('the owner is immediately confirmed and all contact details are committed before success', async () => {
  const rows = {};
  const admin = {
    auth: { admin: { createUser: async options => {
      assert.deepEqual(options, { email: 'jane@example.com', password: 'Example123', email_confirm: true });
      return { data: { user: { id: 'cashier' } } };
    } } },
    from(name) { return { insert(row) {
      rows[name] = row;
      return name === 'profiles' ? Promise.resolve({}) : { select: () => ({ single: async () => ({ data: { id: 'tenant' } }) }) };
    } }; }
  };
  assert.deepEqual(await createBusinessAccount(admin, parseOnboarding(account)), { status: 201, success: true, business_id: 'tenant' });
  assert.deepEqual(rows.businesses, { name: 'Shop', business_type: 'Retail', owner_id: 'cashier',
    owner_email: 'jane@example.com', owner_phone: '254712345678' });
  assert.deepEqual(rows.profiles, { id: 'cashier', business_id: 'tenant', full_name: 'Jane Doe', role: 'admin', active: true });
});

test('the signup page signs in and opens the dashboard without a verification or payment detour', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const signup = page.split('async function handleSignup() {')[1].split('// Shared by handleLogin')[0];
  assert.match(signup, /await performLogin\(email, password\)/);
  assert.match(signup, /await afterLogin\(\)/);
  assert.doesNotMatch(signup, /verify|pending_plan|sendPayment/);
  assert.match(page, /location\.replace\('dashboard\.html'\)/);
});

test('a profile write failure cleans up only the new owner and never reports success', async t => {
  t.mock.method(console, 'error', () => {});
  const calls = [];
  const admin = {
    auth: { admin: {
      createUser: async () => ({ data: { user: { id: 'new-owner' } } }),
      deleteUser: async id => { calls.push(['delete-auth-user', id]); return {}; }
    } },
    from(table) {
      if (table === 'businesses') return {
        insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'new-business' } }) }) }),
        delete: () => ({ eq: async (key, id) => { calls.push(['delete-business', key, id]); return {}; } })
      };
      assert.equal(table, 'profiles');
      return {
        insert: async () => ({ error: { code: '23514' } }),
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) })
      };
    }
  };
  const result = await createBusinessAccount(admin, parseOnboarding(account));
  assert.equal(result.status, 503);
  assert.equal(result.success, undefined);
  assert.deepEqual(calls, [['delete-business', 'owner_id', 'new-owner'], ['delete-auth-user', 'new-owner']]);
});

test('a lost profile response preserves a successfully created account', async () => {
  const admin = {
    auth: { admin: {
      createUser: async () => ({ data: { user: { id: 'new-owner' } } }),
      deleteUser: () => assert.fail('completed auth user must survive')
    } },
    from(table) {
      if (table === 'businesses') return {
        insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'new-business' } }) }) }),
        delete: () => assert.fail('completed business must survive')
      };
      return {
        insert: async () => { throw new Error('connection lost'); },
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { business_id: 'new-business' } }) }) })
      };
    }
  };
  assert.deepEqual(await createBusinessAccount(admin, parseOnboarding(account)), {
    status: 201, success: true, business_id: 'new-business'
  });
});
