'use strict';
const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const paths = new Map([
  ['buyer',['Shop on Dogo','Find local shops, save products and track orders.']],
  ['business',['Start or manage a business','Run sales, stock and staff with DogoPOS.']],
  ['market',['Sell on Dogo Market','Apply to bring your shop online.']],
  ['wholesale',['Buy and sell wholesale','Join as a distributor, supplier or business buyer.']],
  ['delivery',['Become a delivery partner','Apply as a rider or courier company.']],
  ['finance',['Become a financial partner','Register interest as a regulated institution.']],
  ['global',['Join Dogo Global','Connect as a manufacturer, importer or exporter.']]
]);
const requested=params.get('path')==='seller'?'business':params.get('path');
const path = paths.has(requested) ? requested : null;
const next = params.get('next');
const message = text => { byId('message').textContent=text; };
function show(id) {
  document.querySelectorAll('main section').forEach(el=>el.hidden=el.id!==id);
  message('');
}
// Signup has exactly two categories; the old partner routes are applications,
// not account types. Existing deep links continue to work after authentication.
let registering=params.has('join')||path==='buyer'||path==='business';
const selectedRole=()=>byId('roleSeller').checked?'business':'buyer';
byId('roleSeller').checked=path==='business';
byId('roleBuyer').checked=path!=='business';
const partnerPath=path&&path!=='buyer'&&path!=='business';
for(const [key,[title]] of paths){
  if(key==='buyer'||key==='business')continue;
  const link=document.createElement('a');link.href='?path='+key;link.textContent=title;byId('partnerLinks').append(link);
}
function mode() {
  byId('title').textContent=registering?'Create your Dogo ID':'Sign in to Dogo';
  byId('hint').textContent=registering?'Choose Buyer or Seller. You can shop and sell with the same account.':'Use one account for shopping and business.';
  byId('signupRoles').hidden=!registering;
  byId('password').autocomplete=registering?'new-password':'current-password';
  byId('password').minLength=registering?10:1;
  byId('submit').textContent=registering?'Create account':'Sign in';
  byId('toggle').textContent=registering?'Already registered? Sign in':'Create account';
}
byId('toggle').onclick=()=>{registering=!registering;mode();message('');};
byId('session').onclick=()=>location.assign('my-dogo.html');
async function start() {
  if(!window.supabase) throw Error();
  const sb=window.DogoData?.sb || window.supabase.createClient('https://uzwomzkzqrpiumtnniik.supabase.co','sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D');
  const {data:{session}}=await sb.auth.getSession();
  if(!session){
    show('access');
    mode();
    byId('login').onsubmit=async event=>{
      event.preventDefault();
      const credentials={email:byId('email').value.trim(),password:byId('password').value};
      byId('submit').disabled=true;
      byId('toggle').disabled=true;
      try {
        const role=selectedRole();
        const destination='?path='+role+(role==='buyer'&&next==='orders'?'&next=orders':'');
        const result=registering?await sb.auth.signUp({...credentials,options:{emailRedirectTo:location.origin+location.pathname+destination}}):await sb.auth.signInWithPassword(credentials);
        if(result.error) message(result.error.message);
        else if(!result.data.session) message('Check your email for a confirmation link or sign in if already registered.');
        else if(registering)location.replace('my-dogo.html'+destination);
        else if(params.has('join')&&!path)location.replace('my-dogo.html');
        else location.reload();
      } catch { message('Connection unavailable. Please retry.'); }
      finally { byId('submit').disabled=false;byId('toggle').disabled=false; }
    };
    return;
  }
  const {data:{user},error}=await sb.auth.getUser();
  byId('session').textContent='Sign out';
  byId('session').onclick=async()=>{
    const {error}=await sb.auth.signOut({scope:'local'});
    if(error) return message('Could not sign out. Please retry.');
    localStorage.removeItem('dogo_new_ui_ok');
    location.replace('my-dogo.html');
  };
  if(error || !user || user.is_anonymous || !user.email_confirmed_at){show('access');return message('Confirm your email or sign out and reconnect.');}
  sb.auth.onAuthStateChange((event,current)=>{
    if(current?.user.id!==user.id) location.replace('my-dogo.html');
  });
  if(params.has('review')) return reviewQueue(sb,user.id);
  if(path==='business') return openBusiness(sb,user);
  if(next==='orders'||next==='market'||path==='buyer') return location.replace(next==='orders'?'marketplace-order.html':'marketplace.html');
  // Account settings are opt-in. Normal sign-in goes directly to the workspace
  // using the authenticated membership, not a client-supplied account label.
  if(!partnerPath&&!params.has('account')){
    const membership=await sb.from('profiles').select('active').eq('id',user.id).maybeSingle();
    if(membership.error){show('home');return message('Could not determine your workspace. Reload to retry, or open the shop.');}
    return location.replace(membership.data?.active?'dashboard.html':'marketplace.html');
  }
  const applications=await sb.from('dogo_applications').select('pathway,status,organization').eq('applicant',user.id);
  const drafts=await sb.from('dogo_application_drafts').select('pathway,organization,region').eq('applicant',user.id);
  if(path && path!=='buyer' && path!=='business' && !applications.error && !applications.data.some(row=>row.pathway===path)){
    show('partner');
    byId('partnerTitle').textContent=paths.get(path)[0];
    const draft=drafts.data?.find(item=>item.pathway===path);
    if(draft){
      byId('organization').value=draft.organization;
      byId('region').value=draft.region;
      byId('removeDraft').hidden=false;
    }
    if(drafts.error) {
      byId('saveDraft').hidden=true;
      message('Could not load drafts. Reload to resume a saved application.');
    }
    async function persist(action){
      const buttons=['saveDraft','removeDraft','sendApplication'].map(byId);
      if(buttons.some(button=>button.disabled)) return;
      const details={pathway:path,organization:byId('organization').value.trim(),region:byId('region').value.trim()};
      if(action==='save' && !details.organization && !details.region) return message('Enter a name or location to save.');
      if(action==='discard' && !confirm('Discard this private draft?')) return;
      buttons.forEach(button=>button.disabled=true);
      try {
        let result;
        if(action==='submit') result=await sb.from('dogo_applications').insert(details);
        if(action==='save') result=await sb.from('dogo_application_drafts').upsert(details,{onConflict:'applicant,pathway'});
        if(action==='discard') result=await sb.from('dogo_application_drafts').delete().eq('applicant',user.id).eq('pathway',path);
        if(result.error && !(action==='submit' && result.error.code==='23505')) return message('Could not '+action+'. Check your details and retry.');
        location.replace('my-dogo.html?account=1');
      } catch { message('Could not confirm the change. Check your connection and reload.'); }
      finally { buttons.forEach(button=>button.disabled=false); }
    }
    byId('application').onsubmit=event=>{event.preventDefault();return persist('submit');};
    byId('saveDraft').onclick=()=>persist('save');
    byId('removeDraft').onclick=()=>persist('discard');
    return;
  }
  show('home');
  buyerPanels(sb,user.id);
  byId('account').textContent=user.email;
  const name=user.user_metadata?.full_name;
  if(typeof name==='string' && name.trim()) byId('account').textContent=name+' · '+user.email;
  if(drafts.error) message('Private drafts are unavailable. Please retry later.');
  for(const draft of drafts.data||[]){
    const line=document.createElement('p');
    const link=document.createElement('a');
    link.href='?path='+draft.pathway;
    link.textContent='Resume private draft · '+paths.get(draft.pathway)[0]+' →';
    line.append(link);
    byId('drafts').append(line);
  }
  if(applications.error) message('Applications are unavailable. Please retry later.');
  else if(!applications.data.length) byId('applications').textContent='No applications yet.';
  else for(const row of applications.data){
    const line=document.createElement('p');
    line.textContent=paths.get(row.pathway)[0]+' · '+row.organization+' · '+row.status.replace('_',' ');
    byId('applications').append(line);
  }
  const membership=await sb.from('profiles').select('active').eq('id',user.id).maybeSingle();
  byId('pos').hidden=!membership.data?.active;
  byId('newPos').hidden=!!membership.error || !!membership.data;
  // Only attach merchant navigation after verifying an active membership.
  if(membership.data?.active && window.DogoData && window.DogoShell && localStorage.getItem('dogo_locked')!=='1'){
    const ctx=await window.DogoData.requireSession();
    if(ctx?.session.user.id!==user.id || !ctx.profile?.active) return;
    document.querySelector('.account-header').hidden=true;
    document.querySelector('.dogo-buyer-primary')?.remove();
    document.querySelector('main').classList.add('dogo-page');
    window.DogoData.renderWorkspace('my_dogo',ctx);
  }
}
start().catch(()=>message('Could not load Dogo ID. Check your connection and reload.'));

async function reviewQueue(sb,id) {
  show('review');
  const admin=await sb.rpc('is_platform_admin');
  if(admin.data!==true) return message('Platform administrator access required.');
  const level=await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if(level.data?.currentLevel!=='aal2'){
    const factors=await sb.auth.mfa.listFactors();
    const factorId=factors.data?.totp[0]?.id;
    if(!factorId) return message('A verified authenticator is required before review.');
    byId('mfa').hidden=false;
    byId('mfa').onsubmit=async event=>{
      event.preventDefault();
      const result=await sb.auth.mfa.challengeAndVerify({factorId,code:byId('code').value});
      if(result.error) return message('Verification unsuccessful. Try a new code.');
      location.reload();
    };
    return;
  }
  const {data,error}=await sb.from('dogo_applications').select('*').neq('applicant',id)
    .in('status',['submitted','under_review']).order('created_at').limit(100);
  if(error) return message('Unable to load applications.');
  if(!data.length) byId('queue').textContent='No applications awaiting your review.';
  for(const row of data){
    const card=document.createElement('article');
    const heading=document.createElement('h2');
    heading.textContent=row.organization;
    const detail=document.createElement('p');
    detail.textContent=[row.region,paths.get(row.pathway)[0],row.applicant,row.status.replace('_',' ')].join(' · ');
    card.append(heading,detail);
    for(const status of row.status==='submitted'?['under_review']:['approved','declined']){
      const action=document.createElement('button');
      action.textContent={under_review:'Start review',approved:'Approve',declined:'Decline'}[status];
      action.onclick=async()=>{
        if(!confirm(action.textContent+' · '+row.organization+'?')) return;
        const result=await sb.from('dogo_applications').update({status})
          .match({applicant:row.applicant,pathway:row.pathway,status:row.status}).select('status').single();
        if(result.error) return message('Update failed. Refresh to check the current status and your session.');
        location.reload();
      };
      card.append(action);
    }
    byId('queue').append(card);
  }
}

async function openBusiness(sb,user) {
  const lookup=await sb.from('profiles').select('active').eq('id',user.id).maybeSingle();
  if(lookup.error) return message('Unable to check your existing workspace. Reload to try again.');
  if(lookup.data?.active) return location.replace('dashboard.html');
  if(lookup.data) return message('This membership is inactive. Contact your business administrator.');
  show('business');
  byId('ownerEmail').textContent='Signed in as '+user.email;
  byId('startBusiness').onsubmit=async event=>{
    event.preventDefault();
    const submit=byId('createBusiness');
    if(submit.disabled) return;
    submit.disabled=true;
    message('Creating your business…');
    try {
      const {data,error}=await sb.rpc('dogo_start_business',{
        p_name:byId('businessName').value.trim(),
        p_type:byId('businessType').value,
        p_contact:byId('ownerName').value.trim(),
        p_phone:byId('ownerPhone').value.trim()
      });
      if(!error && data) return location.replace('dashboard.html');
      if(error?.code==='22023') message('Check both names and your WhatsApp number. Include + and the country code outside Kenya.');
      else if(error?.code==='42501') message('This account cannot create another business. Check your existing workspace or contact support.');
      else message('Creation could not be confirmed. Reload this page to check your workspace.');
    } catch {
      message('Connection lost. Reload to check whether your business was created.');
    } finally { submit.disabled=false; }
  };
}

// Load optional buyer services on demand. Account and POS entry work without them.
function buyerPanels(sb,id){
  const text=(tag,value)=>Object.assign(document.createElement(tag),{textContent:value});
  function action(label,run){
    const button=text('button',label);
    button.type='button';
    button.className='dogo-btn dogo-btn--outline dogo-btn--sm';
    button.onclick=()=>run();
    return button;
  }
  function panel(name,render){
    const section=document.getElementById('account-'+name);
    if(!section)return;
    const output=section.querySelector('div');
    let generation=0;
    async function load(input){
      const current=++generation;
      output.replaceChildren(text('p','Loading…'));
      try{
        const {data:{session}}=await sb.auth.getSession();
        if(session?.user.id!==id)throw Error();
        const rows=await render(load,session,input);
        if(current===generation)output.replaceChildren(...rows);
      }catch{
        if(current===generation)output.replaceChildren(text('p',input && name==='rewards'?
          'Could not confirm this reward. Check your code and eligibility.':'Could not load '+name+'. Check your connection or try later.'),action('Retry',()=>load()));
      }
    }
    section.ontoggle=()=>{if(section.open)load();};
  }
  panel('orders',async(load,session,page=0)=>{
    const base=window.DogoData?.paymentApiBase||'';
    const r=await fetch(base+'/api/marketplace/orders/mine?page='+page,{cache:'no-store',
      headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(15000)});
    const data=await r.json();
    if(!r.ok||!data.success)throw Error();
    const rows=data.orders.map(o=>{
      const row=document.createElement('article');
      const total=o.total==null?'Awaiting quote':'KES '+Number(o.total).toFixed(2);
      row.append(text('strong',o.store_name+' · '+total),text('p',o.status.replaceAll('_',' ')+' · '+new Date(o.created_at).toLocaleDateString()),
        text('small',o.items.map(i=>i.quantity+' × '+i.name).join(', ')));
      return row;
    });
    if(!rows.length)rows.push(text('p','No orders yet.'));
    if(page)rows.push(action('Newer orders',()=>load(page-1)));
    if(data.more)rows.push(action('Older orders',()=>load(page+1)));
    return rows;
  });
  panel('rewards',async(load,session,input={})=>{
    const {data,error}=await sb.rpc('market_wallet',input);
    if(error)throw error;
    const rows=[text('strong',data.coins+' coins'),text('p','Coins have no cash value. Eligible shops award referral coins after delivery.'),
      text('p','Your referral code'),text('code',data.code)];
    if(data.canRefer){
      const field=document.createElement('input');
      field.placeholder='Friend’s referral code';
      field.className='dogo-input';
      rows.push(field,action('Apply before first order',()=>load({referral:field.value.trim()})));
    }
    if(!data.vouchers.length)rows.push(text('p','No welcome vouchers available right now.'));
    for(const v of data.vouchers){
      rows.push(text('h4',v.name+' · KES '+v.amount+' off'),text('p','Minimum order KES '+v.minimum+'. Earn '+v.orderCoins+' coins for the order, '+v.reviewCoins+' for a review and '+v.referralCoins+' per delivered referral.'),
        v.collected?text('strong','Collected · applies automatically at confirmation'):action('Collect voucher',()=>load({collect:v.shop})));
    }
    return rows;
  });
}
