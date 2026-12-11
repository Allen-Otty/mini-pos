// Exact decimal parsing: never silently round a customer charge.
export function minorUnits(value) {
 const s=String(value);
 if(!/^\d{1,12}(\.\d{1,2})?$/.test(s)) throw Error('Invalid monetary amount');
 const [whole,fraction='']=s.split('.');
 const n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(n)||n<=0) throw Error('Invalid monetary amount');
 return n;
}
export function assertLink(payment,sale,business) {
 if(!payment||!sale||payment.metadata?.business_id!==business||sale.business_id!==business) throw Error('Ownership mismatch');
 if(payment.status!=='success'||!payment.receipt_reference) throw Error('Payment not confirmed');
 if(minorUnits(payment.amount)!==minorUnits(sale.total)) throw Error('Amount mismatch');
 if(payment.internal_sale_id&&payment.internal_sale_id!==sale.id) throw Error('Already linked');
}
