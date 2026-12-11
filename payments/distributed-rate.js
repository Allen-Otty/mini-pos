import { createHash } from 'node:crypto';
const script = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end; return {n,redis.call('PTTL',KEYS[1])}";
export async function consumeShared({scope,key,windowMs}, env=process.env, send=fetch) {
 const hash=createHash('sha256').update(String(key)).digest('hex');
 const response=await send(env.UPSTASH_REDIS_REST_URL,{method:'POST',headers:{Authorization:'Bearer '+env.UPSTASH_REDIS_REST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(['EVAL',script,1,'dogopos:rate:'+scope+':'+hash,windowMs]),redirect:'error',signal:AbortSignal.timeout(2000)});
 if(!response.ok) throw Error('Rate store unavailable');
 const {result,error}=await response.json();
 if(error||!Array.isArray(result)||!Number.isInteger(result[0])||result[0]<1||!Number.isFinite(result[1])||result[1]<0) throw Error('Invalid rate store response');
 return {count:result[0],retryAfter:Math.max(1,Math.ceil(result[1]/1000))};
}
