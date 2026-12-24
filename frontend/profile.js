/* ============================================================
   LectureCast — profile.js
   Real profile load from Firestore, save preferences
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;
var serverTimestamp = window.LectureCastFirebase.serverTimestamp;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

var ProfileScreen = {
  profile: null,

  init: async function() {
    // Firebase restores the login a moment after the page opens, so wait for it
    var user = await new Promise(function(resolve) {
      var off = auth.onAuthStateChanged(function(u) { off(); resolve(u); });
    });
    var uid = (user && user.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { window.location.href = 'login.html'; return; }
    if (_currentUser && _currentUser.uid !== uid) _currentUser = null;
    if (uid) {
      try {
        var snap = await db.collection(Collections.USERS).doc(uid).get();
        if (snap.exists) {
          this.profile = snap.data();
          try {
            var localProfile = JSON.parse(localStorage.getItem('lc_cached_profile') || 'null');
            if (localProfile && localProfile.uid === uid && localProfile.preferences) {
              this.profile.preferences = Object.assign({}, this.profile.preferences || {}, localProfile.preferences);
            }
          } catch (localError) {}
          sessionStorage.setItem('lc_demo_user', JSON.stringify(this.profile));
          localStorage.setItem('lc_cached_profile', JSON.stringify(this.profile));
        }
      } catch(e) { this.profile = _currentUser; Toast.error(LCExplain(e, 'loading your profile')); }
      if (!this.profile) this.profile = _currentUser;
    } else {
      this.profile = _currentUser;
    }

    this._renderProfile();
    this._loadPreferences();
    if (window.AppShell) AppShell.buildNav(this.profile && this.profile.role);
    this._bindUI();
  },

  _renderProfile: function() {
    var p = this.profile || {};
    var s = function(id,v){ var e=document.getElementById(id); if(e) e.textContent=v; };

    s('profileName',       p.fullName    || (this.profile ? 'User' : 'Could not load profile'));
    s('profileEmail',      p.email       || '');
    var matricEl = document.getElementById('profileMatric');
    if (matricEl) {
      var showMatric = p.role === 'student' && p.studentId;
      matricEl.textContent = showMatric ? 'Matric No: ' + p.studentId : '';
      matricEl.style.display = showMatric ? '' : 'none';
    }
    s('profileUniversity', p.university  || '');
    s('profileFaculty',    p.faculty     || '');
    s('profileDepartment', p.department  || '');

    var badge = document.getElementById('profileRoleBadge');
    if (badge) {
      badge.textContent = p.role === 'lecturer' ? 'Lecturer' : 'Student';
      badge.className   = 'badge ' + (p.role === 'lecturer' ? 'badge-primary' : 'badge-success');
      badge.style.visibility = p.role ? 'visible' : 'hidden';
    }

    var initials = document.getElementById('profileAvatarInitials');
    if (initials) {
      var name = p.fullName || 'U S';
      initials.textContent = name.split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();
      var colors = ['#3b82f6','#8b5cf6','#f97316','#ef4444','#22c55e','#06b6d4','#f59e0b'];
      initials.style.background = colors[Math.abs(name.charCodeAt(0)||0) % colors.length];
    }
  },

  _loadPreferences: function() {
    var prefs = (this.profile && this.profile.preferences) || {};
    var setCheck = function(id, val) { var e=document.getElementById(id); if(e) e.checked=val; };
    setCheck('toggleScreenAwake',   prefs.screenAwake   !== false);
    var localNotificationState = null;
    try {
      var stored = localStorage.getItem('lc_notifications_enabled');
      if (stored !== null) localNotificationState = stored === 'true';
    } catch (e) {}
    var permissionBlocked = typeof Notification !== 'undefined' && Notification.permission === 'denied';
    var notificationsEnabled = localNotificationState !== null ? localNotificationState : prefs.notifications !== false;
    if (permissionBlocked) notificationsEnabled = false;
    setCheck('toggleNotifications', notificationsEnabled);
    this._renderNotificationStatus(notificationsEnabled);
    setCheck('toggleDarkMode',      prefs.darkMode      || Theme.isDark());

    // Sliders
    this._setSlider('micVolSlider', prefs.micVolume    || 70);
    this._setSlider('spkVolSlider', prefs.speakerVolume|| 80);

    // Audio quality
    var quality = prefs.audioQuality || 'high';
    document.querySelectorAll('.seg-btn').forEach(function(btn) {
      btn.classList.toggle('active', btn.dataset.quality === quality);
    });
  },

  _bindUI: function() {
    var self = this;

    var libraryRow = document.getElementById('myLibraryRow');
    if (libraryRow) {
      var openLibrary = function() { window.location.href = 'library.html'; };
      libraryRow.addEventListener('click', openLibrary);
      libraryRow.addEventListener('keydown', function(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLibrary(); } });
    }

    var installRow = document.getElementById('installAppRow');
    var installLabel = document.getElementById('installAppLabel');
    var refreshInstallLabel = function() {
      var alreadyInstalled = !!(window.LectureCastInstall && LectureCastInstall.isInstalled());
      if (installLabel) installLabel.textContent = alreadyInstalled ? 'LectureCast is installed' : 'Install LectureCast';
      if (installRow) installRow.setAttribute('aria-label', alreadyInstalled ? 'LectureCast is already installed on this device' : 'Install LectureCast');
    };
    refreshInstallLabel();
    window.addEventListener('appinstalled', refreshInstallLabel);
    if (installRow) installRow.addEventListener('click', function() {
      if (window.LectureCastInstall && LectureCastInstall.installFromProfile) {
        LectureCastInstall.installFromProfile().catch(function() {
          if (window.Toast) Toast.error('Chrome could not open the native install prompt. Please try again.');
        });
      } else if (window.Toast) {
        Toast.error('The install prompt is not ready on this page. Refresh and try again.');
      }
    });

    // Dark mode
    var dmToggle = document.getElementById('toggleDarkMode');
    if (dmToggle) dmToggle.addEventListener('change', function(e) {
      Theme.apply(e.target.checked ? 'dark' : 'light');
      self._savePref('darkMode', e.target.checked);
    });

    // Screen awake is a local device preference.
    var toggleMap = { toggleScreenAwake:'screenAwake' };
    Object.keys(toggleMap).forEach(function(elId) {
      var el = document.getElementById(elId);
      if (el) el.addEventListener('change', function(e) {
        self._savePref(toggleMap[elId], e.target.checked);
      });
    });

    // Notifications are a real browser/device permission, not only a local switch.
    var notificationToggle = document.getElementById('toggleNotifications');
    if (notificationToggle) notificationToggle.addEventListener('change', async function(e) {
      var enabled = e.target.checked;
      e.target.disabled = true;
      try {
        if (!window.LectureCastNotifications) throw new Error('Notification controls are unavailable right now.');
        if (enabled) await window.LectureCastNotifications.enablePush();
        await window.LectureCastNotifications.setEnabled(enabled);
        await self._savePref('notifications', enabled);
        self._renderNotificationStatus(enabled);
        if (!enabled && window.Toast) Toast.info('LectureCast notifications are off.');
      } catch (error) {
        e.target.checked = !enabled;
        self._renderNotificationStatus(!enabled);
        if (window.Toast) Toast.error(userFriendlyError(error, 'Notifications could not be updated. Please check your device settings.'));
      } finally {
        e.target.disabled = false;
      }
    });

    // Volume sliders
    this._bindSlider('micVolSlider','micVolPct','micVolume');
    this._bindSlider('spkVolSlider','spkVolPct','speakerVolume');

    // Audio quality
    var qBtns = document.getElementById('audioQualityBtns');
    if (qBtns) qBtns.addEventListener('click', function(e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      document.querySelectorAll('.seg-btn').forEach(function(b){ b.classList.remove('active'); });
      btn.classList.add('active');
      self._savePref('audioQuality', btn.dataset.quality);
    });

    // Change password
    var cpRow = document.getElementById('changePasswordRow');
    if (cpRow) cpRow.addEventListener('click', function() { Modal.open('changePwModal'); });
    var cancelPw = document.getElementById('cancelPwBtn');
    if (cancelPw) cancelPw.addEventListener('click', function() { Modal.close('changePwModal'); });
    var savePw = document.getElementById('savePwBtn');
    if (savePw) savePw.addEventListener('click', function() { self._changePassword(); });
    Modal.closeOnOverlay('changePwModal');

    // Edit profile (name)
    var editFull = document.getElementById('editProfileFullBtn');
    if (editFull) editFull.addEventListener('click', function() {
      var input = document.getElementById('editFullName');
      if (input) input.value = (self.profile && self.profile.fullName) || '';
      var isStudent = self.profile && self.profile.role === 'student';
      var mg = document.getElementById('editMatricGroup');
      if (mg) mg.style.display = isStudent ? '' : 'none';
      var mi = document.getElementById('editMatric');
      if (mi) mi.value = (self.profile && self.profile.studentId) || '';
      Modal.open('editProfileModal');
    });
    var cancelEdit = document.getElementById('cancelEditBtn');
    if (cancelEdit) cancelEdit.addEventListener('click', function() { Modal.close('editProfileModal'); });
    var saveEdit = document.getElementById('saveEditBtn');
    if (saveEdit) saveEdit.addEventListener('click', function() { self._saveProfileEdit(); });
    Modal.closeOnOverlay('editProfileModal');

    // Sign out
    var signOutBtn = document.getElementById('signOutBtn');
    if (signOutBtn) signOutBtn.addEventListener('click', async function() {
      if (window.confirm('Are you sure you want to sign out?')) {
        await signOut();
      }
    });
  },

  _renderNotificationStatus: function(enabled) {
    var status = document.getElementById('notificationPermissionStatus');
    if (!status) return;
    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
      status.textContent = 'Blocked by your phone or browser. Allow notifications in site settings to turn them on.';
      return;
    }
    status.textContent = enabled ? 'Notifications are on for this device.' : 'Notifications are off for this device.';
  },

  _bindSlider: function(sliderId, pctId, prefKey) {
    var self   = this;
    var slider = document.getElementById(sliderId);
    var pctEl  = document.getElementById(pctId);
    if (!slider) return;
    slider.addEventListener('input', function() {
      var val = slider.value;
      if (pctEl) pctEl.textContent = val + '%';
      slider.style.setProperty('--vol', val + '%');
      self._savePref(prefKey, parseInt(val, 10));
    });
  },

  _savePref: async function(key, value) {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;
    try {
      if (window.LectureCastOffline) {
        var cached = Object.assign({}, this.profile || {});
        cached.preferences = Object.assign({}, cached.preferences || {});
        cached.preferences[key] = value;
        await window.LectureCastOffline.put('profile', uid, cached, { uid: uid });
      }
      // These are device interaction settings (theme, volumes, wake screen,
      // notifications). Keep them local like an installed media app; they do
      // not belong in the reconnect outbox and should never create a data burst.
      this.profile = Object.assign({}, this.profile || {});
      this.profile.preferences = Object.assign({}, this.profile.preferences || {});
      this.profile.preferences[key] = value;
      if (key === 'notifications') {
        try { localStorage.setItem('lc_notifications_enabled', String(value)); } catch (storageError) {}
      }
      try {
        sessionStorage.setItem('lc_demo_user', JSON.stringify(this.profile));
        localStorage.setItem('lc_cached_profile', JSON.stringify(this.profile));
      } catch (storageError) {}
    } catch(e) { console.warn('Pref save failed:', e); }
  },

  _changePassword: async function() {
    var current = (document.getElementById('currentPw') || {}).value || '';
    var newPw   = (document.getElementById('newPw')     || {}).value || '';
    var confirm = (document.getElementById('confirmPw') || {}).value || '';

    if (!current || !newPw || !confirm) { Toast.error('Please fill all fields.'); return; }
    if (newPw.length < 8)              { Toast.error('New password must be at least 8 characters.'); return; }
    if (newPw !== confirm)             { Toast.error('Passwords do not match.'); return; }

    var btn = document.getElementById('savePwBtn');
    setLoading(btn, true);
    try {
      var user = auth.currentUser;
      var cred = firebase.auth.EmailAuthProvider.credential(user.email, current);
      await user.reauthenticateWithCredential(cred);
      await user.updatePassword(newPw);
      Modal.close('changePwModal');
      Toast.success('Password updated!');
    } catch(e) {
      Toast.error(e.code === 'auth/wrong-password' ? 'Current password is incorrect.' : 'Could not update password.');
    } finally {
      setLoading(btn, false);
    }
  },

  _saveProfileEdit: async function() {
    var name = ((document.getElementById('editFullName') || {}).value || '').trim();
    if (name.length < 2) { Toast.error('Please enter your full name.'); return; }

    var isStudent = this.profile && this.profile.role === 'student';
    var matric = ((document.getElementById('editMatric') || {}).value || '').trim().toUpperCase();
    if (isStudent && matric.length < 3) { Toast.error('Please enter your matric number.'); return; }
    var changes = { fullName: name, updatedAt: Date.now() };
    if (isStudent) changes.studentId = matric;

    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { Toast.error('Please sign in again.'); return; }

    var btn = document.getElementById('saveEditBtn');
    setLoading(btn, true);
    var saveLocally = function(screen) {
      screen.profile = Object.assign({}, screen.profile || {}, changes);
      try {
        sessionStorage.setItem('lc_demo_user', JSON.stringify(screen.profile));
        localStorage.setItem('lc_cached_profile', JSON.stringify(screen.profile));
      } catch (storageError) {}
      if (window.LectureCastOffline) {
        window.LectureCastOffline.put('profile', uid, screen.profile, { uid: uid }).catch(function() {});
      }
      screen._renderProfile();
    };
    try {
      if (navigator.onLine === false) {
        saveLocally(this);
        if (window.LectureCastOfflineUI) {
          await window.LectureCastOfflineUI.queueFirestoreUpdate('users', uid, changes, 'profile:update:' + uid);
        }
        Modal.close('editProfileModal');
        Toast.info('Name saved on this device. It will sync when you are online.', 4000);
        return;
      }
      var profileUpdate = db.collection(Collections.USERS).doc(uid).update(changes);
      await Promise.race([
        profileUpdate,
        new Promise(function(_, reject) {
          setTimeout(function() { reject(new Error('Profile update timed out while waiting for a connection.')); }, 10000);
        })
      ]);
      saveLocally(this);
      this._renderProfile();
      Modal.close('editProfileModal');
      Toast.success('Profile updated!');
    } catch(e) {
      console.error('Profile update failed:', e);
      if (navigator.onLine === false || /failed to fetch|network|offline|unavailable|timeout/i.test(String(e && e.message || e))) {
        saveLocally(this);
        try {
          if (window.LectureCastOfflineUI) await window.LectureCastOfflineUI.queueFirestoreUpdate('users', uid, changes, 'profile:update:' + uid);
          Modal.close('editProfileModal');
          Toast.info('Name saved on this device. It will sync when you are online.', 4000);
        } catch (queueError) {
          Toast.error('Name saved on this device, but it could not be queued for sync.', 4000);
        }
      } else {
        Toast.error(userFriendlyError(e, 'Could not update your profile.'));
      }
    } finally {
      setLoading(btn, false);
    }
  },

  _setSlider: function(id, val) {
    var el = document.getElementById(id);
    if (!el) return;
    el.value = val;
    el.style.setProperty('--vol', val + '%');
    var pctId = id.replace('Slider','Pct');
    var pctEl = document.getElementById(pctId);
    if (pctEl) pctEl.textContent = val + '%';
  },
};

document.addEventListener('DOMContentLoaded', function() { ProfileScreen.init(); });
window.ProfileScreen = ProfileScreen;
