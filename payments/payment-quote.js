import {ledgerRequest} from './ledger-claims.js';import {minorUnits} from './financial-integrity.js';
export async function quotePayment(business,cart,amount,request=ledgerRequest){
 if(!business||!Array.isArray(cart)||!cart.length)throw Error('Invalid cart');
 const total=await request('rpc/quote_payment_cart',{method:'POST',body:JSON.stringify({p_business:business,p_items:cart})});
 if(minorUnits(total)!==minorUnits(amount))throw Error('Price mismatch');
 return total;
}

export async function captureQuote(business,key,cart,amount,request=ledgerRequest){return request('rpc/capture_payment_quote',{method:'POST',body:JSON.stringify({p_business:business,p_key:key,p_items:cart,p_amount:amount})});}
