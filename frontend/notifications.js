
/* LectureCast notification inbox + FCM web-push registration.
   Set window.LC_FCM_VAPID_KEY to the public Web Push certificate key before enabling push. */
(function () {
  'use strict';
  if (window.LectureCastNotifications) return;

  var API = '/api/notifications';
  var styleId = 'lc-notifications-style';
  var panelId = 'lc-notifications-panel';

  function addStyles() {
    if (document.getElementById(styleId)) return;
    var style = document.createElement('style');
    style.id = styleId;
    style.textContent = '#lc-notifications-panel{position:fixed;z-index:9999;top:68px;right:12px;width:min(390px,calc(100vw - 24px));max-height:min(70vh,560px);overflow:auto;background:var(--surface,#fff);color:var(--text,#17202a);border:1px solid var(--border,#e5e7eb);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.18)}.lc-n-head{position:sticky;top:0;background:inherit;display:flex;justify-content:space-between;align-items:center;padding:14px 16px;border-bottom:1px solid var(--border,#e5e7eb)}.lc-n-list{padding:6px 12px}.lc-n-item{display:block;width:100%;text-align:left;padding:12px 8px;border:0;border-bottom:1px solid var(--border,#e5e7eb);background:transparent;color:inherit;cursor:pointer}.lc-n-item.unread{background:rgba(34,197,94,.08)}.lc-n-title{font-weight:700;font-size:14px}.lc-n-body{font-size:13px;opacity:.82;margin-top:4px}.lc-n-meta{font-size:11px;opacity:.6;margin-top:6px}.lc-n-actions{display:flex;gap:10px;align-items:center}.lc-n-link{border:0;background:none;color:var(--primary,#16a34a);font-size:12px;font-weight:700;cursor:pointer}.lc-n-empty{padding:28px 16px;text-align:center;opacity:.7;font-size:13px}.lc-n-enable{margin:10px 12px;padding:10px 12px;border-radius:9px;background:rgba(34,197,94,.1);font-size:12px}.lc-n-enable button{margin-left:8px;border:0;background:var(--primary,#16a34a);color:white;border-radius:7px;padding:7px 10px}.lc-n-set{padding:6px 14px 12px}.lc-n-set h4{margin:8px 0 6px;font-size:13px}.lc-n-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--border,#e5e7eb)}.lc-n-row small{display:block;opacity:.65;font-size:11px;margin-top:2px}.lc-n-row strong{font-size:13px}.lc-n-sw{appearance:none;-webkit-appearance:none;width:42px;height:24px;border-radius:12px;background:#cbd5e1;position:relative;flex-shrink:0;cursor:pointer;border:0;transition:background .15s}.lc-n-sw::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}.lc-n-sw:checked{background:var(--primary,#0a7ea4)}.lc-n-sw:checked::after{left:21px}.lc-n-sw:disabled{opacity:.6}#notifBtn{position:relative}#notifDot:not(.hidden){display:block;width:8px;height:8px;border-radius:50%;background:#ef4444;position:absolute;right:7px;top:7px}';
    document.head.appendChild(style);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  function auth() {
    return window.LectureCastFirebase &&
      window.LectureCastFirebase.auth;
  }

  function currentUser() {
    return auth() && auth().currentUser;
  }

  async function idToken() {
    var user = currentUser();
    if (!user) throw new Error('Please sign in to view notifications.');
    return user.getIdToken();
  }

  async function api(path, options) {
    var token = await idToken();
    var response = await fetch(API + path, Object.assign({
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json'
      }
    }, options || {}));

    var result = await response.json().catch(function () {
      return {};
    });

    if (!response.ok || result.success === false) {
      throw new Error(result.message || 'Notification request failed.');
    }

    return result.data || {};
  }

  async function setAppEnabled(enabled) {
    var token = await idToken();
    var response = await fetch('/api/users/preferences', {
      method: 'PUT',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ notifications: !!enabled })
    });
    var result = await response.json().catch(function () { return {}; });
    if (!response.ok || result.success === false) {
      throw new Error(result.message || 'Could not update notification preference.');
    }
    return result;
  }

  function setUnread(count) {
    var dot = document.getElementById('notifDot');
    if (!dot) return;

    dot.classList.toggle('hidden', !count);
    dot.setAttribute(
      'aria-label',
      count ? count + ' unread notifications' : 'No unread notifications'
    );
  }

  function ensurePanel() {
    var panel = document.getElementById(panelId);
    if (panel) return panel;

    panel = document.createElement('section');
    panel.id = panelId;
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Notifications');

    panel.innerHTML =
      '<div class="lc-n-head">' +
        '<strong>Notifications</strong>' +
        '<div class="lc-n-actions">' +
          '<button class="lc-n-link" data-lc-action="settings">Settings</button>' +
          '<button class="lc-n-link" data-lc-action="read-all">Mark all read</button>' +
          '<button class="lc-n-link" data-lc-action="close" aria-label="Close notifications">Close</button>' +
        '</div>' +
      '</div>' +
      '<div class="lc-n-enable" id="lc-push-prompt" hidden>' +
        'Enable push notifications on this device ' +
        '<button type="button" data-lc-action="enable-push">Enable</button>' +
      '</div>' +
      '<div class="lc-n-set" id="lc-n-set" hidden></div>' +
      '<div class="lc-n-list" id="lc-n-list">' +
        '<div class="lc-n-empty">Loading notifications…</div>' +
      '</div>';

    document.body.appendChild(panel);
    panel.addEventListener('click', handlePanelClick);
    return panel;
  }

  function timeLabel(value) {
    if (!value) return '';
    var date = new Date(value);
    return isNaN(date.getTime()) ? '' : date.toLocaleString();
  }

  async function load() {
    var panel = ensurePanel();
    var list = panel.querySelector('#lc-n-list');
    var setBox = panel.querySelector('#lc-n-set');
    if (setBox) setBox.hidden = true;
    list.hidden = false;

    list.innerHTML =
      '<div class="lc-n-empty">Loading notifications…</div>';

    try {
      var data = await api('?limit=40');
      setUnread(data.unreadCount || 0);

      if (!data.notifications || !data.notifications.length) {
        list.innerHTML =
          '<div class="lc-n-empty">You have no notifications yet.</div>';
      } else {
        list.innerHTML = data.notifications.map(function (n) {
          return '<button class="lc-n-item ' +
            (n.read ? '' : 'unread') +
            '" data-lc-notification="' + escapeHtml(n.id) +
            '" data-lc-link="' + escapeHtml(n.link || '') + '">' +
              '<div class="lc-n-title">' + escapeHtml(n.title) + '</div>' +
              '<div class="lc-n-body">' + escapeHtml(n.body) + '</div>' +
              '<div class="lc-n-meta">' +
                escapeHtml(timeLabel(n.createdAt)) +
              '</div>' +
            '</button>';
        }).join('');
      }

      var prompt = panel.querySelector('#lc-push-prompt');
      if (prompt) {
        prompt.hidden = !(window.Notification &&
          Notification.permission !== 'granted');
      }
    } catch (error) {
      console.error('[Notifications] load failed:', error);
      list.innerHTML =
        '<div class="lc-n-empty">' +
          'Notifications are temporarily unavailable. Please try again.' +
        '</div>';
    }
  }

  async function enablePush(silent) {
    if (!window.isSecureContext ||
        !('serviceWorker' in navigator) ||
        !('Notification' in window)) {
      throw new Error(
        'Push notifications require a supported browser and HTTPS.'
      );
    }

    if (!window.LC_FCM_VAPID_KEY) {
      throw new Error('Push notifications are not available yet.');
    }

    if (!firebase.messaging || !firebase.messaging.isSupported) {
      throw new Error('Push notifications are not supported in this browser.');
    }

    var supported = await firebase.messaging.isSupported();
    if (!supported) {
      throw new Error('Push notifications are not supported in this browser.');
    }

    var permission = Notification.permission;
    if (permission !== 'granted') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      throw new Error(
        'Notification permission was not granted.'
      );
    }

    var registration = await navigator.serviceWorker.ready;
    var messaging = firebase.messaging();

    var token = await messaging.getToken({
      vapidKey: window.LC_FCM_VAPID_KEY,
      serviceWorkerRegistration: registration
    });

    if (!token) throw new Error('Push notifications could not be enabled.');

    await api('/devices', {
      method: 'POST',
      body: JSON.stringify({
        token: token,
        platform: 'web'
      })
    });

    var prompt = document.getElementById('lc-push-prompt');
    if (prompt) prompt.hidden = true;

    if (!silent && window.Toast && Toast.success) {
      Toast.success('Push notifications enabled on this device.');
    }
  }

  /* Keep already-granted push registrations alive, but do not ask for
     permission on an unrelated page tap. Profile is the explicit control. */
  var autoPushStarted = false;

  function autoPush() {
    if (autoPushStarted) return;
    if (!window.Notification || !window.isSecureContext || !window.LC_FCM_VAPID_KEY) return;
    autoPushStarted = true;

    if (Notification.permission === 'granted') {
      enablePush(true).catch(function () {});
    }
  }

  var SETTINGS_ROWS = [
    { key: 'classes', title: 'Classes', note: 'Class is live, reminders, schedule changes, class ended' },
    { key: 'attendance', title: 'Attendance', note: 'Confirmation when your attendance is recorded' },
    { key: 'announcements', title: 'Announcements', note: 'News and updates from LectureCast (about once a week at most)' }
  ];

  async function toggleSettings() {
    var panel = ensurePanel();
    var box = panel.querySelector('#lc-n-set');
    var list = panel.querySelector('#lc-n-list');

    if (!box.hidden) {            // close settings, go back to the list
      box.hidden = true;
      list.hidden = false;
      return;
    }

    box.hidden = false;
    list.hidden = true;
    box.innerHTML = '<div class="lc-n-empty">Loading settings…</div>';

    try {
      var data = await api('/preferences');
      var prefs = data.prefs || {};
      box.innerHTML =
        '<h4>Choose what you get</h4>' +
        SETTINGS_ROWS.map(function (row) {
          return '<label class="lc-n-row"><span><strong>' + row.title + '</strong><small>' + row.note + '</small></span>' +
            '<input type="checkbox" class="lc-n-sw" data-lc-pref="' + row.key + '"' + (prefs[row.key] ? ' checked' : '') + '></label>';
        }).join('') +
        '<div class="lc-n-row"><span><strong>Account and security</strong><small>Approvals, support replies and account changes. Always on.</small></span>' +
        '<input type="checkbox" class="lc-n-sw" checked disabled></div>' +
        '<div class="lc-n-row"><span><strong>Administration</strong><small>Important service and administrative updates. Always on.</small></span>' +
        '<input type="checkbox" class="lc-n-sw" checked disabled></div>';

      Array.prototype.forEach.call(box.querySelectorAll('[data-lc-pref]'), function (input) {
        input.addEventListener('change', async function () {
          var body = {}; body[input.getAttribute('data-lc-pref')] = input.checked;
          input.disabled = true;
          try {
            await api('/preferences', { method: 'PUT', body: JSON.stringify({ prefs: body }) });
          } catch (error) {
            input.checked = !input.checked;
            console.error('[Notifications] preference update failed:', error);
            if (window.Toast && Toast.error) Toast.error(userFriendlyError(error, 'We could not update that notification setting. Please try again.'));
          } finally {
            input.disabled = false;
          }
        });
      });
    } catch (error) {
      box.innerHTML = '<div class="lc-n-empty">Could not load settings. Try again.</div>';
    }
  }

  async function handlePanelClick(event) {
    var action = event.target.closest('[data-lc-action]');

    if (action) {
      var kind = action.getAttribute('data-lc-action');

      if (kind === 'close') {
        ensurePanel().hidden = true;
        return;
      }

      if (kind === 'settings') {
        toggleSettings();
        return;
      }

      if (kind === 'enable-push') {
        try {
          await enablePush();
        } catch (error) {
          console.error('[Notifications] push setup failed:', error);
          if (window.Toast && Toast.error) {
            Toast.error(userFriendlyError(error, 'Notifications could not be turned on. Please check your phone settings and try again.'));
          } else {
            alert('Notifications could not be turned on. Please check your phone settings and try again.');
          }
        }
        return;
      }

      if (kind === 'read-all') {
        try {
          await api('/read-all', {
            method: 'POST',
            body: '{}'
          });
          await load();
        } catch (error) {
          console.error('[Notifications] mark all read failed:', error);
          if (window.Toast && Toast.error) {
            Toast.error(userFriendlyError(error, 'We could not mark your notifications as read. Please try again.'));
          }
        }
        return;
      }
    }

    var item = event.target.closest('[data-lc-notification]');

    if (item) {
      var id = item.getAttribute('data-lc-notification');
      var link = item.getAttribute('data-lc-link');

      try {
        await api('/' + encodeURIComponent(id) + '/read', {
          method: 'POST',
          body: '{}'
        });
      } catch (e) {}

      if (link) {
        window.location.href = link;
      } else {
        await load();
      }
    }
  }

  var messagingBound = false;
  var foregroundRefreshBound = false;

  function bind() {
    addStyles();

    var button = document.getElementById('notifBtn');

    if (button && !button.dataset.lcNotificationsBound) {
      button.dataset.lcNotificationsBound = '1';

      button.addEventListener('click', function () {
        var panel = ensurePanel();
        panel.hidden = !panel.hidden;

        if (!panel.hidden) load();
      });
    }

    var user = currentUser();

    if (!user) {
      setUnread(0);
      return;
    }

    api('?limit=100').then(function (data) {
      setUnread(data.unreadCount || 0);
    }).catch(function () {});

    autoPush();

    // Refresh the inbox when the user returns to the page; no background polling.
    if (!foregroundRefreshBound) {
      foregroundRefreshBound = true;
      var refreshForeground = function () {
        if (document.visibilityState === 'hidden' || !currentUser()) return;
        if (!ensurePanel().hidden) load().catch(function () {});
        else api('?limit=100').then(function (data) {
          setUnread(data.unreadCount || 0);
        }).catch(function () {});
      };
      document.addEventListener('visibilitychange', refreshForeground);
      window.addEventListener('focus', refreshForeground);
    }

    if (!messagingBound && window.firebase && firebase.messaging && firebase.messaging.isSupported) {
      messagingBound = true;
  Promise.resolve(firebase.messaging.isSupported())
    .then(function (supported) {
      if (!supported) return;

      var messaging = firebase.messaging();

      messaging.onMessage(function (payload) {
        var n = payload.notification || {};

        // Also show a real system notification while the page is open
        try {
          if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
            navigator.serviceWorker.ready.then(function (reg) {
              reg.showNotification(n.title || 'LectureCast', {
                body: n.body || 'New LectureCast notification',
                icon: 'icons/icon-192.png',
                tag: 'lecturecast-live'
              });
            }).catch(function () {});
          }
        } catch (e) {}

        if (window.Toast && Toast.info) {
          Toast.info(
            (n.title ? n.title + ': ' : '') +
            (n.body || 'New LectureCast notification')
          );
        }

        load().catch(function () {});
      });
    })
    .catch(function (error) {
      console.error('LectureCast messaging support check failed:', error);
    });
    }
  }

  window.LectureCastNotifications = {
    init: bind,
    enablePush: enablePush,
    setEnabled: setAppEnabled,
    refresh: load
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  var a = auth();

  if (a) {
    a.onAuthStateChanged(function (user) {
      if (user) bind();
      else setUnread(0);
    });
  }
})();
