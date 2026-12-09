export function validateProduction(env) {
 if(env.NODE_ENV !== 'production') return;
 const errors=[];
 for(const k of ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN']) if(!env[k]?.trim()) errors.push(k);
 if(env.UPSTASH_REDIS_REST_URL) {try {const u=new URL(env.UPSTASH_REDIS_REST_URL);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash) errors.push('UPSTASH_REDIS_REST_URL');}catch{errors.push('UPSTASH_REDIS_REST_URL');}}
 if((env.API_PROXY_SECRET || '').length < 32) errors.push('API_PROXY_SECRET');
 for(const k of ['SUPABASE_URL','SUPABASE_ANON_KEY','APP_URL']) if(!env[k]?.trim()) errors.push(k);
 for(const k of ['SUPABASE_URL','APP_URL']) if(env[k]) {try {const u=new URL(env[k]);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/') errors.push(k);}catch{errors.push(k);}}
 for(const [mode,keys] of [['MPESA_ENVIRONMENT',['MPESA_CONSUMER_KEY','MPESA_CONSUMER_SECRET','MPESA_PASSKEY','MPESA_SHORTCODE']],['PAYSTACK_ENVIRONMENT',['PAYSTACK_SECRET_KEY']]]) if(env[mode]==='production') for(const k of keys) if(!env[k]?.trim()) errors.push(k);
 if(errors.length) throw new Error('Invalid production configuration: '+[...new Set(errors)].join(', '));
}
