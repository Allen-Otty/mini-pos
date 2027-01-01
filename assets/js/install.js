(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const native = window.Capacitor?.isNativePlatform?.();
  const android = native || /Android/i.test(navigator.userAgent);
  const desktopApp = /electron/i.test(navigator.userAgent);
  const back = document.querySelector('a.back');
  if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) {
    back.onclick = event => { event.preventDefault(); history.back(); };
  }
  if (native && window.Capacitor.Plugins?.AppUpdater?.getUpdateStatus) {
    $('downloads').hidden = $('webApp').hidden = $('intro').hidden = true;
    $('nativeUpdate').hidden = false;
    document.querySelector('h1').textContent = 'Update Dogo POS';
    androidUpdate(window.Capacitor.Plugins.AppUpdater);
    return;
  }

  if (!android) $('intro').hidden = true;
  if (desktopApp) $('android').hidden = true;
  if (native || desktopApp || matchMedia('(display-mode: standalone)').matches || navigator.standalone) {
    $('webApp').hidden = true;
    return;
  }
  if (android) $('webApp').after($('windows'));
  $('downloadApk').onclick = () => { $('finishInstall').open = true; };
  const web = $('installWeb');
  const status = $('webStatus');
  let promptEvent, installed = false;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    promptEvent = event;
    if (android) $('downloadApk').after($('webApp'));
    web.hidden = false;
    status.textContent = 'Use the browser version on your home screen. It won’t update your APK.';
  });
  web.onclick = async () => {
    if (!promptEvent) return;
    const event = promptEvent;
    promptEvent = null;
    web.hidden = true;
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === 'accepted') {
        if (!installed) status.textContent = 'Installation requested. Check your device’s app list.';
        return;
      }
    } catch (_) {}
    status.textContent = 'To try again, use Install app or Add to Home screen in your browser menu.';
  };
  window.addEventListener('appinstalled', () => {
    installed = true;
    web.hidden = true;
    promptEvent = null;
    status.textContent = 'Web app installed. Open Dogo POS from your device’s app list.';
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});

  function androidUpdate(updater) {
    const message = $('updateStatus');
    const button = $('updateAction');
    let timer;
    function show(text, label, action) {
      clearTimeout(timer);
      message.textContent = text;
      button.hidden = !action;
      button.textContent = label || '';
      button.disabled = false;
      button.onclick = action ? () => run(action) : null;
    }
    async function run(action) {
      clearTimeout(timer);
      button.disabled = true;
      try { await action(); }
      catch (error) {
        show(error.message || 'Could not check the update. Try again.', 'Check again', check);
      }
    }
    async function install() {
      const result = await updater.installUpdate();
      show(result.state === 'permission'
        ? 'Allow installs from Dogo POS in Android Settings and return here to finish.'
        : 'Confirm Update in Android. If you cancelled, you can open the installer again.',
        'Install update', install);
    }
    async function download() {
      show('Starting download…');
      await updater.downloadUpdate();
      await check();
    }
    async function check() {
      const {state, percent} = await updater.getUpdateStatus();
      if (state === 'ready') {
        show('Your update is downloaded and verified. Android will ask you to confirm.', 'Install update', install);
      } else if (state === 'downloading' || state === 'paused') {
        const progress = Number.isFinite(percent) ? ' (' + percent + '%)' : '';
        show((state === 'paused' ? 'Waiting for Android to resume' : 'Downloading update') + progress +
          '. You can return here from More.');
        timer = setTimeout(() => run(check), 2000);
      } else if (state === 'failed') {
        show('The download failed or could not be verified. Keep your existing app installed.', 'Retry download', download);
      } else {
        const response = await fetch(window.DOGO_UPDATE.base + 'assets/js/app-version.js?t=' + Date.now(),
          {cache:'no-store',signal:AbortSignal.timeout(12000)});
        const latest = response.ok && (await response.text()).match(/DOGO_BUILD\s*=\s*(\d+)/);
        if (!latest) throw new Error('Could not verify the latest release.');
        if (Number(latest[1]) > window.DOGO_BUILD) {
          if (state === 'current') show('The new installer is still being released. Try again shortly.', 'Retry download', download);
          else show('A newer version of Dogo POS is available.', 'Download update', download);
        } else show('You have the latest version of Dogo POS.', 'Check again', check);
      }
    }
    window.addEventListener('pageshow', event => { if (event.persisted) run(check); });
    window.addEventListener('pagehide', () => clearTimeout(timer));
    run(check);
  }
})();
