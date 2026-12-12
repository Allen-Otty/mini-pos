export function normalizeWhatsApp(value) {
  const phone = typeof value === 'string' ? value.trim().replace(/[\s().-]/g, '') : '';
  if (/^0[17]\d{8}$/.test(phone)) return '254' + phone.slice(1);
  if (/^[17]\d{8}$/.test(phone)) return '254' + phone;
  if (/^254[17]\d{8}$/.test(phone)) return phone;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone.slice(1) : null;
}

export function parseOnboarding(input) {
  const trimmed = key => typeof input?.[key] === 'string' ? input[key].trim() : '';
  const name = trimmed('business_name');
  const fullName = trimmed('full_name');
  const businessType = trimmed('business_type') || 'Retail';
  const email = trimmed('email').toLowerCase();
  const phone = normalizeWhatsApp(input?.phone);
  const password = input?.password;
  if (!name || name.length > 160 || !fullName || fullName.length > 160 || businessType.length > 60) {
    throw new Error('Enter a business name and contact name.');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (!phone) throw new Error('Enter a valid WhatsApp number, including the country code for non-Kenyan numbers.');
  if (typeof password !== 'string' || password.length < 8 || new TextEncoder().encode(password).length > 72 ||
      !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
    throw new Error('Use 8 or more characters, including an uppercase letter, a lowercase letter and a number.');
  }
  return { name, fullName, businessType, email, phone, password };
}

export async function createBusinessAccount(admin, account) {
  const { name, fullName, businessType, email, phone, password } = account;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    if (error.code === 'email_exists' || error.code === 'user_already_exists' || /already.*registered|already.*exists/i.test(error.message)) {
      return { status: 409, error: 'This email is already registered. Please sign in instead.' };
    }
    return { status: 400, error: 'Could not create this login. Check the email address and password.' };
  }
  const userId = data.user.id;
  let businessId;
  try {
    const business = await admin.from('businesses').insert({
      name, business_type: businessType, owner_id: userId, owner_email: email, owner_phone: phone
    }).select('id').single();
    if (business.error) throw business.error;
    businessId = business.data.id;
    const profile = await admin.from('profiles').insert({
      id: userId, business_id: businessId, full_name: fullName, role: 'admin', active: true
    });
    if (profile.error) throw profile.error;
    return { status: 201, success: true, business_id: businessId };
  } catch (error) {
    // If the insert response was lost, check for the completed account before cleanup.
    const profile = await admin.from('profiles').select('business_id').eq('id', userId).maybeSingle();
    if (profile.error) return { status: 503, error: 'Could not confirm account creation. Try signing in before retrying.' };
    if (profile.data?.business_id) return { status: 201, success: true, business_id: profile.data.business_id };
    const removed = await admin.from('businesses').delete().eq('owner_id', userId);
    if (!removed.error) await admin.auth.admin.deleteUser(userId);
    console.error('Business signup persistence failed', error?.code ?? 'unknown');
    return { status: 503, error: 'Could not save the business account. Try again shortly.' };
  }
}
