/* Shared Supabase client + session helpers for every page.
   Only the publishable anon key lives here; RLS enforces access. */
(function () {
  const SUPABASE_URL = 'https://uzwomzkzqrpiumtnniik.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D';
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
    global: { fetch: (url, options={}) => {
      const timeout=typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(20000):null;
      const signal=timeout?(options.signal&&AbortSignal.any?AbortSignal.any([options.signal,timeout]):options.signal||timeout):options.signal;
      return fetch(url,{...options,...(signal?{signal}:{})});
    } }
  });

  const kes = n => 'KES ' + Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---- Offline support -------------------------------------------------
     The last good { profile, business } is remembered per signed-in user so the
     app can reopen with no connection. It only ever restores data that came from
     a real earlier sign-in; it never invents a user. */
  // A signed-in user may enter directly at /sell or skip the landing page entirely.
  if ('serviceWorker' in navigator && !window.Capacitor && /^https?:$/.test(location.protocol) && /^\/sell(?:\.html)?$/.test(location.pathname)) {
    navigator.serviceWorker.register('service-worker.js').catch(()=>{});
  }
  const CTX_KEY = 'dogo_ctx_v1';
  const isOnline = () => navigator.onLine !== false;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  // Give a network call at most `ms` before treating it as "no connection" (a weak signal can hang for a minute).
  // The rejection looks like a network error, so every existing offline fallback catches it.
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('network timeout'), { status: 0 })), ms))]);
  const isNetworkErr = e => !!e && !e.code && (e.status === 0 || e.name==='TimeoutError' || /failed to fetch|network error|network timeout|load failed|fetch failed/i.test(String(e.message || e)));

  /* Bulk offers: breaks = [{ qty: 3, price: 10 }] means "3 for 10". Returns the cheapest total for buying exactly
     `qty` pieces at `unit` each, mixing offers and single pieces (4 pieces at 4 each, 3 for 10 -> 14). */
  function bundleTotal(qty, unit, breaks) {
    qty = Math.max(0, Number(qty) || 0); unit = Number(unit) || 0;
    if (!Number.isInteger(qty)) return +(qty * unit).toFixed(2);
    const tiers = (Array.isArray(breaks) ? breaks : []).map(b => ({ q: Math.floor(Number(b && b.qty)), p: Number(b && b.price) }))
      .filter(b => b.q >= 2 && b.p >= 0 && isFinite(b.p) && b.p < b.q * unit);
    if (!tiers.length || !qty) return +(qty * unit).toFixed(2);
    if (qty > 20000) { let left = qty, t = 0; tiers.sort((a, b) => a.p / a.q - b.p / b.q).forEach(b => { const n = Math.floor(left / b.q); t += n * b.p; left -= n * b.q; }); return +(t + left * unit).toFixed(2); }
    const dp = new Array(qty + 1).fill(0);
    for (let i = 1; i <= qty; i++) { let best = dp[i - 1] + unit; for (const b of tiers) if (i >= b.q) best = Math.min(best, dp[i - b.q] + b.p); dp[i] = best; }
    return +dp[qty].toFixed(2);
  }

  function cachedResult(c) {
    return { session: { user: { id: c.userId }, access_token: null, offline: true }, profile: c.profile, business: c.business, platform: c.platform || null, offline: true };
  }

  // Returns { session, profile, business } or redirects to the sign-in page.
  // With no connection it falls back to the cached sign-in (result.offline === true).
  async function requireSession() {
    // After any logout the device stays "locked" until the password is entered again (online or offline).
    if (localStorage.getItem('dogo_locked') === '1') { await toSignIn('locked'); return null; }
    const saved = lsGet(CTX_KEY, null);
    const sessionUser = lsGet('sb-' + new URL(SUPABASE_URL).hostname.split('.')[0] + '-auth-token',null)?.user?.id;
    const cached = saved?.userId && (!sessionUser || sessionUser === saved.userId) &&
      saved.profile?.id===saved.userId && saved.profile.active!==false && saved.business?.active!==false &&
      saved.business?.id && saved.business.id===saved.profile.business_id ? saved : null;
    if (!isOnline() && saved) {
      if (!cached) { await toSignIn('locked'); return null; }
      return cachedResult(cached);
    }
    let session = null, sessErr = null;
    try { const r = await withTimeout(sb.auth.getSession(), cached ? 2500 : 15000); session = r.data && r.data.session; sessErr = r.error; } catch (e) { sessErr = e; }
    if (!session) {
      if (cached && (!isOnline() || isNetworkErr(sessErr))) return cachedResult(cached);
      await toSignIn('no_session', { err: sessErr && (sessErr.message || sessErr) }); return null;
    }
    // Same user as the remembered sign-in: show the page from the saved copy if the server is slow (2.5s),
    // and let the refresh finish quietly so the saved copy stays current.
    const load = (async () => {
      let { data: profile, error: pErr } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
      if (pErr) throw pErr;
      let adminList = null;
      // Platform admins (the Dogo owner) may have no tenant profile row at all: the sign-in page lets them in,
      // so the dashboard must too instead of signing them straight back out (that was the login <-> dashboard loop).
      if (!profile) {
        try {
          const r = await withTimeout(sb.functions.invoke('platform-switch-business', { body: { action: 'list' } }), 4000);
          if (r && r.data && !r.error && Array.isArray(r.data.businesses) && r.data.businesses.length) {
            adminList = r.data;
            const bid = r.data.active_business_id || r.data.businesses[0].id;
            profile = { id: session.user.id, email: session.user.email || '', business_id: bid, role: 'admin', full_name: (session.user.user_metadata && session.user.user_metadata.full_name) || 'Admin', active: true };
          }
        } catch (e) { if (isNetworkErr(e)) throw e; }
      }
      if (!profile) return { none: true };
      // Platform admins (the Dogo owner) can test any business: the server remembers which one is active.
      let platform = null, prof = profile, bizId = profile.business_id;
      try {
        const paKey = 'dogo_pa_' + session.user.id; const seen = lsGet(paKey, null);
        const isKnownPlatformOwner = String(session.user.email || '').trim().toLowerCase() === 'allenotiende@gmail.com';
        // Always re-check the owner's platform access with the server. A previous
        // negative result may have been cached before the account was corrected.
        if (isKnownPlatformOwner || !(seen && seen.pa === false && Date.now() - seen.t < 864e5)) {
          const r = await withTimeout(sb.functions.invoke('platform-switch-business', { body: { action: 'list' } }), 2500);
          if (r && r.data && !r.error && Array.isArray(r.data.businesses)) {
            platform = { ownId: profile.business_id, activeId: r.data.active_business_id || profile.business_id, businesses: r.data.businesses };
            const owner = await withTimeout(sb.rpc('dogo_is_primary_owner'), 2500);
            platform.isPrimaryOwner = !owner.error && owner.data === true;
            lsSet(paKey, { pa: true, t: Date.now() });
            if (platform.activeId !== profile.business_id) { bizId = platform.activeId; prof = Object.assign({}, profile, { business_id: bizId }); }
          } else lsSet(paKey, { pa: false, t: Date.now() });
        }
      } catch (e) {}
      const { data: business, error: businessError } = await sb.from('businesses').select('*').eq('id', bizId).maybeSingle();
      if (businessError) throw businessError;
      lsSet(CTX_KEY, { userId: session.user.id, profile: prof, business, platform, savedAt: Date.now() });
      return { session, profile: prof, business, platform };
    })();
    try {
      const out = (cached && cached.userId === session.user.id) ? await withTimeout(load, 2500) : await load;
      if (out.none) { await toSignIn('no_profile', { email: session.user && session.user.email }); return null; }
      return out;
    } catch (e) {
      load.catch(() => {});   // the slow refresh may still land later; ignore its failure
      if (cached && cached.userId === session.user.id && (isNetworkErr(e) || !isOnline())) return cachedResult(cached);
      throw e;
    }
  }

  // No valid session: clear the "use new UI" flag (prevents a redirect loop) and show the sign-in screen.
  function showAuthProblem(reason, detail) {
    try {
      const msg = {
        no_profile: 'You are signed in, but no staff profile / business was found for this account (' + ((detail && detail.email) || 'unknown email') + '). The dashboard cannot open without one.',
        no_session: 'The sign-in did not stick: the dashboard could not find a saved session after you signed in.'
      }[reason] || 'Sign-in could not be completed.';
      const keys = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^sb-|^dogo_(locked|new_ui_ok)/.test(k)) keys.push(k); } } catch (e) {}
      const info = [reason, detail && detail.err ? String(detail.err) : '', 'online=' + navigator.onLine, 'keys=' + keys.join(',')].filter(Boolean).join(' | ');
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.92);display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,sans-serif';
      d.innerHTML = '<div style="background:#fff;border-radius:16px;max-width:420px;padding:22px;color:#0f172a"><h3 style="margin:0 0 8px">Cannot open dashboard</h3><p style="margin:0 0 10px;font-size:14px;line-height:1.5"></p><code style="display:block;font-size:11px;background:#f1f5f9;padding:8px;border-radius:8px;word-break:break-all;margin-bottom:14px"></code><button style="width:100%;padding:12px;border:0;border-radius:10px;background:#16a34a;color:#fff;font-weight:700">Back to sign in</button></div>';
      d.querySelector('p').textContent = msg; d.querySelector('code').textContent = info;
      d.querySelector('button').onclick = async () => { try { sessionStorage.removeItem('dogo_bounce'); localStorage.removeItem('dogo_new_ui_ok'); await sb.auth.signOut({ scope: 'local' }); } catch (e) {} location.replace('index.html?signin=1'); };
      document.body.appendChild(d);
    } catch (e) { location.replace('index.html?signin=1'); }
  }
  async function toSignIn(reason, detail) {
    if (reason === 'no_profile') {
      localStorage.removeItem('dogo_new_ui_ok');
      location.replace('my-dogo.html');
      return;
    }
    // Loop guard: 2+ bounces to sign-in within 60s means something is wrong that signing in again cannot fix.
    // Show WHY on screen instead of redirecting forever.
    let cnt = 1;
    try {
      const n = JSON.parse(sessionStorage.getItem('dogo_bounce') || '{"n":0,"t":0}');
      cnt = (Date.now() - n.t < 60000) ? n.n + 1 : 1;
      sessionStorage.setItem('dogo_bounce', JSON.stringify({ n: cnt, t: Date.now() }));
    } catch (e) {}
    if (reason !== 'locked' && (cnt >= 2 || reason === 'no_profile')) { showAuthProblem(reason || 'no_session', detail); return; }
    if (!isOnline()) { location.replace('index.html?signin=1'); return; } // offline: keep the cached sign-in intact
    try { localStorage.removeItem('dogo_new_ui_ok'); await sb.auth.signOut({ scope: 'local' }); } catch (e) {}
    location.replace('index.html?signin=1');
  }
  async function logout() {
    try {
      localStorage.setItem('dogo_locked', '1');                // password required again, even offline
      localStorage.removeItem('dogo_new_ui_ok'); sessionStorage.removeItem('dogo_legacy');
      if (isOnline()) await sb.auth.signOut({ scope: 'local' });                 // offline: keep the session so unsynced sales can sync after the next sign-in
    } catch (e) {}
    location.replace('index.html?signin=1');
  }
  /* (cached sign-in details are kept after logout so the same user can sign back in offline;
     they are only ever restored after the password check) */

  function toast(msg) {
    let t = document.getElementById('dogoToast');
    if (!t) { t = document.createElement('div'); t.id = 'dogoToast'; t.className = 'dogo-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3200);
  }


  // Offline sales are scoped to the cashier and tenant. Their server-issued
  // grant and exact submission are retained until acknowledged or reconciled.
  const Offline = (function () {
    const k = (n, uid) => {
      if (!barCtx || !barCtx.profile || barCtx.profile.id !== uid || !barCtx.profile.business_id) throw new Error('Offline tenant context unavailable');
      return 'dogo_off_v2_' + n + '_' + encodeURIComponent(uid) + ':' + encodeURIComponent(barCtx.profile.business_id);
    };
    const queue = uid => lsGet(k('sales', uid), []);
    const failed = uid => lsGet(k('failed', uid), []);
    const saveQueue = (uid, q) => lsSet(k('sales', uid), q);
    const saveFailed = (uid, q) => lsSet(k('failed', uid), q);
    const shiftQ = uid => lsGet(k('shifts', uid), []);
    const saveShiftQ = (uid, q) => lsSet(k('shifts', uid), q);
    const prodQ = uid => lsGet(k('products', uid), []);
    const saveProdQ = (uid, q) => lsSet(k('products', uid), q);
    const prodFailed = uid => lsGet(k('prodfailed', uid), []);
    let syncing = false, lastError = '';

    function enqueueShift(uid, row) { const q = shiftQ(uid); q.push(row); return saveShiftQ(uid, q); }
    // Catalogue changes made offline: { op: 'insert'|'update', id, rec }. Inserts carry a client-made uuid,
    // so a retry after a dropped connection can never create the item twice.
    function enqueueProduct(uid, entry) { const q = prodQ(uid); q.push(entry); return saveProdQ(uid, q); }
    function enqueueSale(uid, entry) {
      const q=queue(uid), existing=q.find(row=>row.args.p_offline_uuid===entry.args.p_offline_uuid);
      if(existing)return JSON.stringify(existing.authorization)===JSON.stringify(entry.authorization);
      q.push(entry);
      return saveQueue(uid,q);
    }

    async function syncSales(ctx) {
      const uid = ctx && ctx.profile && ctx.profile.id;
      const pendingCount = () => (uid ? queue(uid).length + prodQ(uid).length : 0);
      if (!uid || syncing || !isOnline()) return { synced: 0, failed: 0, remaining: pendingCount() };
      // an offline-restored page may hold an expired token: try to refresh it before giving up
      let { data: { session } } = await sb.auth.getSession();
      if (!session) { try { const r = await sb.auth.refreshSession(); session = r.data && r.data.session; } catch (e) {} }
      if (!session || session.user.id !== ctx.session.user.id || barCtx !== ctx) { lastError = 'Sign in again (while online) to sync.'; refreshBar(); return { synced: 0, failed: 0, remaining: pendingCount() }; }
      if (syncing) return { synced: 0, failed: 0, remaining: pendingCount() };
      syncing = true; lastError = '';
      let synced = 0, rejected = 0;
      try {
        // 0) catalogue items added/edited offline go first, so offline sales can point at them
        let pq = prodQ(uid);
        while (pq.length && barCtx === ctx && localStorage.getItem('dogo_locked') !== '1') {
          const e = pq[0];
          let error;
          if (e.op === 'insert') {
            ({ error } = await sb.from('products').insert(Object.assign({ id: e.id }, e.rec)));
            if (error && error.code === '23505') error = null;   // already there from an earlier try
          } else {
            ({ error } = await sb.from('products').update(e.rec).eq('id', e.id));
          }
          if (error) {
            if (isNetworkErr(error) || !isOnline()) { lastError = 'Connection dropped - will retry.'; break; }
            const f = prodFailed(uid); f.push({ entry: e, reason: error.message, at: Date.now() }); lsSet(k('prodfailed', uid), f);
            lastError = 'Server rejected an item: ' + error.message; rejected++;
          } else synced++;
          pq = pq.slice(1); saveProdQ(uid, pq);
        }
        if (!pq.length) {
        // 1) shifts opened offline must exist on the server before the sales that point at them
        let sq = shiftQ(uid);
        while (sq.length && barCtx === ctx && localStorage.getItem('dogo_locked') !== '1') {
          const { error } = await sb.from('shift_sessions').insert(sq[0]);
          if (error && error.code !== '23505') {            // 23505 = already there from an earlier try: fine
            lastError = isNetworkErr(error) ? 'Connection dropped - will retry.' : 'Could not sync the shift: ' + error.message;
            break;
          }
          sq = sq.slice(1); saveShiftQ(uid, sq);
        }
        // 2) sales
        let q = sq.length ? [] : queue(uid);
        while (q.length && barCtx === ctx && localStorage.getItem('dogo_locked') !== '1') {
          const e = q[0];
          const { data, error, status } = e.authorization
            ? await sb.rpc('sync_authorized_offline_sale', e.authorization)
            : { error: { message: 'Legacy offline sale requires manual reconciliation.' } };
          if (error) {
            if (isNetworkErr(error) || !isOnline() || status===0 || status===401 || status===429 || status>=500 || ['PGRST202','PGRST301', 'PGRST303', '40001', '40P01', '57014'].includes(error.code)) {
              lastError = 'Could not sync yet. Reconnect or sign in again and retry.';
              break;
            }
            const f = failed(uid);
            if (!f.some(x => x.entry.args.p_offline_uuid === e.args.p_offline_uuid)) {
              f.push({ entry: e, reason: error.message, at: Date.now() });
              if (!saveFailed(uid, f)) { lastError = 'Storage is full. Sale retained in the queue.'; break; }
            }
            lastError = 'Server rejected a sale: ' + error.message;
            rejected++;
          } else {
            if(!data){lastError='Awaiting sale confirmation. Retry is safe.';break;}
            synced++;
            sb.functions.invoke('etims-submit', { body: { sale_id: data } }).catch(() => {});
          }
          // Merge with entries added while the request was in flight.
          q = queue(uid).filter(entry => entry.args.p_offline_uuid !== e.args.p_offline_uuid);
          if (!saveQueue(uid, q)) { lastError = 'Could not update the queue. Retry is safe.'; break; }
        }
        }
      } catch (err) { lastError = 'Sync error: ' + (err && err.message || err); }
      finally { syncing = false; }
      const remaining = queue(uid).length + prodQ(uid).length;
      window.dispatchEvent(new CustomEvent('dogo:synced', { detail: { synced, rejected, remaining } }));
      refreshBar();
      return { synced, failed: rejected, remaining };
    }

    // Thin status strip: shows when offline and how many sales are waiting to sync.
    let barCtx = null, bar = null;
    function legacyCount(ctx) {
      if(!ctx?.profile?.id) return 0;
      return ['sales','shifts','products','failed','prodfailed'].reduce((n,name)=>{const rows=lsGet('dogo_off_'+name+'_'+ctx.profile.id,[]);return n+(Array.isArray(rows)?rows.length:0);},0);
    }
    function showRecovery(ctx) {
      if(ctx!==barCtx || localStorage.getItem('dogo_locked')==='1') return;
      recoverLegacy(ctx); refreshBar();
      const count=legacyCount(ctx);
      alert(count ? count+' legacy records remain on this device. Ownership is unverified or belongs to another business. Contact your administrator for reconciliation. No records were deleted or reassigned.' : 'No unresolved legacy records remain.');
    }
    function refreshBar() {
      if (!barCtx) return;
      const uid = barCtx.profile.id, n = queue(uid).length, np = prodQ(uid).length, bad = failed(uid).length, off = !isOnline();
      const sh = shiftQ(uid).length, legacy=legacyCount(barCtx);
      if (!off && !n && !np && !bad && !sh && !legacy) { if (bar) bar.style.display = 'none'; return; }
      if (!bar) {
        bar = document.createElement('button');
        bar.type = 'button';
        bar.className = 'dogo-sync-status';
        bar.ariaLive = 'polite';
        // Text can wrap with more than one queue, zoom, or a narrow phone.
        if (window.ResizeObserver) {
          new ResizeObserver(() => {
            document.body.style.setProperty('--dogo-sync-height', bar.offsetHeight + 'px');
          }).observe(bar);
        }
        bar.onclick = () => { if(legacyCount(barCtx)) return showRecovery(barCtx); if (!isOnline()) return toast('Still offline - it will sync when you reconnect.');
          syncSales(barCtx).then(r => toast(r.failed || failed(barCtx.profile.id).length ? 'Some sales need reconciliation. Check with your admin.' : r.remaining ? (lastError || (r.remaining + ' sale(s) still waiting.')) : 'All sales synced.')); };
        document.body.appendChild(bar);
      }
      bar.style.display = 'block';
      bar.style.background = off ? '#fff7df' : (bad ? '#fee2e2' : 'var(--dogo-brand-forest)');
      bar.disabled = off && !legacy;
      bar.style.color = off ? '#92400e' : (bad ? '#991b1b' : 'white');
      bar.textContent = legacy ? legacy+' legacy records need review — tap for recovery details.' : (off ? 'Offline mode' : '')
        + (np ? (off ? ' ' : '') + np + ' catalogue change' + (np === 1 ? '' : 's') + ' waiting to sync' + (off ? '.' : ' — tap to sync now.') : '')
        + (sh && !n ? (off ? ' ' : '') + 'Shift waiting to sync' + (off ? '.' : ' - tap to sync now.') : '')
        + (n ? (off ? ' ' : '') + n + ' sale' + (n === 1 ? '' : 's') + ' waiting to sync' + (off ? '.' : ' — tap to sync now.') : '')
        + (!off && lastError && (n || sh) ? ' ' + lastError : '')
        + (bad ? ' ' + bad + ' offline sale' + (bad === 1 ? ' was' : 's were') + ' rejected by the server (see Reports/ask Admin).' : '');
    }
    // Never infer ownership from the currently selected business. Only recover explicitly tagged rows.
    function recoverLegacy(ctx) {
      const uid=ctx.profile.id, bid=ctx.profile.business_id;
      for(const name of ['sales','shifts','products','failed','prodfailed']) {
        const oldKey='dogo_off_'+name+'_'+uid, newKey=k(name,uid);
        const old=lsGet(oldKey,[]);
        if(!Array.isArray(old)||!old.length) continue;
        const current=lsGet(newKey,[]);
        if(!Array.isArray(current)) continue;
        const owned=old.filter(row=>{
          const e=row?.entry || row;
          const owner=e?.args?.p_business_id || e?.rec?.business_id || e?.business_id;
          return owner===bid;
        });
        if(!owned.length) continue;
        // Retain the original until the new queue is durably written. Deduplicate retries.
        const seen=new Set(current.map(x=>JSON.stringify(x)));
        const merged=current.slice();
        for(const row of owned){const key=JSON.stringify(row);if(!seen.has(key)){merged.push(row);seen.add(key);}}
        if(lsSet(newKey,merged)) lsSet(oldKey,old.filter(row=>!owned.includes(row)));
      }
    }
    function watch(ctx) {
      barCtx = ctx; recoverLegacy(ctx); refreshBar();
      window.addEventListener('online', () => { refreshBar(); retryPending(); });
      window.addEventListener('offline', refreshBar);
      // A server or token refresh can recover without a browser online event.
      const retryPending = () => {
        if (barCtx===ctx && isOnline() && !syncing && localStorage.getItem('dogo_locked')!=='1' &&
            (queue(ctx.profile.id).length || shiftQ(ctx.profile.id).length || prodQ(ctx.profile.id).length)) {
          syncSales(ctx).catch(()=>{lastError='Waiting to retry sync.';refreshBar();});
        }
      };
      window.addEventListener('focus',retryPending);
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)retryPending();});
      window.setInterval(retryPending,30000);
      retryPending();
    }
    return { isOnline, isNetworkErr, lsGet, lsSet, queue, failed, enqueueSale, enqueueProduct, productQueue: prodQ, enqueueShift, shiftQueue: shiftQ, syncSales, watch, refreshBar,
      // cached read-only data (products, customers, current shift...) so pages can open offline
      cacheGet: (name, uid) => lsGet(k('cache_' + name, uid), null),
      cacheSet: (name, uid, v) => lsSet(k('cache_' + name, uid), v) };
  })();

  // Platform admin: switch to another business (or back, with null). The page reloads on the new business.
  async function platformSwitch(id) {
    try {
      const r = await sb.functions.invoke('platform-switch-business', { body: id ? { action: 'switch', business_id: id } : { action: 'clear' } });
      if (r.error || (r.data && r.data.error)) { toast('Could not switch: ' + ((r.data && r.data.error) || r.error.message || 'try again')); return; }
      try { localStorage.removeItem(CTX_KEY); sessionStorage.removeItem('dogo_phone_ask'); } catch (e) {}
      location.reload();
    } catch (e) { toast('Could not switch business'); }
  }

  function renderWorkspace(active, ctx) {
    const name = ctx.business && ctx.business.name;
    ctx.businessId = ctx.profile && ctx.profile.business_id;
    ctx.isAdmin = !!(ctx.profile && ctx.profile.role === 'admin');
    const rawType = (ctx.business && ctx.business.business_type || '').toLowerCase();
    ctx.isHotelOrRestaurant = rawType.includes('hotel') || rawType.includes('restaurant');
    DogoShell.render({ active, businessName: name, onLogout: logout, showTables: ctx.isHotelOrRestaurant, businessType: ctx.business && ctx.business.business_type, userName: (ctx.profile && (ctx.profile.full_name || ctx.profile.name)) || (ctx.session && ctx.session.user && ctx.session.user.email) || name, roleLabel: ctx.isAdmin ? 'Owner / Admin' : ((ctx.profile && ctx.profile.role) || 'Staff'), isAdmin: ctx.isAdmin, role: ctx.profile && ctx.profile.role, themeColor: ctx.business && ctx.business.theme_color, logoUrl: ctx.business && ctx.business.logo_url, platform: ctx.platform, onSwitch: platformSwitch, avatarUrl: ctx.profile && ctx.profile.avatar_url });
    const sub = document.getElementById('bizName'); if (sub && name) sub.textContent = name;
  }

  // Common page start-up: renders header/nav, enforces login, returns context.
  async function boot(active, opts) {
    opts = opts || {};
    try { sessionStorage.removeItem('dogo_legacy'); } catch (e) {}
    DogoShell.render({ active, businessName: 'Dogo POS', role: 'teller', onLogout: logout });
    const ctx = await requireSession();
    if (!ctx) return null;
    renderWorkspace(active, ctx);
    const managerPages = new Set(['reports','purchases','expenses','fixedassets','loans','equity']);
    if (managerPages.has(active) && !['admin','manager'].includes(ctx.profile?.role)) {
      document.querySelector('main').textContent = 'This page requires a business manager or admin.';
      return null;
    }
    if (opts.adminOnly && !ctx.isAdmin) {
      document.querySelector('main').innerHTML = '<div class="dogo-card"><div class="dogo-card__empty">This page is for the business Admin only.</div></div>';
      return null;
    }
    Offline.watch(ctx);
    // Ask existing shop owners (once per session) for a contact number so the Dogo team can reach them.
    try {
      if (ctx.isAdmin && ctx.business && 'owner_phone' in ctx.business && !ctx.business.owner_phone && isOnline() && !sessionStorage.getItem('dogo_phone_ask')) {
        const main = document.querySelector('main');
        if (main) {
          const bar = document.createElement('div');
          bar.style.cssText = 'margin:0 0 12px;padding:10px 12px;border-radius:12px;background:#f0fdf4;border:1px solid #bbf7d0;color:#14532d;display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:13px';
          bar.innerHTML = '<span style="flex:1;min-width:200px">📱 Add your phone / WhatsApp number so the Dogo team can help you quickly.</span>' +
            '<input type="tel" placeholder="0712 345 678" style="padding:7px 9px;border:1px solid #86efac;border-radius:8px;width:150px">' +
            '<button style="padding:7px 12px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:700;cursor:pointer">Save</button>' +
            '<button style="padding:7px 10px;border:0;background:none;color:#166534;cursor:pointer" aria-label="Dismiss">✕</button>';
          const [inp, save, x] = bar.querySelectorAll('input,button');
          x.onclick = () => { sessionStorage.setItem('dogo_phone_ask', '1'); bar.remove(); };
          save.onclick = async () => {
            if (inp.value.replace(/\D/g, '').length < 9) { inp.style.borderColor = '#dc2626'; return; }
            const { error } = await sb.rpc('set_my_contact', { p_phone: inp.value.trim() });
            if (error) { inp.style.borderColor = '#dc2626'; return; }
            sessionStorage.setItem('dogo_phone_ask', '1'); bar.innerHTML = '✅ Thanks — saved.'; setTimeout(() => bar.remove(), 2500);
          };
          main.insertBefore(bar, main.firstChild);
        }
      }
    } catch (e) {}
    // 3-day warning / expired lock screen (assets/js/subscription-guard.js). Never blocks page start-up.
    try {
      if (window.DogoSubGuard && ctx.businessId) {
        window.DogoSubGuard.check(sb, { key: ctx.businessId, isAdmin: ctx.isAdmin, onLogout: logout }).catch(function () {});
      }
    } catch (e) {}
    return ctx;
  }

  // Download rows (array of arrays) as a CSV file.
  function downloadCSV(filename, rows) {
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const blob = new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // Mirrors PLAN_FEATURES in index.html — kept in sync manually (small, rarely-changed
  // table). This is a friendly pre-check only; the real, unbypassable limit lives in
  // the database (supabase/migrations/20260930_subscription_enforcement.sql), so even
  // if this drifts or a request skips this check entirely, the database still refuses
  // an insert that goes over plan.
  const PLAN_LIMITS = {
    'Free':          { maxUsers: 1,      maxBranches: 1, maxProducts: 20,       name: 'Free (Starter)' },
    'Core':          { maxUsers: 3,      maxBranches: 1, maxProducts: Infinity, name: 'Core POS (1 Branch)' },
    'Core Group':    { maxUsers: Infinity, maxBranches: 5, maxProducts: Infinity, name: 'Core Group (Up to 5 Branches)' },
    'Control':       { maxUsers: 6,      maxBranches: 3, maxProducts: Infinity, name: 'Control POS (1 Branch)' },
    'Control Group': { maxUsers: Infinity, maxBranches: Infinity, maxProducts: Infinity, name: 'Control Group (Up to 5 Branches)' }
  };
  // Admin-edited limits (plan_definitions table). Cached copy applies instantly; a background
  // fetch refreshes it for next time. Falls back to the table above if never loaded.
  function applyPlanCatalog(rows) {
    (rows || []).forEach(r => {
      if (!PLAN_LIMITS[r.plan]) return;
      PLAN_LIMITS[r.plan] = {
        maxUsers: r.max_tellers === null ? Infinity : r.max_tellers + 1,
        maxBranches: r.max_branches === null ? Infinity : r.max_branches,
        maxProducts: r.max_products === null ? Infinity : r.max_products,
        name: r.display_name
      };
    });
  }
  try { applyPlanCatalog(JSON.parse(localStorage.getItem('dogo_plan_defs_v2') || 'null')); } catch (e) {}
  try {
    fetch(SUPABASE_URL + '/rest/v1/plan_definitions?select=*&order=sort_order', { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY } })
      .then(r => r.ok ? r.json() : null)
      .then(rows => { if (Array.isArray(rows) && rows.length) { localStorage.setItem('dogo_plan_defs_v2', JSON.stringify(rows)); applyPlanCatalog(rows); } })
      .catch(() => {});
  } catch (e) {}
  function planKeyFor(business) {
    const raw = (business && business.subscription_plan) || 'Free';
    if (/control.*group/i.test(raw)) return 'Control Group';
    if (/control/i.test(raw)) return 'Control';
    if (/core.*group/i.test(raw)) return 'Core Group';
    if (/core/i.test(raw)) return 'Core';
    return 'Free';
  }
  // Plan limits plus the business's own add-ons (businesses.extra_tellers / extra_branches / extra_products, set by the
  // platform admin in the Admin Console). Unlimited stays unlimited. maxUsers counts the owner, so extra tellers add directly.
  function planLimitsFor(business) {
    const key = planKeyFor(business), base = PLAN_LIMITS[key];
    const add = (v, extra) => (Number.isFinite(v) ? v + Math.max(0, Number(extra) || 0) : v);
    return Object.assign({ key }, base, {
      maxUsers: add(base.maxUsers, business && business.extra_tellers),
      maxBranches: add(base.maxBranches, business && business.extra_branches),
      maxProducts: add(base.maxProducts, business && business.extra_products)
    });
  }

  // The Express payments API requires a signed-in session. Pages that call it add these headers.
  async function apiAuthHeaders(extra) {
    const { data: { session } } = await sb.auth.getSession();
    const h = Object.assign({}, extra || {});
    if (session && session.access_token) h.Authorization = 'Bearer ' + session.access_token;
    return h;
  }

  const paymentApiBase = (location.protocol === 'app:' && location.hostname === 'dogo') ||
    (location.protocol === 'https:' && location.hostname === 'dogo-pos.app') ? 'https://dogopos.co.ke' :
    ['https:', 'http:'].includes(location.protocol) &&
    ['dogopos.co.ke', 'www.dogopos.co.ke', 'localhost', '127.0.0.1'].includes(location.hostname) ? '' : null;

  async function paymentApi(path, { method = 'GET', body, key } = {}) {
    if (paymentApiBase === null) throw new Error('Payment API unavailable on this origin.');
    const headers = await apiAuthHeaders({
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {})
    });
    const response = await fetch(paymentApiBase + '/api/payments' + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json().catch(()=>{throw Object.assign(new Error('Invalid payment API response'),{status:response.status,invalidResponse:true});});
    if (!response.ok || !result.success) {
      const error = new Error(result.error || 'Payment API request failed.');
      error.status = response.status;
      error.attemptRejected = result.attempt_rejected === true;
      throw error;
    }
    return result;
  }

  async function initiatePayment(scope, body) {
    const key = await window.DogoPaymentAttempt.reserve(localStorage, scope, body);
    try {
      const recovered = await paymentApi('/recover/' + encodeURIComponent(key));
      return { id: recovered.data.id, checkoutUrl: recovered.data.authorization_url };
    } catch (error) {
      if (error.status !== 404 && error.status !== 400) throw error;
    }
    try {
      const result = await paymentApi('/initiate', { method: 'POST', body, key });
      return { id: result.payment_request_id, checkoutUrl: result.authorization_url };
    } catch (error) {
      if (error.attemptRejected) window.DogoPaymentAttempt.clear(localStorage, scope, key);
      throw error;
    }
  }

  async function retrievePaymentSale(paymentId, shiftId) {
    const result = await paymentApi('/finalize/' + encodeURIComponent(paymentId), { method: 'POST', body: { shiftId } });
    const [{ data: sale, error }, { data: items, error: itemError }] = await Promise.all([
      sb.from('sales').select('id,receipt_no,total,subtotal_excl_vat,vat_total').eq('id', result.id).single(),
      sb.from('sale_items').select('*').eq('sale_id', result.id)
    ]);
    if (error || itemError) throw new Error('Sale recorded. Retry to retrieve the receipt.');
    sb.functions.invoke('etims-submit', { body: { sale_id: sale.id } }).catch(() => {});
    return { id: sale.id, receipt: sale.receipt_no, grand: sale.total, sub: sale.subtotal_excl_vat, vat: sale.vat_total, items };
  }

  // Tells other open tabs/windows on this device (e.g. the till) that stock or items changed, so they refresh at once.
  const notifyProductsChanged = () => { try { localStorage.setItem('dogo_products_changed', String(Date.now())); } catch (e) {} };
  /* Stock value. Uses what the stock cost you (products.cost) once buying prices exist; until at
     least one product has one it falls back to selling price so the number is never silently 0.
     missing = items in stock that still have no buying price. */
  function stockValue(products) {
    const live = (products || []).filter(p => !p.archived);
    const hasCost = p => p.cost !== null && p.cost !== undefined && p.cost !== '' && Number.isFinite(Number(p.cost));
    const costed = live.filter(hasCost);
    if (!costed.length) {
      return { basis: 'price', missing: live.filter(p => Number(p.stock) > 0).length,
               value: live.reduce((a, p) => a + Math.max(0, Number(p.stock || 0)) * Number(p.price || 0), 0) };
    }
    return { basis: 'cost', missing: live.filter(p => Number(p.stock) > 0 && !hasCost(p)).length,
             value: costed.reduce((a, p) => a + Math.max(0, Number(p.stock || 0)) * Number(p.cost), 0) };
  }
  /* ---- Last-seen heartbeat: lets the platform admin see when each business last used the app ---- */
  function seenPlatform() {
    try {
      if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) return /android/i.test(navigator.userAgent) ? 'android' : 'ios';
      if (/electron/i.test(navigator.userAgent)) return 'windows';
    } catch (e) {}
    return 'web';
  }
  let lastBeat = 0;
  async function beat(force) {
    if (document.visibilityState === 'hidden' || !isOnline()) return;
    if (!force && Date.now() - lastBeat < 4 * 60 * 1000) return;
    try {
      const { data } = await sb.auth.getSession();
      if (!data || !data.session) return;
      lastBeat = Date.now();
      await sb.rpc('touch_last_seen', { p_platform: seenPlatform() });
    } catch (e) { /* offline or not signed in: ignore */ }
  }
  setTimeout(() => beat(true), 2500);
  setInterval(() => beat(false), 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') beat(false); });
  window.addEventListener('online', () => beat(true));

  window.DogoData = { renderWorkspace, withTimeout, platformSwitch, notifyProductsChanged, stockValue, bundleTotal, Offline, isOnline, sb, kes, esc, requireSession, logout, toast, boot, downloadCSV, planLimitsFor, apiAuthHeaders, paymentApiBase, paymentApi, initiatePayment, retrievePaymentSale };
})();
