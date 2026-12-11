import test from 'node:test';
import assert from 'node:assert/strict';
import {minorUnits,assertLink} from '../payments/financial-integrity.js';
test('exact KES amounts',()=>{assert.equal(minorUnits('12.34'),1234);for(const x of ['0','-1','1.001','Infinity','1e3',null])assert.throws(()=>minorUnits(x));});
test('reconciliation rejects foreign, pending, mismatched and reused payments',()=>{const p={metadata:{business_id:'a'},status:'success',receipt_reference:'r',amount:'12.34'},s={id:'s',business_id:'a',total:12.34};assert.doesNotThrow(()=>assertLink(p,s,'a'));for(const bad of [{...p,status:'pending'},{...p,amount:12},{...p,internal_sale_id:'other'}])assert.throws(()=>assertLink(bad,s,'a'));assert.throws(()=>assertLink(p,{...s,business_id:'b'},'a'));});
