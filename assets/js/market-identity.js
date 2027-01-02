window.marketIdentity = (async () => {
  const auth = window.supabase?.createClient('https://uzwomzkzqrpiumtnniik.supabase.co', 'sb_publishable_wt1aY_uj1ZR4z5RqIgDZQw_qYNoCl7D').auth;
  const session = await auth?.getSession().catch(() => null);
  const user = session?.data?.session?.user;
  const id = user && !user.is_anonymous && user.email_confirmed_at ? user.id : null;
  auth?.onAuthStateChange((event, current) => {
    if ((current?.user.id || null) !== (user?.id || null)) location.reload();
  });
  function requireAccount() {
    if (id) return true;
    location.assign('my-dogo.html?next=market');
    return false;
  }
  async function headers() {
    const {data} = await auth.getSession();
    if (!id || data.session?.user.id !== id) throw Error('Sign in again.');
    return {'Content-Type':'application/json', Authorization:'Bearer '+data.session.access_token};
  }
  const native=(location.protocol==='app:' && location.hostname==='dogo') ||
    (location.protocol==='https:' && location.hostname==='dogo-pos.app');
  return {id, requireAccount, headers, apiBase:native?'https://dogopos.co.ke':''};
})();
