/* Shared progressive enhancements; commerce authorization stays on the server. */
(function(){
 'use strict';
 // A former owner-console cache included credentials. Never retain it between users.
 try { localStorage.removeItem('dogo_platform_settings'); } catch (_) {}
 function cards(){
  for(const table of document.querySelectorAll('table.dogo-table')){
   const labels=[...table.querySelectorAll('thead th')].map(h=>h.textContent.trim());
   if(!labels.length||table.querySelector('tbody [colspan],tbody [rowspan]'))continue;
   table.setAttribute('data-mobile-cards','');
   for(const row of table.querySelectorAll('tbody tr'))[...row.children].forEach((cell,i)=>{if(cell.dataset.label!==labels[i])cell.dataset.label=labels[i]||'';});
  }
 }
 let scheduled=false;
 const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;cards();});});
 function mount(){
  cards();observer.observe(document.body,{childList:true,subtree:true});
  const buyer=document.body.classList.contains('dogo-market-shell')||(/\/my-dogo(?:\.html)?$/.test(location.pathname)&&new URLSearchParams(location.search).get('account')==='1');
  if(buyer&&!document.querySelector('.market-mobile-nav,.dogo-mobile-primary')){
   const nav=document.createElement('nav');nav.className='market-mobile-nav dogo-buyer-primary';nav.setAttribute('aria-label','Mobile marketplace navigation');
   const main=location.hostname.endsWith('.dogopos.co.ke')?'https://dogopos.co.ke':'';
   for(const [label,href] of [['Home','/marketplace.html'],['Categories','/marketplace.html#categories'],['Cart','/marketplace.html#cart'],['Wishlist','/marketplace.html#wishlist'],['Account','/my-dogo.html?account=1']]){
    const a=document.createElement('a');a.textContent=label;a.href=main+href;if(href.split(/[?#]/)[0].replace(/\.html$/,'')===location.pathname.replace(/\.html$/,'')&&!href.includes('#'))a.setAttribute('aria-current','page');nav.append(a);
   }
   document.body.append(nav);
  }
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
 // Keep native history/BFCache restoration. Store only view position, never form contents.
 const key='dogo_scroll_v1:'+location.pathname+location.search;
 window.addEventListener('pagehide',()=>{try{sessionStorage.setItem(key,String(scrollY));}catch{}});
 window.addEventListener('pageshow',e=>{
  if(e.persisted||location.hash)return;
  const navigation=performance.getEntriesByType('navigation')[0];
  if(navigation?.type!=='back_forward')return;
  try{const y=Number(sessionStorage.getItem(key));if(Number.isFinite(y)&&y>0)requestAnimationFrame(()=>scrollTo(0,y));}catch{}
 });
})();
