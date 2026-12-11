import test from 'node:test';
import assert from 'node:assert/strict';
import {consumeShared} from '../payments/distributed-rate.js';
test('shared counters use stable scoped keys, atomic expiry and no raw identity',async()=>{
 const keys=[];const send=async(_,opts)=>{const cmd=JSON.parse(opts.body);assert.equal(cmd[0],'EVAL');assert.match(cmd[1],/PEXPIRE/);keys.push(cmd[3]);return Response.json({result:[2,1500]});};
 const env={UPSTASH_REDIS_REST_URL:'https://example.invalid',UPSTASH_REDIS_REST_TOKEN:'test'};
 for(const scope of ['initiate','initiate','status']) assert.deepEqual(await consumeShared({scope,key:'private-user',windowMs:60000},env,send),{count:2,retryAfter:2});
 assert.equal(keys[0],keys[1]);assert.notEqual(keys[0],keys[2]);assert.ok(!keys[0].includes('private-user'));
 await assert.rejects(consumeShared({scope:'status',key:'x',windowMs:1000},env,async()=>Response.json({error:'bad'})));
});
