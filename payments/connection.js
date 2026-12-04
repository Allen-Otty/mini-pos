// Public, non-secret connection metadata and exact-origin CORS for browser/native clients.
const defaults=['https://dogopos.co.ke','https://www.dogopos.co.ke','https://dogopos.com','https://www.dogopos.com','https://allen-otty.github.io','https://dogo-pos.app','app://dogo','https://dogo-pos-api.onrender.com'];
export function projectRef(url){
 try{const u=new URL(url);return u.protocol==='https:'&&/^[a-z0-9]+\.supabase\.co$/.test(u.hostname)&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash?u.hostname.split('.')[0]:null;}catch{return null;}
}
export function connectionRoutes(app,env=process.env){
 const allowed=new Set([...defaults,...String(env.DOGO_ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean)]);
 if(env.NODE_ENV!=='production'){allowed.add('http://localhost:3000');allowed.add('http://127.0.0.1:3000');}
 app.use('/api',(req,res,next)=>{
  const origin=req.get('Origin');if(origin){res.vary('Origin');
   if(!allowed.has(origin))return res.status(403).json({error:'Origin not allowed'});
   res.set('Access-Control-Allow-Origin',origin);res.set('Access-Control-Allow-Headers','Authorization, Content-Type');res.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  }
  if(req.method==='OPTIONS')return res.sendStatus(204);next();
 });
 app.get('/api/connection',(req,res)=>{
  const ref=projectRef(env.SUPABASE_URL);
  res.set('Cache-Control','no-store');
  if(!ref||!env.SUPABASE_ANON_KEY)return res.status(503).json({error:'Backend configuration unavailable'});
  return res.json({contract:1,project_ref:ref});
 });
}
