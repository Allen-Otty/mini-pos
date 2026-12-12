export function createWhatsAppOtpDelivery({
  phoneNumberId, accessToken, graphVersion, templateName, language = 'en', send = fetch
}) {
  if (!/^\d{5,24}$/.test(phoneNumberId || '') || !accessToken?.trim() ||
      !/^v\d{1,2}\.0$/.test(graphVersion || '') || !/^[a-z0-9_]{1,100}$/.test(templateName || '') ||
      !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) {
    throw new Error('Configure the official WhatsApp sender and approved authentication template');
  }
  const url = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`;
  return {
    async send({ to, code }) {
      if (!/^[1-9]\d{7,14}$/.test(to) || !/^\d{6}$/.test(code)) throw new Error('Invalid WhatsApp OTP message');
      const parameter = { type: 'text', text: code };
      const response = await send(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
          template: { name: templateName, language: { code: language }, components: [
            { type: 'body', parameters: [parameter] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [parameter] }
          ] }
        })
      });
      if (!response.ok) throw new Error('WhatsApp rejected OTP delivery');
      const result = await response.json();
      if (typeof result.messages?.[0]?.id !== 'string') throw new Error('WhatsApp did not acknowledge the OTP');
    }
  };
}
