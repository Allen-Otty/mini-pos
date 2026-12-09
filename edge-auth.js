import { timingSafeEqual } from 'node:crypto';
export function requireEdge(req,res,next) {
 if(process.env.NODE_ENV !== 'production') return next();
 const expected=process.env.API_PROXY_SECRET || '';
 const actual=req.get('x-dogo-proxy-secret') || '';
 const a=Buffer.from(actual), b=Buffer.from(expected);
 if(expected.length<32 || a.length!==b.length || !timingSafeEqual(a,b)) return res.status(403).json({error:'Forbidden'});
 next();
}
