import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const signupFunction = readFileSync(new URL('../supabase/functions/create-business/index.ts', import.meta.url), 'utf8');

test('signup uses email for authentication and keeps phone as contact information', () => {
  assert.match(html, /id="suEmail"[^>]*type="email"|type="email"[^>]*id="suEmail"/);
  assert.match(html, /Phone \/ WhatsApp number/);
  assert.match(html, /for DogoPOS to contact you/);
  assert.doesNotMatch(html, /Phone sign-up is in preview/);
  assert.doesNotMatch(html, /id="suMethodPhoneBtn"/);
});

test('signup always starts email OTP verification and never pre-confirms the account', () => {
  assert.match(signupFunction, /const needVerify = true;/);
  assert.match(signupFunction, /email_confirm: false/);
  assert.match(signupFunction, /anon\.auth\.resend\(\{ type: "signup", email/);
});

test('signup failures are visible and the submit button is restored', () => {
  const start = html.indexOf('async function handleSignup()');
  const end = html.indexOf('// Shared by handleLogin()', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const handler = html.slice(start, end);
  assert.match(handler, /catch \(err\)/);
  assert.match(handler, /showAuthMsg\('signupError'/);
  assert.match(handler, /finally/);
  assert.match(handler, /btn\.disabled = false/);
});

test('OTP verification handles exceptions and always restores the verify button', () => {
  const start = html.indexOf('async function handleVerifyCode()');
  const end = html.indexOf('async function handleLogin()', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const handler = html.slice(start, end);
  assert.match(handler, /verifyOtp\(\{ email, token: code, type: 'signup' \}\)/);
  assert.match(handler, /catch \(err\)/);
  assert.match(handler, /finally/);
});
