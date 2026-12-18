/* LectureCast install button.
   Android/Chrome: shows an "Install app" button that opens the install prompt.
   iPhone/Safari: shows steps for Share > Add to Home Screen.
   Hidden when the app is already installed. */
(function () {
  'use strict';

  var deferred = null;
  var KEY = 'lcInstallDismissed';

  function installed() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
           window.navigator.standalone === true;
  }

  function dismissedRecently() {
    try {
      var t = parseInt(localStorage.getItem(KEY) || '0', 10);
      return t && (Date.now() - t) < 3 * 24 * 3600 * 1000;
    } catch (e) { return false; }
  }

  function isIOS() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  }

  function installFromProfile() {
    if (installed()) {
      if (window.Toast) Toast.info('LectureCast is already installed on this device.');
      return Promise.resolve({ outcome: 'installed' });
    }
    if (deferred) {
      var installEvent = deferred;
      deferred = null;
      return installEvent.prompt().then(function () { return installEvent.userChoice; }).then(function (choice) {
        hide();
        return choice;
      });
    }
    var ua = navigator.userAgent || '';
    var instructions = isIOS()
      ? 'In Safari, tap Share, then choose “Add to Home Screen”.'
      : (/android/i.test(ua)
          ? 'In Chrome, open the browser menu and choose “Install app” or “Add to Home screen”.'
          : 'Open your browser menu and choose “Install LectureCast” or “Install this site as an app”, if available.');
    if (window.Toast) Toast.info(instructions, 6000);
    else window.alert(instructions);
    return Promise.resolve({ outcome: 'instructions' });
  }

  function style() {
    if (document.getElementById('lc-install-style')) return;
    var s = document.createElement('style');
    s.id = 'lc-install-style';
    s.textContent =
      '#lcInstall{position:fixed;left:12px;right:12px;bottom:84px;z-index:9998;display:flex;align-items:center;gap:10px;' +
      'padding:12px 14px;border-radius:14px;background:#0a7ea4;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.25);font:500 14px/1.3 system-ui,sans-serif}' +
      '#lcInstall img{width:36px;height:36px;border-radius:9px}' +
      '#lcInstall .t{flex:1}#lcInstall .t small{display:block;font-weight:400;opacity:.9;font-size:12px;margin-top:2px}' +
      '#lcInstall button{border:0;border-radius:10px;padding:9px 14px;font:600 14px system-ui,sans-serif;cursor:pointer}' +
      '#lcInstallGo{background:#fff;color:#0a7ea4}#lcInstallX{background:transparent;color:#fff;padding:9px 6px;font-size:18px}';
    document.head.appendChild(s);
  }

  function hide() {
    var el = document.getElementById('lcInstall');
    if (el) el.remove();
  }

  function dismiss() {
    try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
    hide();
  }

  function show(message, actionLabel, action) {
    if (installed() || dismissedRecently() || document.getElementById('lcInstall')) return;
    style();
    var el = document.createElement('div');
    el.id = 'lcInstall';
    el.innerHTML =
      '<img src="icons/icon-192.png" alt="">' +
      '<div class="t">Install LectureCast<small>' + message + '</small></div>' +
      (actionLabel ? '<button id="lcInstallGo" type="button">' + actionLabel + '</button>' : '') +
      '<button id="lcInstallX" type="button" aria-label="Dismiss">&#10005;</button>';
    document.body.appendChild(el);
    var go = document.getElementById('lcInstallGo');
    if (go) go.addEventListener('click', action);
    document.getElementById('lcInstallX').addEventListener('click', dismiss);
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferred = event;
    show('Open it like a normal app from your home screen.', 'Install', function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.then(function () { deferred = null; hide(); });
    });
  });

  window.addEventListener('appinstalled', function () { deferred = null; hide(); });

  window.addEventListener('load', function () {
    if (installed()) return;
    if (isIOS()) {
      show('Tap the Share button, then "Add to Home Screen".', '', null);
    }
  });

  // Manual trigger for a button of your own: LectureCastInstall.prompt()
  window.LectureCastInstall = {
    canInstall: function () { return !!deferred; },
    isInstalled: installed,
    installFromProfile: installFromProfile,
    prompt: function () {
      if (deferred) { deferred.prompt(); return deferred.userChoice; }
      return Promise.resolve(null);
    }
  };
})();
