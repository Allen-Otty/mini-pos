export const statuses={parcel:["registered","collected","in_transit","out_for_delivery","delivered","exception","returned"],complaint:["open","investigating","awaiting_response","resolved","closed"]};
export const isUUID=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const validStatus=(kind,status)=>statuses[kind]?.includes(status)===true;
export function accessScope(request,platform,profile){
 if(request==="platform")return platform?.user_id&&platform.is_primary_owner===true?{mode:"platform",businessId:null}:null;
 if(request==="merchant"&&profile?.active===true&&profile.role==="admin"&&isUUID(profile.business_id))return {mode:"merchant",businessId:profile.business_id};
 return null;
}
const field=(v,max,required=false)=>typeof v==="string"&&v.trim().length<=max&&(!required||v.trim().length>0)?v.trim():null;
const optional=(v,max)=>field(v??"",max);
export function casePayload(v){
 if(!v||!Object.hasOwn(statuses,v.kind)||!["market","pos"].includes(v.source)||!["normal","high","urgent"].includes(v.priority))return null;
 const subject=field(v.subject,160,true),category=field(v.category,60,true),reference=optional(v.reference,100),carrier=optional(v.carrier,100),tracking_code=optional(v.tracking_code,100),note=optional(v.note,1000);
 if([subject,category,reference,carrier,tracking_code,note].includes(null))return null;
 if(v.kind==="parcel"&&!reference&&!tracking_code)return null;
 return {kind:v.kind,source:v.source,priority:v.priority,subject,category,reference,carrier:v.kind==="parcel"?carrier:"",tracking_code:v.kind==="parcel"?tracking_code:"",note,status:statuses[v.kind][0]};
}
export function eventPayload(v){
 if(!isUUID(v?.id)||typeof v.expected!=="string"||!Number.isFinite(Date.parse(v.expected))||typeof v.status!=="string")return null;
 const note=optional(v.note,1000);if(note===null)return null;
 return {id:v.id,expected:v.expected,status:v.status,note};
}
