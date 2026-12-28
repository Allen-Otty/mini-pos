/* Shared palette and device appearance. These settings never confer permissions. */
(function(root){
 'use strict';
 const THEMES=Object.freeze({
  '#003032':Object.freeze({name:'DogoPOS',sidebar:'#123c2e',accent:'#cff451'}),
  '#1e2a78':Object.freeze({name:'Blue',sidebar:'#1e2a78',accent:'#7c8cf8'}),
  '#5b0fa8':Object.freeze({name:'Purple',sidebar:'#5b0fa8',accent:'#d36bf5'}),
  '#0b5d3b':Object.freeze({name:'Green',sidebar:'#0b5d3b',accent:'#22e08d'}),
  '#7a0c0c':Object.freeze({name:'Red',sidebar:'#7a0c0c',accent:'#f87171'})
 });
 const KEY='dogo_appearance_v1', fallback='#003032';
 const valid=v=>typeof v==='string'&&Object.hasOwn(THEMES,v.toLowerCase())?v.toLowerCase():fallback;
 const mix=(a,b,t)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('');
 const read=()=>{try{return valid(root.localStorage.getItem(KEY));}catch{return fallback;}};
 function apply(value,remember=false){
  const key=valid(value), theme=THEMES[key], p=theme.sidebar,a=theme.accent;
  const html=root.document.documentElement;
  html.dataset.dogoPalette=key.slice(1);
  const values={'--dogo-brand-forest':p,'--dogo-brand-forest-dark':mix(p,'#000000',.22),'--dogo-brand-forest-hover':mix(p,'#ffffff',.16),'--dogo-brand-lime':a,'--dogo-brand-lime-hover':key===fallback?'#ddf883':mix(a,'#ffffff',.35),'--dogo-brand-muted':mix(p,'#777777',.48),'--dogo-brand-cream':key===fallback?'#f6f8e9':mix(p,'#ffffff',.95),'--dogo-brand-surface':key===fallback?'#fbfdf7':mix(a,'#ffffff',.98),'--dogo-brand-tint':key===fallback?'#e4f5ce':mix(a,'#ffffff',.82),'--dogo-brand-border':key===fallback?'#dce7cc':mix(p,'#ffffff',.85)};
  for(const [k,v] of Object.entries(values))html.style.setProperty(k,v);
  if(remember)try{root.localStorage.setItem(KEY,key);}catch{}
  return key;
 }
 function mount(){for(const host of root.document.querySelectorAll('[data-dogo-appearance]')){
  if(host.querySelector('select'))continue;
  const label=root.document.createElement('label');label.className='dogo-appearance-label';label.textContent='Theme';
  const select=root.document.createElement('select');select.className='dogo-select dogo-appearance-select';select.setAttribute('aria-label','Dogo colour theme');
  for(const [value,t] of Object.entries(THEMES)){const option=root.document.createElement('option');option.value=value;option.textContent=t.name;select.append(option);}
  select.value=read();select.addEventListener('change',()=>apply(select.value,true));label.append(select);host.append(label);
 }}
 root.DogoTheme=Object.freeze({THEMES,apply,read,valid,mount});
 if(root.document?.documentElement){apply(read());if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();}
})(typeof window==='undefined'?globalThis:window);
